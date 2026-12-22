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
import {
  publicIdentity,
  summarySeats,
  type DeckLabel,
  type ResultOpponent,
} from "./lib/opponentDecks"
import { boundedPaginationOptions } from "./lib/pagination"
import { resultDeckKey } from "./lib/results"

const MAX_LISTS = 50
const MAX_MATCHUPS = 50
const MAX_DECK_TOTALS = 1000
const GAMES_PAGE_ROWS = 100

type Result = Doc<"deckResults">
type MatchupPodScope = "duel" | "multiplayer"
type MatchupCounts = { games: number; wins: number; losses: number; draws: number }

const emptyCounts = (): MatchupCounts => ({ games: 0, wins: 0, losses: 0, draws: 0 })

function addOutcome(counts: MatchupCounts, outcome: Result["outcome"]): MatchupCounts {
  return {
    games: counts.games + 1,
    wins: counts.wins + (outcome === "win" ? 1 : 0),
    losses: counts.losses + (outcome === "loss" ? 1 : 0),
    draws: counts.draws + (outcome === "draw" ? 1 : 0),
  }
}

function matchupPodScope(result: Result, opponentsCount: number): MatchupPodScope {
  const podSize = result.podSize ?? (opponentsCount > 0 ? opponentsCount + 1 : 2)
  return podSize >= 3 ? "multiplayer" : "duel"
}

function opponentMatchup(
  opponent: ResultOpponent,
  blocked: Set<Id<"users">>,
): { key: string; names: string[] } | undefined {
  if (opponent.userId && blocked.has(opponent.userId)) return undefined
  const deck = opponent.deck
  if (!deck) return undefined
  const rawName = deck.name?.trim()
  if (rawName && nameFailsGate(rawName)) return undefined
  if (deck.identity?.length) {
    const identity = publicIdentity(deck.identity)
    if (identity.some((card) => card.cardId !== "hidden")) {
      return {
        key: `id:${identity.map((card) => encodeURIComponent(card.cardId)).join("+")}`,
        names: identity.map((card) => card.name),
      }
    }
  }
  if (!rawName) return undefined
  const cleaned = rawName.replace(/\s+/g, " ")
  return { key: `name:${cleaned.toLowerCase()}`, names: [cleaned] }
}

function resultMatchups(result: Result, blocked: Set<Id<"users">>) {
  const unique = new Map<string, { key: string; names: string[] }>()
  for (const opponent of result.opponents ?? []) {
    const entry = opponentMatchup(opponent, blocked)
    if (entry && !unique.has(entry.key)) unique.set(entry.key, entry)
  }
  return [...unique.values()]
}

type MatchupCursor = { finishedAt: number; creationTime: number; id: string }

function encodeMatchupCursor(result: Result) {
  return JSON.stringify({
    finishedAt: result.finishedAt,
    creationTime: result._creationTime,
    id: result._id,
  })
}

function parseMatchupCursor(cursor: string | null): MatchupCursor | undefined {
  if (!cursor) return undefined
  try {
    const parsed: unknown = JSON.parse(cursor)
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "finishedAt" in parsed &&
      "creationTime" in parsed &&
      "id" in parsed &&
      typeof parsed.finishedAt === "number" &&
      typeof parsed.creationTime === "number" &&
      typeof parsed.id === "string"
    ) {
      return {
        finishedAt: parsed.finishedAt,
        creationTime: parsed.creationTime,
        id: parsed.id,
      }
    }
  } catch {}
  return undefined
}

function isAfterMatchupCursor(result: Result, cursor: MatchupCursor) {
  if (result.finishedAt !== cursor.finishedAt) return result.finishedAt < cursor.finishedAt
  if (result._creationTime !== cursor.creationTime)
    return result._creationTime < cursor.creationTime
  return result._id < cursor.id
}

function selectBoundedMatchups<
  Row extends { key: string; duel: MatchupCounts; multiplayer: MatchupCounts; lastAt: number },
>(rows: readonly Row[]) {
  const byGames = (countOf: (row: Row) => number) => (left: Row, right: Row) => {
    const rightGames = countOf(right)
    const leftGames = countOf(left)
    if (rightGames !== leftGames) return rightGames - leftGames
    if (right.lastAt !== left.lastAt) return right.lastAt - left.lastAt
    return left.key.localeCompare(right.key)
  }
  const combined = (row: Row) => row.duel.games + row.multiplayer.games
  const keep = new Map<string, Row>()
  for (const subset of [
    [...rows].sort(byGames(combined)).slice(0, MAX_MATCHUPS),
    rows
      .filter((row) => row.duel.games > 0)
      .sort(byGames((row) => row.duel.games))
      .slice(0, MAX_MATCHUPS),
    rows
      .filter((row) => row.multiplayer.games > 0)
      .sort(byGames((row) => row.multiplayer.games))
      .slice(0, MAX_MATCHUPS),
  ]) {
    for (const row of subset) keep.set(row.key, row)
  }
  return [...keep.values()].sort(byGames(combined))
}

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
    const [scanned, blocked] = await Promise.all([
      resultsFor(ctx, key).take(BREAKDOWN_SCAN + 1),
      blockedUserIdsFor(ctx, key.userId),
    ])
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
    const matchupMap = new Map<
      string,
      {
        key: string
        names: string[]
        duel: MatchupCounts
        multiplayer: MatchupCounts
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
      const entries = resultMatchups(result, blocked)
      if (entries.length) {
        const scope = matchupPodScope(result, result.opponents?.length ?? 0)
        for (const entry of entries) {
          const existing = matchupMap.get(entry.key) ?? {
            key: entry.key,
            names: entry.names,
            duel: emptyCounts(),
            multiplayer: emptyCounts(),
            lastAt: result.finishedAt,
          }
          matchupMap.set(entry.key, {
            ...existing,
            duel: scope === "duel" ? addOutcome(existing.duel, result.outcome) : existing.duel,
            multiplayer:
              scope === "multiplayer"
                ? addOutcome(existing.multiplayer, result.outcome)
                : existing.multiplayer,
            lastAt: Math.max(existing.lastAt, result.finishedAt),
          })
        }
      }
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
    const matchups = selectBoundedMatchups([...matchupMap.values()])
    return {
      all: totals[0],
      lists: totals.slice(1).filter((row) => row !== null),
      slices: [...slices.values()],
      matchups,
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

async function hydrateGameRow(
  ctx: QueryCtx,
  userId: Id<"users">,
  blocked: Set<Id<"users">>,
  result: Result,
) {
  const summary = result.summaryId ? await ctx.db.get(result.summaryId) : null
  const match = !summary && result.matchId ? await ctx.db.get(result.matchId) : null
  const seats = summary ? summarySeats(summary.players) : []
  const opponents = summary
    ? maskSummaryPlayersForViewer(summary.players, userId, blocked, {
        localGame: result.source === "local",
      }).flatMap((player, index) =>
        player.userId === userId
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
        .filter((seat) => seat.userId !== userId)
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
}

export const games = query({
  args: {
    deckKey: v.string(),
    fingerprint: v.optional(v.union(v.string(), v.null())),
    podSize: v.optional(v.number()),
    podScope: v.optional(v.union(v.literal("duel"), v.literal("multiplayer"))),
    wentFirst: v.optional(v.union(v.boolean(), v.null())),
    keptHand: v.optional(v.union(v.number(), v.null())),
    source: v.optional(v.union(v.literal("scryve"), v.literal("manual"))),
    matchupKey: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const key = await callerKey(ctx, args.deckKey)
    const opts = boundedPaginationOptions(args.paginationOpts, GAMES_PAGE_ROWS)
    if (args.matchupKey !== undefined) {
      const [scanned, blocked] = await Promise.all([
        resultsFor(ctx, key).take(BREAKDOWN_SCAN),
        blockedUserIdsFor(ctx, key.userId),
      ])
      const matched = scanned.filter((result) => {
        if (!countsOnce(result)) return false
        if (args.fingerprint !== undefined && (result.fingerprint ?? null) !== args.fingerprint)
          return false
        if (args.podSize !== undefined && result.podSize !== args.podSize) return false
        if (args.wentFirst !== undefined && (result.wentFirst ?? null) !== args.wentFirst)
          return false
        if (args.keptHand !== undefined && (result.keptHand ?? null) !== args.keptHand) return false
        if (args.source !== undefined && sourceGroup(result) !== args.source) return false
        if (
          args.podScope !== undefined &&
          matchupPodScope(result, result.opponents?.length ?? 0) !== args.podScope
        )
          return false
        return resultMatchups(result, blocked).some((entry) => entry.key === args.matchupKey)
      })
      const cursor = parseMatchupCursor(opts.cursor)
      const remaining = cursor
        ? matched.filter((result) => isAfterMatchupCursor(result, cursor))
        : matched
      const slice = remaining.slice(0, opts.numItems)
      const isDone = remaining.length <= opts.numItems
      return {
        page: await Promise.all(
          slice.map((result) => hydrateGameRow(ctx, key.userId, blocked, result)),
        ),
        isDone,
        continueCursor:
          isDone || slice.length === 0 ? "" : encodeMatchupCursor(slice[slice.length - 1]),
      }
    }
    const [page, blocked] = await Promise.all([
      resultsFor(ctx, key)
        .filter((q) =>
          q.and(
            q.or(q.eq(q.field("kind"), "game"), q.eq(q.field("source"), "manual")),
            args.fingerprint === undefined
              ? true
              : q.eq(q.field("fingerprint"), args.fingerprint ?? undefined),
            args.podSize === undefined ? true : q.eq(q.field("podSize"), args.podSize),
            args.podScope === undefined
              ? true
              : args.podScope === "duel"
                ? q.eq(q.field("podSize"), 2)
                : q.gte(q.field("podSize"), 3),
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
        .paginate(opts),
      blockedUserIdsFor(ctx, key.userId),
    ])
    return {
      ...page,
      page: await Promise.all(
        page.page.map((result) => hydrateGameRow(ctx, key.userId, blocked, result)),
      ),
    }
  },
})

const MAX_POINT_DECK_TOTAL_KEYS = 50

function projectDeckKeyTotal({
  deckKey,
  games,
  wins,
  losses,
  draws,
  unknown,
  manualMatches,
}: Doc<"deckKeyStats">) {
  return {
    deckKey,
    games,
    wins,
    losses,
    draws,
    unknown,
    ...(manualMatches ? { manualMatches } : {}),
  }
}

export const totalsByKey = query({
  args: { deckKeys: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (args.deckKeys !== undefined) {
      const keys = [...new Set(args.deckKeys.filter((key) => key.length > 0))].slice(
        0,
        MAX_DECK_TOTALS,
      )
      if (keys.length === 0) return []
      if (keys.length <= MAX_POINT_DECK_TOTAL_KEYS) {
        const rows = await Promise.all(
          keys.map((deckKey) =>
            ctx.db
              .query("deckKeyStats")
              .withIndex("by_user_and_deck_key_and_fingerprint", (q) =>
                q.eq("userId", user._id).eq("deckKey", deckKey).eq("fingerprint", "all"),
              )
              .unique(),
          ),
        )
        return rows.flatMap((row) => (row ? [projectDeckKeyTotal(row)] : []))
      }
      const wanted = new Set(keys)
      const rows = await ctx.db
        .query("deckKeyStats")
        .withIndex("by_user_and_fingerprint", (q) =>
          q.eq("userId", user._id).eq("fingerprint", "all"),
        )
        .take(MAX_DECK_TOTALS)
      return rows.filter((row) => wanted.has(row.deckKey)).map(projectDeckKeyTotal)
    }
    const rows = await ctx.db
      .query("deckKeyStats")
      .withIndex("by_user_and_fingerprint", (q) =>
        q.eq("userId", user._id).eq("fingerprint", "all"),
      )
      .take(MAX_DECK_TOTALS)
    return rows.map(projectDeckKeyTotal)
  },
})
