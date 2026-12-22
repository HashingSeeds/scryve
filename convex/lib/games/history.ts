import { paginationOptsValidator } from "convex/server"
import { v } from "convex/values"

import type { Doc, Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { requireGameActor, requireUser, resolveOptionalUser, type GameActor } from "../auth"
import { DEFAULT_DECK_GAME } from "../deckGames"
import { deckStartingValue } from "../deckStartingValue"
import { hasFeature, PREMIUM_FEATURES } from "../entitlements"
import { connectedLogEvent } from "../gameLog"
import { commanderField } from "../gameRules"
import { blockedUserIdsFor } from "../moderation"
import {
  boundedPaginationOptions,
  CONNECTED_EVENT_PAGE_MAX_ITEMS,
  CONNECTED_MEMBERSHIP_PAGE_MAX_ITEMS,
} from "../pagination"
import { HISTORY_MIGRATION_VERSION, MEMBERSHIP_MIGRATION_VERSION } from "../policy"
import { mutationHandler, queryHandler } from "./handlers"
import { gameByPublicId, maskSummaryPlayersForViewer } from "./shared"

// eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code -- Installed clients still read `premium` and `hasLockedHistory`; history itself is free for everyone.
export const connectedHistory = queryHandler({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const [premium, history, blocked] = await Promise.all([
      hasFeature(ctx, user, PREMIUM_FEATURES.fullHistory),
      ctx.db
        .query("gameHistoryEntries")
        .withIndex("by_user_and_finished_at", (q) => q.eq("userId", user._id))
        .order("desc")
        .paginate(
          boundedPaginationOptions(args.paginationOpts, CONNECTED_MEMBERSHIP_PAGE_MAX_ITEMS),
        ),
      blockedUserIdsFor(ctx, user._id),
    ])
    const gameEntries = history.page.filter((entry) => entry.source !== "manual")
    const summaries = await Promise.all(gameEntries.map((entry) => ctx.db.get(entry.summaryId)))
    const page = []
    for (let index = 0; index < gameEntries.length; index += 1) {
      const entry = gameEntries[index]
      const summary = summaries[index]
      if (summary) {
        page.push({
          publicId: summary.publicId,
          startingLife: summary.startingLife,
          ruleset: summary.ruleset,
          eventCount: summary.eventCount,
          system: summary.system ?? summary.game ?? DEFAULT_DECK_GAME,
          format: summary.format ?? summary.ruleset,
          finishedAt: summary.finishedAt,
          outcome: entry.outcome,
          source: entry.source ?? "connected",
          terminalStatus: summary.terminalStatus ?? "finished",
          terminalReason: summary.terminalReason,
          players: maskSummaryPlayersForViewer(summary.players, user._id, blocked, {
            localGame: entry.source === "local",
          }),
        })
      }
    }
    return {
      ...history,
      page,
      premium,
      hasLockedHistory: false,
      migrationRequired: (user.historyMigrationVersion ?? 0) < HISTORY_MIGRATION_VERSION,
    }
  },
})

export const migrateMyHistoryEntries = mutationHandler({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if ((user.historyMigrationVersion ?? 0) >= HISTORY_MIGRATION_VERSION)
      return { migratedCount: 0, isDone: true, continueCursor: "", alreadyComplete: true }
    const cursor = user.historyMigrationCursor ?? args.cursor
    const memberships = await ctx.db
      .query("gamePlayers")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .paginate({ cursor, numItems: 25 })
    let migratedCount = 0
    for (const membership of memberships.page) {
      const existing = await ctx.db
        .query("gameHistoryEntries")
        .withIndex("by_user_and_game", (q) =>
          q.eq("userId", user._id).eq("gameId", membership.gameId),
        )
        .unique()
      if (existing) continue
      const summary = await ctx.db
        .query("gameSummaries")
        .withIndex("by_game", (q) => q.eq("gameId", membership.gameId))
        .unique()
      if (!summary) continue
      const summaryPlayer = summary.players.find((player) => player.playerId === membership._id)
      await ctx.db.insert("gameHistoryEntries", {
        userId: user._id,
        gameId: membership.gameId,
        summaryId: summary._id,
        finishedAt: summary.finishedAt,
        outcome: summaryPlayer?.outcome ?? "unknown",
      })
      migratedCount += 1
    }
    await ctx.db.patch(
      user._id,
      memberships.isDone
        ? { historyMigrationVersion: HISTORY_MIGRATION_VERSION, historyMigrationCursor: undefined }
        : { historyMigrationCursor: memberships.continueCursor },
    )
    return {
      migratedCount,
      isDone: memberships.isDone,
      continueCursor: memberships.continueCursor,
      alreadyComplete: false,
    }
  },
})

export const migrateMyGameMemberships = mutationHandler({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if ((user.membershipMigrationVersion ?? 0) >= MEMBERSHIP_MIGRATION_VERSION)
      return { migratedCount: 0, isDone: true, continueCursor: "", alreadyComplete: true }
    const cursor = user.membershipMigrationCursor ?? args.cursor
    const memberships = await ctx.db
      .query("gamePlayers")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .paginate({ cursor, numItems: 50 })
    let migratedCount = 0
    for (const membership of memberships.page) {
      if (membership.resumable !== undefined) continue
      const game = await ctx.db.get(membership.gameId)
      await ctx.db.patch(membership._id, {
        resumable: Boolean(game && (game.status === "lobby" || game.status === "active")),
      })
      migratedCount += 1
    }
    await ctx.db.patch(
      user._id,
      memberships.isDone
        ? {
            membershipMigrationVersion: MEMBERSHIP_MIGRATION_VERSION,
            membershipMigrationCursor: undefined,
          }
        : { membershipMigrationCursor: memberships.continueCursor },
    )
    return {
      migratedCount,
      isDone: memberships.isDone,
      continueCursor: memberships.continueCursor,
      alreadyComplete: false,
    }
  },
})

// why: a published local game with no seat of the owner's has no membership row, only a host.
async function requireSummaryAccess(
  ctx: QueryCtx,
  game: Doc<"games">,
  guestToken?: string,
): Promise<{ kind: "user"; user: Doc<"users"> } | GameActor> {
  const user = await resolveOptionalUser(ctx)
  if (user && game.mode === "local" && game.hostUserId === user._id) return { kind: "user", user }
  return await requireGameActor(ctx, game._id, guestToken)
}

export const connectedSummary = queryHandler({
  args: { publicId: v.string(), guestToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const viewer = await requireSummaryAccess(ctx, game, args.guestToken)
    if (game.status !== "finished" && game.status !== "abandoned") return null
    const summary = await ctx.db
      .query("gameSummaries")
      .withIndex("by_game", (q) => q.eq("gameId", game._id))
      .unique()
    if (!summary) return null
    const blocked =
      viewer.kind === "user"
        ? await blockedUserIdsFor(ctx, viewer.user._id)
        : new Set<Id<"users">>()
    const system = summary.system ?? summary.game ?? DEFAULT_DECK_GAME
    const format = summary.format ?? summary.ruleset
    const players = maskSummaryPlayersForViewer(
      summary.players,
      viewer.kind === "user" ? viewer.user._id : undefined,
      blocked,
      {
        localGame: game.mode === "local",
      },
    )
    return {
      ...summary,
      ...(game.startedAt !== undefined && game.startedAt < summary.finishedAt
        ? { startedAt: game.startedAt }
        : {}),
      game: summary.game ?? DEFAULT_DECK_GAME,
      system,
      format,
      players: await Promise.all(
        players.map(async (player) => {
          const startingLife =
            (await ctx.db.get(player.playerId))?.startingLife ??
            (player.deckVersionId &&
              (await deckStartingValue(ctx, player.deckVersionId, system, format)))
          return { ...player, ...(startingLife ? { startingLife } : {}) }
        }),
      ),
      viewerPlayerIds:
        viewer.kind === "user"
          ? summary.players
              .filter((player) => player.userId === viewer.user._id)
              .map((player) => player.playerId)
          : [viewer.player._id],
    }
  },
})

export const connectedEvents = queryHandler({
  args: {
    publicId: v.string(),
    paginationOpts: paginationOptsValidator,
    guestToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const game = await gameByPublicId(ctx, args.publicId)
    const viewer = await requireSummaryAccess(ctx, game, args.guestToken)
    const viewerId = viewer.kind === "user" ? viewer.user._id : viewer.player._id
    const result = await ctx.db
      .query("gameEvents")
      .withIndex("by_game_server_time", (q) => q.eq("gameId", game._id))
      .order("desc")
      .paginate(boundedPaginationOptions(args.paginationOpts, CONNECTED_EVENT_PAGE_MAX_ITEMS))
    return {
      ...result,
      page: result.page.map((event) => ({
        ...connectedLogEvent(event, viewerId),
        operationId: event.operationId,
        playerId: event.playerId,
        kind: event.kind,
        delta: event.delta,
        fromPlayerId: event.fromPlayerId,
        toPlayerId: event.toPlayerId,
        ...commanderField(event.commander),
        claimOperationId: event.claimOperationId,
        clientCreatedAt: event.clientCreatedAt,
        serverCreatedAt: event.serverCreatedAt,
        eventId: event._id,
        sequence: event.sequence ?? null,
      })),
    }
  },
})
