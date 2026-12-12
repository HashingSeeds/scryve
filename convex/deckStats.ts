import { paginationOptsValidator } from "convex/server"
import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { query, type QueryCtx } from "./_generated/server"
import { maskSummaryPlayersForViewer } from "./games"
import { requireUser } from "./lib/auth"
import { assertDeckKey } from "./lib/deckKeys"
import { BREAKDOWN_SCAN } from "./lib/deckStatsLimits"
import { blockedUserIdsFor } from "./lib/moderation"
import { nameFailsGate } from "./lib/nameFilter"
import { publicIdentity, summarySeats, type DeckLabel } from "./lib/opponentDecks"
import { boundedPaginationOptions } from "./lib/pagination"
import { resultDeckKey } from "./lib/results"

const MAX_LISTS = 50
const MAX_DECK_TOTALS = 1000
const GAMES_PAGE_ROWS = 100

type Result = Doc<"deckResults">

async function callerKey(ctx: QueryCtx, deckKey: string) {
  const user = await requireUser(ctx)
  assertDeckKey(deckKey)
  return {
    userId: user._id,
    deckKey: (await resultDeckKey(ctx, { userId: user._id, deckKey })) ?? deckKey,
  }
}

function resultsFor(ctx: QueryCtx, key: Awaited<ReturnType<typeof callerKey>>) {
  return ctx.db
    .query("deckResults")
    .withIndex("by_user_and_deck_key_and_finished_at", (q) =>
      q.eq("userId", key.userId).eq("deckKey", key.deckKey),
    )
    .order("desc")
}

const sourceGroup = (result: Result) => (result.source === "manual" ? "manual" : "scryve")
const countsOnce = (result: Result) => result.kind === "game" || result.source === "manual"

export const summary = query({
  args: { deckKey: v.string() },
  handler: async (ctx, args) => {
    const key = await callerKey(ctx, args.deckKey)
    const scanned = await resultsFor(ctx, key).take(BREAKDOWN_SCAN + 1)
    const slices = new Map<
      string,
      {
        source: "scryve" | "manual"
        fingerprint: string | null
        podSize: number | null
        wentFirst: boolean | null
        keptHand: number | null
        mulligans: number | null
        games: number
        wins: number
        losses: number
        draws: number
        firstAt: number
        lastAt: number
      }
    >()
    for (const result of scanned.slice(0, BREAKDOWN_SCAN).filter(countsOnce)) {
      const slice = {
        source: sourceGroup(result),
        fingerprint: result.fingerprint ?? null,
        podSize: result.podSize ?? null,
        wentFirst: result.wentFirst ?? null,
        keptHand: result.keptHand ?? null,
        mulligans: result.mulligans ?? null,
      } as const
      const id = JSON.stringify(slice)
      const current = slices.get(id) ?? {
        ...slice,
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        firstAt: result.finishedAt,
        lastAt: result.finishedAt,
      }
      slices.set(id, {
        ...current,
        games: current.games + 1,
        wins: current.wins + (result.outcome === "win" ? 1 : 0),
        losses: current.losses + (result.outcome === "loss" ? 1 : 0),
        draws: current.draws + (result.outcome === "draw" ? 1 : 0),
        firstAt: Math.min(current.firstAt, result.finishedAt),
        lastAt: Math.max(current.lastAt, result.finishedAt),
      })
    }
    const lastPlayed = new Map<string, number>()
    for (const slice of slices.values())
      if (slice.fingerprint)
        lastPlayed.set(
          slice.fingerprint,
          Math.max(lastPlayed.get(slice.fingerprint) ?? 0, slice.lastAt),
        )
    const recent = [...lastPlayed.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, MAX_LISTS)
      .map(([fingerprint]) => fingerprint)
    const totals = await Promise.all(
      ["all", ...recent].map((fingerprint) =>
        ctx.db
          .query("deckKeyStats")
          .withIndex("by_user_and_deck_key_and_fingerprint", (q) =>
            q.eq("userId", key.userId).eq("deckKey", key.deckKey).eq("fingerprint", fingerprint),
          )
          .unique(),
      ),
    )
    return {
      all: totals[0],
      lists: totals.slice(1).filter((row) => row !== null),
      slices: [...slices.values()],
      scannedAll: scanned.length <= BREAKDOWN_SCAN,
    }
  },
})

function shownIdentity(
  seat: { userId?: Id<"users">; deckName?: string; deckLabel?: DeckLabel },
  blocked: Set<Id<"users">>,
) {
  if (seat.userId && blocked.has(seat.userId)) return undefined
  const deckName = seat.deckName ?? seat.deckLabel?.name
  if (deckName !== undefined && nameFailsGate(deckName)) return undefined
  const identity = seat.deckLabel?.identity
  return identity && publicIdentity(identity)
}

export const games = query({
  args: {
    deckKey: v.string(),
    fingerprint: v.optional(v.union(v.string(), v.null())),
    podSize: v.optional(v.number()),
    wentFirst: v.optional(v.union(v.boolean(), v.null())),
    keptHand: v.optional(v.union(v.number(), v.null())),
    source: v.optional(v.union(v.literal("scryve"), v.literal("manual"))),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const key = await callerKey(ctx, args.deckKey)
    const page = await resultsFor(ctx, key)
      .filter((q) =>
        q.and(
          q.or(q.eq(q.field("kind"), "game"), q.eq(q.field("source"), "manual")),
          args.fingerprint === undefined
            ? true
            : q.eq(q.field("fingerprint"), args.fingerprint ?? undefined),
          args.podSize === undefined ? true : q.eq(q.field("podSize"), args.podSize),
          args.wentFirst === undefined
            ? true
            : q.eq(q.field("wentFirst"), args.wentFirst ?? undefined),
          args.keptHand === undefined
            ? true
            : q.eq(q.field("keptHand"), args.keptHand ?? undefined),
          args.source === undefined
            ? true
            : args.source === "manual"
              ? q.eq(q.field("source"), "manual")
              : q.neq(q.field("source"), "manual"),
        ),
      )
      .paginate(boundedPaginationOptions(args.paginationOpts, GAMES_PAGE_ROWS))
    const blocked = await blockedUserIdsFor(ctx, key.userId)
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (result) => {
          const summary = result.summaryId ? await ctx.db.get(result.summaryId) : null
          const match = !summary && result.matchId ? await ctx.db.get(result.matchId) : null
          const seats = summary ? summarySeats(summary.players) : []
          const opponents = summary
            ? maskSummaryPlayersForViewer(summary.players, key.userId, blocked, {
                localGame: result.source === "local",
              }).flatMap((player, index) =>
                player.userId === key.userId
                  ? []
                  : [
                      {
                        name: player.displayName,
                        deckName: player.deckNameAtFinish,
                        identity: shownIdentity(seats[index], blocked),
                      },
                    ],
              )
            : (match?.seats ?? [])
                .filter((seat) => seat.userId !== key.userId)
                .map((seat) => ({
                  name: seat.displayName,
                  deckName: seat.deckName,
                  identity: shownIdentity(seat, blocked),
                }))
          return {
            resultId: result.resultId,
            kind: result.kind,
            source: result.source,
            outcome: result.outcome,
            finishedAt: result.finishedAt,
            podSize: result.podSize ?? null,
            fingerprint: result.fingerprint ?? null,
            gamePublicId: summary?.publicId ?? null,
            matchPublicId: match?.publicId ?? null,
            opponents,
          }
        }),
      ),
    }
  },
})

export const totalsByKey = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx)
    const rows = await ctx.db
      .query("deckKeyStats")
      .withIndex("by_user_and_fingerprint", (q) =>
        q.eq("userId", user._id).eq("fingerprint", "all"),
      )
      .take(MAX_DECK_TOTALS)
    return rows.map(({ deckKey, games, wins, losses, draws, unknown, manualMatches }) => ({
      deckKey,
      games,
      wins,
      losses,
      draws,
      unknown,
      ...(manualMatches ? { manualMatches } : {}),
    }))
  },
})
