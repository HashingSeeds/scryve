import { ConvexError, v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { mutation, type MutationCtx } from "./_generated/server"
import { requireUser } from "./lib/auth"
import { assertDeckGameFormat, DEFAULT_DECK_GAME } from "./lib/deckGames"
import { assertDeckKey, assertDeckFingerprint, pinnedDeck } from "./lib/deckKeys"
import { limitResultRate } from "./lib/deckRateLimits"
import { hasFeature, PREMIUM_FEATURES } from "./lib/entitlements"
import { assertGameSystem } from "./lib/integrations"
import {
  assertGameScores,
  decidedMatchOutcomes,
  MAX_GAMES_PER_MATCH,
  type MatchBestOf,
  type MatchOutcome,
} from "./lib/matchResults"
import { assertDeckLabel, deckLabelValidator } from "./lib/opponentDecks"
import {
  assertDeckName,
  assertDisplayName,
  assertEventName,
  assertMatchFinishedAt,
  assertRoundNumber,
  MATCH_FINISHED_AT_GRACE_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
} from "./lib/policy"
import { recordMatchResult, removeMatchResult } from "./lib/results"
import { attachesDecks } from "./lib/systems"

const outcomeValidator = v.union(
  v.literal("win"),
  v.literal("loss"),
  v.literal("draw"),
  v.literal("unknown"),
)

export const bestOfValidator = v.union(v.literal(1), v.literal(3), v.literal(5))

const seatResultFields = {
  seat: v.number(),
  gamesWon: v.optional(v.number()),
  gamesDrawn: v.optional(v.number()),
  outcome: outcomeValidator,
}

type MatchSeat = Doc<"matches">["seats"][number]
// why: same rows a match doc can hold, so a doc never needs rewriting on read.
const MAX_ROWS_PER_MATCH = 10

function assertMatchPublicId(publicId: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(publicId)) throw new Error("Invalid match identifier")
}

function assertSeatNumbers(seats: readonly { seat: number }[]) {
  if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS)
    throw new Error(`A match must have ${MIN_PLAYERS}–${MAX_PLAYERS} seats`)
  const numbers = new Set<number>()
  for (const { seat } of seats) {
    if (!Number.isInteger(seat) || seat < 1 || seat > MAX_PLAYERS || numbers.has(seat))
      throw new Error("Seats must be unique numbers between 1 and 6")
    numbers.add(seat)
  }
}

async function ownedDeckVersion(
  ctx: MutationCtx,
  userId: Id<"users">,
  deckVersionId: Id<"deckVersions">,
) {
  const version = await ctx.db.get(deckVersionId)
  const deck = version ? await ctx.db.get(version.deckId) : null
  if (
    !version ||
    !deck ||
    deck.ownerUserId !== userId ||
    deck.archivedAt !== undefined ||
    version.archivedAt !== undefined
  )
    throw new ConvexError({ code: "deck_not_found", message: "Deck not found" })
  return { deck, version }
}

export const recordManualMatch = mutation({
  args: {
    publicId: v.string(),
    bestOf: bestOfValidator,
    system: v.optional(v.string()),
    format: v.optional(v.string()),
    finishedAt: v.number(),
    eventName: v.optional(v.string()),
    roundNumber: v.optional(v.number()),
    me: v.object({
      ...seatResultFields,
      deckVersionId: v.optional(v.id("deckVersions")),
      deckKey: v.optional(v.string()),
      deckFingerprint: v.optional(v.string()),
      deckName: v.optional(v.string()),
    }),
    opponents: v.array(
      v.object({
        ...seatResultFields,
        displayName: v.string(),
        deckName: v.optional(v.string()),
        deckLabel: v.optional(deckLabelValidator),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    assertMatchPublicId(args.publicId)
    const existing = await ctx.db
      .query("matches")
      .withIndex("by_public_id", (q) => q.eq("publicId", args.publicId))
      .unique()
    if (existing) {
      if (existing.source !== "manual" || existing.ownerUserId !== user._id)
        throw new ConvexError({ code: "match_conflict", message: "Match already recorded" })
      return { matchId: existing._id }
    }
    if (!(await hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit)))
      await limitResultRate(ctx, "manualResult", user._id)
    const now = Date.now()
    const finishedAt = assertMatchFinishedAt(args.finishedAt, now)
    assertSeatNumbers([args.me, ...args.opponents])
    assertGameScores([args.me, ...args.opponents], args.bestOf)
    const named = args.system === undefined ? undefined : assertGameSystem(args.system)
    const found =
      args.me.deckVersionId && attachesDecks(named)
        ? await ownedDeckVersion(ctx, user._id, args.me.deckVersionId)
        : undefined
    let system: string | undefined
    let format: string | undefined
    if (named !== undefined) {
      system = named
      format = args.format === undefined ? undefined : assertDeckGameFormat(system, args.format)
    } else if (args.format !== undefined) {
      throw new Error("Format requires a game system")
    } else if (found) {
      system = found.deck.game ?? DEFAULT_DECK_GAME
      format = found.deck.format
    }
    const decks = attachesDecks(system)
    const attached = decks ? found : undefined
    const me = decks
      ? args.me
      : { ...args.me, deckKey: undefined, deckFingerprint: undefined, deckName: undefined }
    if (me.deckKey !== undefined) assertDeckKey(me.deckKey)
    if (me.deckFingerprint !== undefined) assertDeckFingerprint(me.deckFingerprint)
    // why: the app sends the match date's local midnight, so the list stays known through that day.
    const listKeptSinceMatchDay =
      attached &&
      (attached.version.updatedAt ?? attached.version.createdAt) <=
        finishedAt + MATCH_FINISHED_AT_GRACE_MS
    const deckFingerprint =
      me.deckFingerprint ??
      (listKeptSinceMatchDay
        ? (await pinnedDeck(ctx, attached.version._id)).deckFingerprint
        : undefined)
    const eventName = args.eventName === undefined ? undefined : assertEventName(args.eventName)
    const roundNumber =
      args.roundNumber === undefined ? undefined : assertRoundNumber(args.roundNumber)
    const scoreFields = (seat: { gamesWon?: number; gamesDrawn?: number }) => ({
      ...(seat.gamesWon === undefined ? {} : { gamesWon: seat.gamesWon }),
      ...(seat.gamesDrawn === undefined ? {} : { gamesDrawn: seat.gamesDrawn }),
    })
    const seats: MatchSeat[] = [
      {
        seat: args.me.seat,
        displayName: user.displayName,
        userId: user._id,
        ...(attached
          ? { deckKey: attached.deck.deckKey }
          : me.deckKey
            ? { deckKey: me.deckKey }
            : {}),
        ...(deckFingerprint ? { deckFingerprint } : {}),
        ...(attached
          ? {
              deckId: attached.deck._id,
              deckVersionId: attached.version._id,
              deckName: attached.deck.name,
            }
          : me.deckKey && me.deckName?.trim()
            ? { deckName: assertDeckName(me.deckName) }
            : {}),
        ...scoreFields(args.me),
        outcome: args.me.outcome,
      },
      ...(await Promise.all(
        args.opponents.map(async (opponent) => ({
          seat: opponent.seat,
          displayName: assertDisplayName(opponent.displayName),
          ...(!decks || opponent.deckName === undefined || opponent.deckName.trim() === ""
            ? {}
            : { deckName: assertDeckName(opponent.deckName) }),
          deckLabel: decks ? await assertDeckLabel(ctx, system, opponent.deckLabel) : undefined,
          ...scoreFields(opponent),
          outcome: opponent.outcome,
        })),
      )),
    ].sort((left, right) => left.seat - right.seat)
    const matchId = await ctx.db.insert("matches", {
      publicId: args.publicId,
      ownerUserId: user._id,
      source: "manual",
      bestOf: args.bestOf,
      ...(system ? { system } : {}),
      ...(format ? { format } : {}),
      seats,
      ...(eventName ? { eventName } : {}),
      ...(roundNumber === undefined ? {} : { roundNumber }),
      finishedAt,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("gameHistoryEntries", {
      userId: user._id,
      source: "manual",
      matchId,
      finishedAt,
      outcome: args.me.outcome,
    })
    await recordMatchResult(ctx, (await ctx.db.get(matchId))!)
    return { matchId }
  },
})

export const deleteManualMatch = mutation({
  args: { matchId: v.id("matches") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const match = await ctx.db.get(args.matchId)
    if (!match || match.source !== "manual" || match.ownerUserId !== user._id)
      throw new ConvexError({ code: "match_not_found", message: "Match not found" })
    const history = await ctx.db
      .query("gameHistoryEntries")
      .withIndex("by_user_and_finished_at", (q) =>
        q.eq("userId", user._id).eq("finishedAt", match.finishedAt),
      )
      .filter((q) => q.eq(q.field("matchId"), match._id))
      .take(MAX_ROWS_PER_MATCH)
    for (const entry of history) await ctx.db.delete(entry._id)
    await removeMatchResult(ctx, match)
    await ctx.db.delete(match._id)
    return null
  },
})

export const publishedMatchValidator = v.object({
  publicId: v.string(),
  bestOf: bestOfValidator,
  gameNumber: v.number(),
})

export type PublishedMatchSeat = Pick<
  MatchSeat,
  | "seat"
  | "displayName"
  | "userId"
  | "deckId"
  | "deckVersionId"
  | "deckName"
  | "deckKey"
  | "deckFingerprint"
  | "deckLabel"
>

function assertGameNumber(gameNumber: number) {
  if (!Number.isInteger(gameNumber) || gameNumber < 1 || gameNumber > MAX_GAMES_PER_MATCH)
    throw new Error(`A match holds at most ${MAX_GAMES_PER_MATCH} games`)
}

async function matchByPublicId(ctx: MutationCtx, publicId: string) {
  assertMatchPublicId(publicId)
  return await ctx.db
    .query("matches")
    .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
    .unique()
}

type ScryveMatch = Extract<Doc<"matches">, { source: "connected" }>

async function ownedScryveMatch(ctx: MutationCtx, user: Doc<"users">, publicId: string) {
  const match = await matchByPublicId(ctx, publicId)
  if (!match || match.source !== "connected" || match.ownerUserId !== user._id)
    throw new ConvexError({ code: "match_not_found", message: "Match not found" })
  return match
}

async function matchGames(ctx: MutationCtx, match: ScryveMatch) {
  const games = await Promise.all(match.gameIds.map((gameId) => ctx.db.get(gameId)))
  return games.flatMap((game) => (game ? [game] : []))
}

function meSeatOf(seats: readonly PublishedMatchSeat[]) {
  return seats.find((seat) => seat.userId !== undefined)
}

export async function linkPublishedGameToMatch(
  ctx: MutationCtx,
  user: Doc<"users">,
  match: { publicId: string; bestOf: MatchBestOf; gameNumber: number },
  game: { id: Id<"games">; system?: string; format?: string; seats: PublishedMatchSeat[] },
): Promise<Id<"matches">> {
  assertGameNumber(match.gameNumber)
  const now = Date.now()
  const existing = await matchByPublicId(ctx, match.publicId)
  if (!existing) {
    assertSeatNumbers(game.seats)
    return await ctx.db.insert("matches", {
      publicId: match.publicId,
      ownerUserId: user._id,
      source: "connected",
      status: "active",
      bestOf: match.bestOf,
      ...(game.system ? { system: game.system } : {}),
      ...(game.format ? { format: game.format } : {}),
      seats: game.seats,
      gameIds: [game.id],
      createdAt: now,
      updatedAt: now,
    })
  }
  if (existing.source !== "connected" || existing.ownerUserId !== user._id)
    throw new ConvexError({ code: "match_conflict", message: "Match belongs to another account" })
  if (existing.status !== "active")
    throw new ConvexError({ code: "match_finished", message: "This match already ended" })
  if (existing.seats.length !== game.seats.length)
    throw new Error("A match keeps the same seats for every game")
  const lockedSeat = meSeatOf(existing.seats)
  const mySeat = meSeatOf(game.seats)
  if (
    lockedSeat?.seat !== mySeat?.seat ||
    (attachesDecks(game.system) &&
      (lockedSeat?.deckVersionId !== mySeat?.deckVersionId ||
        (lockedSeat?.deckKey !== undefined &&
          mySeat?.deckKey !== undefined &&
          lockedSeat.deckKey !== mySeat.deckKey)))
  )
    throw new Error("A match keeps the same seat and deck for every game")
  if (existing.gameIds.includes(game.id)) return existing._id
  if (existing.gameIds.length >= MAX_GAMES_PER_MATCH)
    throw new Error(`A match holds at most ${MAX_GAMES_PER_MATCH} games`)
  const games = await matchGames(ctx, existing)
  if (games.some((other) => other.matchGameNumber === match.gameNumber))
    throw new Error(`Game ${match.gameNumber} of this match was already published`)
  const ordered = [...games.map((other) => ({ id: other._id, number: other.matchGameNumber ?? 0 }))]
  ordered.push({ id: game.id, number: match.gameNumber })
  ordered.sort((left, right) => left.number - right.number)
  await ctx.db.patch(existing._id, { gameIds: ordered.map((entry) => entry.id), updatedAt: now })
  return existing._id
}

/** why: the server scores a match from the games it holds, so a client cannot finalize a score its games do not show. */
async function matchScoreFromGames(ctx: MutationCtx, match: ScryveMatch, gameCount: number) {
  const games = await matchGames(ctx, match)
  const ordinals = new Set(games.map((game) => game.matchGameNumber))
  if (
    games.length !== gameCount ||
    Array.from({ length: gameCount }, (_, index) => index + 1).some((n) => !ordinals.has(n))
  )
    throw new Error("Some games of this match are missing or still uploading")
  const wins = new Map(match.seats.map((seat) => [seat.seat, 0]))
  let draws = 0
  for (const game of games) {
    const summary = await ctx.db
      .query("gameSummaries")
      .withIndex("by_game", (q) => q.eq("gameId", game._id))
      .unique()
    if (!summary) throw new Error("A game of this match is missing its summary")
    if (summary.resultKind === "draw") draws += 1
    else if (summary.resultKind === "win")
      for (const player of summary.players)
        if (player.outcome === "win") wins.set(player.seat, (wins.get(player.seat) ?? 0) + 1)
  }
  return { wins, draws }
}

// why: a retry after a lost ack must not count the match twice.
export const finishScryveMatch = mutation({
  args: {
    publicId: v.string(),
    finishedAt: v.number(),
    gameCount: v.number(),
    seats: v.array(
      v.object({
        seat: v.number(),
        gamesWon: v.number(),
        gamesDrawn: v.number(),
        outcome: outcomeValidator,
      }),
    ),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const match = await ownedScryveMatch(ctx, user, args.publicId)
    if (match.status === "finished") return { matchId: match._id }
    if (match.status !== "active")
      throw new ConvexError({ code: "match_finished", message: "This match already ended" })
    const now = Date.now()
    const finishedAt = assertMatchFinishedAt(args.finishedAt, now)
    assertGameNumber(args.gameCount)
    const results = new Map(args.seats.map((seat) => [seat.seat, seat]))
    if (
      results.size !== args.seats.length ||
      results.size !== match.seats.length ||
      match.seats.some((seat) => !results.has(seat.seat))
    )
      throw new Error("A match result needs every seat exactly once")
    const score = await matchScoreFromGames(ctx, match, args.gameCount)
    if (
      args.seats.some(
        (seat) => seat.gamesWon !== score.wins.get(seat.seat) || seat.gamesDrawn !== score.draws,
      )
    )
      throw new Error("The match score does not match its published games")
    assertGameScores(args.seats, match.bestOf)
    const seats = match.seats.map((seat) => {
      const result = results.get(seat.seat)!
      return {
        ...seat,
        gamesWon: result.gamesWon,
        gamesDrawn: result.gamesDrawn,
        outcome: result.outcome,
      }
    })
    await ctx.db.patch(match._id, { status: "finished", finishedAt, seats, updatedAt: now })
    await recordMatchResult(ctx, (await ctx.db.get(match._id))!)
    return { matchId: match._id }
  },
})

type HostedGame = Pick<
  Doc<"games">,
  "_id" | "publicId" | "hostUserId" | "system" | "format" | "matchId" | "matchGameNumber"
>

export async function openHostedMatch(
  ctx: MutationCtx,
  game: HostedGame,
  players: readonly Pick<Doc<"gamePlayers">, "seat" | "displayName" | "userId">[],
  bestOf: MatchBestOf,
  carried?: { gameNumber: number; gamesDrawn: number; gamesWon: ReadonlyMap<number, number> },
) {
  const now = Date.now()
  const matchId = await ctx.db.insert("matches", {
    publicId: game.publicId,
    ...(game.hostUserId ? { ownerUserId: game.hostUserId } : {}),
    source: "connected",
    status: "active",
    bestOf,
    ...(game.system ? { system: game.system } : {}),
    ...(game.format ? { format: game.format } : {}),
    seats: [...players]
      .sort((left, right) => left.seat - right.seat)
      .map((player) => ({
        seat: player.seat,
        displayName: player.displayName,
        ...(player.userId ? { userId: player.userId } : {}),
        ...(carried
          ? { gamesWon: carried.gamesWon.get(player.seat) ?? 0, gamesDrawn: carried.gamesDrawn }
          : {}),
      })),
    gameIds: [game._id],
    createdAt: now,
    updatedAt: now,
  })
  await ctx.db.patch(game._id, {
    matchBestOf: bestOf,
    matchId,
    matchGameNumber: carried?.gameNumber ?? 1,
  })
}

export async function continueHostedMatch(
  ctx: MutationCtx,
  finished: HostedGame,
  next: HostedGame,
) {
  const match = finished.matchId ? await ctx.db.get(finished.matchId) : null
  if (match?.source !== "connected" || match.status !== "active") return false
  await ctx.db.patch(match._id, { gameIds: [...match.gameIds, next._id], updatedAt: Date.now() })
  await ctx.db.patch(next._id, {
    matchBestOf: match.bestOf,
    matchId: match._id,
    matchGameNumber: (finished.matchGameNumber ?? 0) + 1,
  })
  return true
}

export async function hostedMatchIsFull(ctx: MutationCtx, game: HostedGame) {
  const match = game.matchId ? await ctx.db.get(game.matchId) : null
  return (
    match?.source === "connected" &&
    match.status === "active" &&
    match.gameIds.length >= MAX_GAMES_PER_MATCH
  )
}

async function finishedSummaries(ctx: MutationCtx, match: ScryveMatch) {
  const summaries = await Promise.all(
    match.gameIds.map((gameId) =>
      ctx.db
        .query("gameSummaries")
        .withIndex("by_game", (q) => q.eq("gameId", gameId))
        .unique(),
    ),
  )
  return summaries.flatMap((summary) =>
    summary && (summary.terminalStatus ?? "finished") === "finished" ? [summary] : [],
  )
}

async function finishHostedMatch(
  ctx: MutationCtx,
  match: ScryveMatch,
  seats: MatchSeat[],
  outcomes: readonly MatchOutcome[],
  last: Doc<"gameSummaries"> | undefined,
) {
  const now = Date.now()
  await ctx.db.patch(match._id, {
    status: "finished",
    finishedAt: last?.finishedAt ?? now,
    updatedAt: now,
    seats: seats.map((seat, index) => {
      const player = last?.players.find((candidate) => candidate.seat === seat.seat)
      return {
        ...seat,
        outcome: outcomes[index],
        ...(player?.deckId ? { deckId: player.deckId } : {}),
        ...(player?.deckVersionId ? { deckVersionId: player.deckVersionId } : {}),
        ...(player?.deckNameAtFinish ? { deckName: player.deckNameAtFinish } : {}),
        ...(player?.deckKey ? { deckKey: player.deckKey } : {}),
        ...(player?.deckFingerprint ? { deckFingerprint: player.deckFingerprint } : {}),
        ...(player?.deckLabel ? { deckLabel: player.deckLabel } : {}),
      }
    }),
  })
  await recordMatchResult(ctx, (await ctx.db.get(match._id))!)
}

const isScored = (match: ScryveMatch) =>
  match.seats.some((seat) => (seat.gamesWon ?? 0) + (seat.gamesDrawn ?? 0) > 0)

/**
 * why: every way a hosted game ends passes through here, so the match score never depends on which screen ended the game.
 * Each game adds to the running score instead of recounting, so a score carried in from a local match is kept.
 */
export async function scoreHostedMatch(
  ctx: MutationCtx,
  game: HostedGame,
  summary: Doc<"gameSummaries">,
  ended: { discarded: boolean },
) {
  const match = game.matchId ? await ctx.db.get(game.matchId) : null
  if (match?.source !== "connected" || match.status !== "active") return
  const now = Date.now()
  if (ended.discarded)
    return await ctx.db.patch(match._id, {
      gameIds: match.gameIds.filter((gameId) => gameId !== game._id),
      updatedAt: now,
    })
  if ((summary.terminalStatus ?? "finished") !== "finished") {
    if (match.gameIds.length === 1 && !isScored(match))
      await ctx.db.patch(match._id, { status: "abandoned", updatedAt: now })
    return
  }
  const drawn = summary.resultKind === "draw" ? 1 : 0
  const seats = match.seats.map((seat) => ({
    ...seat,
    gamesWon:
      (seat.gamesWon ?? 0) +
      (summary.players.some((player) => player.seat === seat.seat && player.outcome === "win")
        ? 1
        : 0),
    gamesDrawn: (seat.gamesDrawn ?? 0) + drawn,
  }))
  const outcomes = decidedMatchOutcomes(
    seats.map((seat) => seat.gamesWon),
    match.bestOf,
  )
  if (outcomes) return await finishHostedMatch(ctx, match, seats, outcomes, summary)
  await ctx.db.patch(match._id, { seats, updatedAt: now })
}

export async function settleHostedMatch(ctx: MutationCtx, game: HostedGame) {
  const match = game.matchId ? await ctx.db.get(game.matchId) : null
  if (match?.source !== "connected" || match.status !== "active") return
  if (!isScored(match)) {
    await ctx.db.patch(match._id, { status: "abandoned", updatedAt: Date.now() })
    return
  }
  const wins = match.seats.map((seat) => seat.gamesWon ?? 0)
  const most = Math.max(...wins)
  const leaders = wins.filter((count) => count === most).length
  const outcomes: MatchOutcome[] =
    leaders === 1 ? wins.map((count) => (count === most ? "win" : "loss")) : wins.map(() => "draw")
  const last = (await finishedSummaries(ctx, match)).at(-1)
  await finishHostedMatch(ctx, match, match.seats, outcomes, last)
}

export async function endHostedMatch(
  ctx: MutationCtx,
  matchId: Id<"matches">,
  outcomes: readonly { seat: number; outcome: "win" | "loss" | "draw" }[],
) {
  const match = await ctx.db.get(matchId)
  if (match?.source !== "connected")
    throw new ConvexError({ code: "match_not_found", message: "Match not found" })
  if (match.status === "finished") return
  const last = (await finishedSummaries(ctx, match)).at(-1)
  if (match.status !== "active" || (!last && !isScored(match)))
    throw new ConvexError({
      code: "match_needs_game",
      message: "Finish a game before ending the match",
    })
  const chosen = new Map(outcomes.map(({ seat, outcome }) => [seat, outcome]))
  if (
    chosen.size !== outcomes.length ||
    chosen.size !== match.seats.length ||
    match.seats.some((seat) => !chosen.has(seat.seat))
  )
    throw new Error("A match result needs every seat exactly once")
  const result = match.seats.map((seat) => chosen.get(seat.seat)!)
  assertGameScores(
    match.seats.map((seat, index) => ({ ...seat, outcome: result[index] })),
    match.bestOf,
  )
  await finishHostedMatch(ctx, match, match.seats, result, last)
}
