import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { requireUser } from "./lib/auth"
import {
  assertCanAddPlayer,
  assertPlannedRounds,
  assertResult,
  assertRoundMinutes,
  assertSettings,
  changeClock,
  confirmResult,
  eventError,
  reportResult,
  startRound,
  type EventActor,
  type EventTable,
} from "./lib/events/commands"
import { MAX_EVENT_PLAYERS, MAX_EVENT_ROUNDS, type EventSettings } from "./lib/events/model"
import { eventRules } from "./lib/events/rules"
import { computeStandings } from "./lib/events/standings"
import { eventPoints, eventStructure, eventTableResult } from "./lib/events/validators"
import {
  assertCodeGuessesOpen,
  countCodeMiss,
  limitEventLookup,
  limitGameRate,
} from "./lib/gameRateLimits"
import { assertGameSystem } from "./lib/integrations"
import { publicUsernameFor } from "./lib/moderation"
import { nameFailsGate } from "./lib/nameFilter"
import {
  assertDisplayName,
  assertEventName,
  assertGameName,
  assertManualCodeCandidates,
  isCoverPhoto,
  MAX_COVER_MEGABYTES,
  MAX_EVENT_ABOUT_LENGTH,
  MAX_VENUE_LENGTH,
  normalizeManualCode,
} from "./lib/policy"
import { formatDefinition, isSystemId, SYSTEMS } from "./lib/systems"

const isTimeZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const MAX_OPEN_EVENTS = 5
const MAX_LISTED_EVENTS = 30
const MAX_EVENT_TABLES = MAX_EVENT_PLAYERS * MAX_EVENT_ROUNDS

type Ctx = QueryCtx | MutationCtx

const bestOfValidator = v.union(v.literal(1), v.literal(3), v.literal(5))

const settingsOf = (event: Doc<"events">): EventSettings => ({
  structure: event.structure,
  bestOf: event.bestOf,
  points: event.points,
})

const tableOf = (table: Doc<"eventTables">): EventTable => ({
  round: table.round,
  table: table.table,
  playerIds: table.playerIds,
  result: table.result,
  status: table.status,
  reportedBy: table.reportedBy,
})

function codeOrUndefined(code: string) {
  try {
    return normalizeManualCode(code)
  } catch {
    return undefined
  }
}

function assertName(raw: string, assert: (name: string) => string) {
  const name = assert(raw)
  if (nameFailsGate(name)) throw eventError("name_rejected", "Choose a different name")
  return name
}

async function loadEvent(ctx: Ctx, eventId: Id<"events">) {
  const event = await ctx.db.get(eventId)
  if (!event) throw new Error("Event not found")
  return event
}

async function requireOrganizer(ctx: Ctx, event: Doc<"events">) {
  const user = await requireUser(ctx)
  if (event.ownerUserId !== user._id) throw new Error("Only the organizer can do that")
  return user
}

async function playerFor(ctx: Ctx, eventId: Id<"events">, userId: Id<"users">) {
  return await ctx.db
    .query("eventPlayers")
    .withIndex("by_event_and_user", (q) => q.eq("eventId", eventId).eq("userId", userId))
    .first()
}

async function requireActor(ctx: Ctx, event: Doc<"events">): Promise<EventActor> {
  const user = await requireUser(ctx)
  if (event.ownerUserId === user._id) return { kind: "organizer" }
  const player = await playerFor(ctx, event._id, user._id)
  if (!player) throw new Error("Join this event first")
  return { kind: "player", playerId: player._id }
}

async function loadPlayers(ctx: Pick<Ctx, "db">, eventId: Id<"events">) {
  return await ctx.db
    .query("eventPlayers")
    .withIndex("by_event", (q) => q.eq("eventId", eventId))
    .take(MAX_EVENT_PLAYERS)
}

async function loadTables(ctx: Ctx, eventId: Id<"events">, throughRound = MAX_EVENT_ROUNDS) {
  return await ctx.db
    .query("eventTables")
    .withIndex("by_event_and_round", (q) => q.eq("eventId", eventId).lte("round", throughRound))
    .take(MAX_EVENT_TABLES)
}

async function roundTables(ctx: Pick<Ctx, "db">, eventId: Id<"events">, round: number) {
  return await ctx.db
    .query("eventTables")
    .withIndex("by_event_and_round", (q) => q.eq("eventId", eventId).eq("round", round))
    .take(MAX_EVENT_PLAYERS)
}

async function addPlayer(
  ctx: MutationCtx,
  event: Doc<"events">,
  player: { name: string; userId?: Id<"users"> },
) {
  assertCanAddPlayer(event.status, event.playerCount)
  const now = Date.now()
  const playerId = await ctx.db.insert("eventPlayers", {
    eventId: event._id,
    ...player,
    joinedAt: now,
  })
  await ctx.db.patch(event._id, { playerCount: event.playerCount + 1, updatedAt: now })
  return playerId
}

const accountName = (user: Doc<"users">) => publicUsernameFor(user) ?? user.displayName

function assertEventGame(args: { system: string; gameName?: string; format: string }) {
  if (args.system === "none") {
    const gameName = args.gameName === undefined ? "" : assertName(args.gameName, assertGameName)
    if (!gameName) throw new Error("Name the game")
    return { system: "none", gameName, format: "" }
  }
  const system = assertGameSystem(args.system)
  if (!formatDefinition(system, args.format)) throw new Error("Choose a format for this game")
  return { system, format: args.format }
}

async function claimCode(ctx: MutationCtx, candidates: string[]) {
  assertManualCodeCandidates(candidates)
  for (const candidate of candidates) {
    const code = normalizeManualCode(candidate)
    const taken = await ctx.db
      .query("events")
      .withIndex("by_code", (q) => q.eq("code", code))
      .first()
    if (!taken) return code
  }
  throw new Error("Event code collision; retry with fresh candidates")
}

export const create = mutation({
  args: {
    name: v.string(),
    system: v.string(),
    gameName: v.optional(v.string()),
    format: v.string(),
    structure: eventStructure,
    bestOf: bestOfValidator,
    points: v.optional(eventPoints),
    plannedRounds: v.number(),
    roundMinutes: v.number(),
    codeCandidates: v.array(v.string()),
    joinAsPlayer: v.boolean(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    await limitGameRate(ctx, "eventCreate", user._id)
    const name = assertName(args.name, assertEventName)
    if (!name) throw new Error("Name the event")
    const game = assertEventGame(args)
    const settings = assertSettings({
      structure: args.structure,
      bestOf: args.bestOf,
      points: args.points ?? eventRules(game.system).defaultPoints,
    })
    let open = 0
    for (const status of ["registration", "active"] as const)
      open += (
        await ctx.db
          .query("events")
          .withIndex("by_owner_user_and_status", (q) =>
            q.eq("ownerUserId", user._id).eq("status", status),
          )
          .take(MAX_OPEN_EVENTS)
      ).length
    if (open >= MAX_OPEN_EVENTS)
      throw eventError(
        "event_limit",
        `Finish an event first; you can run ${MAX_OPEN_EVENTS} at once`,
      )
    const code = await claimCode(ctx, args.codeCandidates)
    const now = Date.now()
    const eventId = await ctx.db.insert("events", {
      ownerUserId: user._id,
      code,
      name,
      ...game,
      ...settings,
      plannedRounds: settings.structure === "open" ? 0 : assertPlannedRounds(args.plannedRounds),
      roundMinutes: assertRoundMinutes(args.roundMinutes),
      status: "registration",
      round: 0,
      playerCount: 0,
      createdAt: now,
      updatedAt: now,
    })
    if (args.joinAsPlayer)
      await addPlayer(ctx, (await ctx.db.get(eventId))!, {
        name: accountName(user),
        userId: user._id,
      })
    return { eventId, code }
  },
})

export const update = mutation({
  args: {
    eventId: v.id("events"),
    name: v.optional(v.string()),
    plannedRounds: v.optional(v.number()),
    roundMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (event.status === "finished") throw eventError("event_finished", "This event has finished")
    const name = args.name === undefined ? undefined : assertName(args.name, assertEventName)
    if (name === "") throw new Error("Name the event")
    await ctx.db.patch(event._id, {
      ...(name === undefined ? {} : { name }),
      ...(args.plannedRounds === undefined || event.structure === "open"
        ? {}
        : { plannedRounds: assertPlannedRounds(args.plannedRounds) }),
      ...(args.roundMinutes === undefined
        ? {}
        : { roundMinutes: assertRoundMinutes(args.roundMinutes) }),
      updatedAt: Date.now(),
    })
    return null
  },
})

/** why: a miss spends the shared guess budget, so callers must return null on one; a throw rolls the token back. */
async function eventForCode(ctx: MutationCtx, raw: string) {
  await assertCodeGuessesOpen(ctx, "events")
  const code = codeOrUndefined(raw)
  const event = code
    ? await ctx.db
        .query("events")
        .withIndex("by_code", (q) => q.eq("code", code))
        .first()
    : null
  if (!event) await countCodeMiss(ctx, "events")
  return event
}

export const join = mutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    await limitGameRate(ctx, "eventJoin", user._id)
    const event = await eventForCode(ctx, args.code)
    if (!event) return null
    const existing = await playerFor(ctx, event._id, user._id)
    if (existing) return { eventId: event._id, playerId: existing._id }
    const playerId = await addPlayer(ctx, event, { name: accountName(user), userId: user._id })
    return { eventId: event._id, playerId }
  },
})

export const addGuest = mutation({
  args: { eventId: v.id("events"), name: v.string() },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    return await addPlayer(ctx, event, { name: assertName(args.name, assertDisplayName) })
  },
})

export const dropPlayer = mutation({
  args: { playerId: v.id("eventPlayers") },
  handler: async (ctx, args) => {
    const player = await ctx.db.get(args.playerId)
    if (!player) throw new Error("Player not found")
    const event = await loadEvent(ctx, player.eventId)
    const user = await requireUser(ctx)
    if (event.ownerUserId !== user._id && player.userId !== user._id)
      throw new Error("Only the organizer can drop another player")
    if (event.status === "finished") throw eventError("event_finished", "This event has finished")
    const now = Date.now()
    if (event.round === 0) {
      await ctx.db.delete(player._id)
      await ctx.db.patch(event._id, { playerCount: event.playerCount - 1, updatedAt: now })
    } else if (player.droppedAt === undefined) {
      await ctx.db.patch(player._id, { droppedAt: now })
      await ctx.db.patch(event._id, { updatedAt: now })
    }
    return null
  },
})

export const undropPlayer = mutation({
  args: { playerId: v.id("eventPlayers") },
  handler: async (ctx, args) => {
    const player = await ctx.db.get(args.playerId)
    if (!player) throw new Error("Player not found")
    const event = await loadEvent(ctx, player.eventId)
    await requireOrganizer(ctx, event)
    if (event.status === "finished") throw eventError("event_finished", "This event has finished")
    await ctx.db.patch(player._id, { droppedAt: undefined })
    return null
  },
})

export const startNextRound = mutation({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    const [players, tables] = await Promise.all([
      loadPlayers(ctx, event._id),
      loadTables(ctx, event._id),
    ])
    const next = startRound({
      status: event.status,
      round: event.round,
      players: players.map((player) => ({
        id: player._id,
        dropped: player.droppedAt !== undefined,
      })),
      tables: tables.map(tableOf),
      settings: settingsOf(event),
      random: Math.random,
    })
    const now = Date.now()
    const playerIds = new Map(players.map((player) => [player._id as string, player._id]))
    for (const table of next.tables)
      await ctx.db.insert("eventTables", {
        eventId: event._id,
        round: table.round,
        table: table.table,
        playerIds: table.playerIds.map((id) => playerIds.get(id)!),
        status: table.status,
        result: table.result,
        updatedAt: now,
      })
    await ctx.db.patch(event._id, {
      status: "active",
      round: next.round,
      clock: { startedAt: now, durationMs: event.roundMinutes * 60_000 },
      updatedAt: now,
    })
    return next.round
  },
})

async function loadTable(ctx: Ctx, tableId: Id<"eventTables">) {
  const table = await ctx.db.get(tableId)
  if (!table) throw new Error("Table not found")
  return { table, event: await loadEvent(ctx, table.eventId) }
}

async function patchTable(
  ctx: MutationCtx,
  table: Doc<"eventTables">,
  patch: Pick<EventTable, "result" | "status" | "reportedBy">,
) {
  await ctx.db.patch(table._id, {
    result: patch.result,
    status: patch.status,
    reportedBy:
      patch.reportedBy === undefined
        ? undefined
        : (ctx.db.normalizeId("eventPlayers", patch.reportedBy) ?? undefined),
    updatedAt: Date.now(),
  })
}

export const report = mutation({
  args: { tableId: v.id("eventTables"), result: v.union(eventTableResult, v.null()) },
  handler: async (ctx, args) => {
    const { table, event } = await loadTable(ctx, args.tableId)
    const actor = await requireActor(ctx, event)
    const result =
      args.result && assertResult(table, args.result, settingsOf(event), eventRules(event.system))
    await patchTable(
      ctx,
      table,
      reportResult(
        { status: event.status, round: event.round, table: tableOf(table) },
        actor,
        result,
      ),
    )
    return null
  },
})

export const confirm = mutation({
  args: { tableId: v.id("eventTables") },
  handler: async (ctx, args) => {
    const { table, event } = await loadTable(ctx, args.tableId)
    const actor = await requireActor(ctx, event)
    await patchTable(
      ctx,
      table,
      confirmResult({ status: event.status, round: event.round, table: tableOf(table) }, actor),
    )
    return null
  },
})

export const adjustClock = mutation({
  args: {
    eventId: v.id("events"),
    action: v.union(
      v.object({ kind: v.literal("pause") }),
      v.object({ kind: v.literal("resume") }),
      v.object({ kind: v.literal("adjust"), minutes: v.number() }),
    ),
  },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (event.status !== "active" || !event.clock) throw new Error("No round is running")
    const now = Date.now()
    await ctx.db.patch(event._id, {
      clock: changeClock(event.clock, args.action, now),
      updatedAt: now,
    })
    return null
  },
})

export const finish = mutation({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (event.status === "finished") return null
    const now = Date.now()
    await ctx.db.patch(event._id, {
      status: "finished",
      clock: undefined,
      finishedAt: now,
      updatedAt: now,
    })
    return null
  },
})

export const remove = mutation({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (event.round !== 0) throw new Error("Finish the event instead; it already has results")
    if (event.structure === "open" && event.status === "finished")
      throw eventError("event_finished", "This event has finished")
    for (const player of await loadPlayers(ctx, event._id)) await ctx.db.delete(player._id)
    if (event.coverId) await ctx.storage.delete(event.coverId)
    await ctx.db.delete(event._id)
    return null
  },
})

const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
const SLUG_LENGTH = 10

async function ensureSlug(ctx: MutationCtx, event: Doc<"events">) {
  if (event.slug) return event.slug
  const bytes = crypto.getRandomValues(new Uint8Array(SLUG_LENGTH))
  const slug = Array.from(bytes, (byte) => SLUG_ALPHABET[byte % SLUG_ALPHABET.length]).join("")
  await ctx.db.patch(event._id, { slug })
  return slug
}

function assertPageText(raw: string, max: number) {
  const text = raw.trim()
  if (text.length > max) throw new Error(`Keep it to ${max} characters`)
  if (nameFailsGate(text)) throw eventError("name_rejected", "Choose different words")
  return text || undefined
}

export const updatePage = mutation({
  args: {
    eventId: v.id("events"),
    startsAt: v.number(),
    timeZone: v.optional(v.string()),
    venue: v.string(),
    about: v.string(),
  },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (Number.isNaN(new Date(args.startsAt).getTime())) throw new Error("Choose a start time")
    const timeZone = args.timeZone ?? event.timeZone
    if (!timeZone || !isTimeZone(timeZone)) throw new Error("Unknown time zone")
    await ctx.db.patch(event._id, {
      startsAt: args.startsAt,
      timeZone,
      venue: assertPageText(args.venue, MAX_VENUE_LENGTH),
      about: assertPageText(args.about, MAX_EVENT_ABOUT_LENGTH),
      updatedAt: Date.now(),
    })
    return await ensureSlug(ctx, event)
  },
})

export const coverUploadUrl = mutation({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    await requireOrganizer(ctx, await loadEvent(ctx, args.eventId))
    return await ctx.storage.generateUploadUrl()
  },
})

export const setCover = mutation({
  args: { eventId: v.id("events"), coverId: v.union(v.id("_storage"), v.null()) },
  handler: async (ctx, args) => {
    const event = await loadEvent(ctx, args.eventId)
    await requireOrganizer(ctx, event)
    if (args.coverId) {
      const file = await ctx.db.system.get("_storage", args.coverId)
      if (!file || !isCoverPhoto({ type: file.contentType, size: file.size }))
        throw eventError(
          "cover_rejected",
          `Choose a JPEG or PNG photo under ${MAX_COVER_MEGABYTES} MB`,
        )
    }
    const coverId = args.coverId
    if (coverId) {
      const holder = await ctx.db
        .query("events")
        .withIndex("by_cover_id", (q) => q.eq("coverId", coverId))
        .first()
      if (holder && holder._id !== event._id) throw new Error("That photo belongs to another event")
    }
    if (event.coverId && event.coverId !== args.coverId) await ctx.storage.delete(event.coverId)
    await ctx.db.patch(event._id, { coverId: args.coverId ?? undefined, updatedAt: Date.now() })
    return null
  },
})

export const pageSettings = query({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId)
    if (!event || !(await viewerOf(ctx, event)).isOrganizer) return null
    return {
      name: event.name,
      slug: event.slug ?? null,
      startsAt: event.startsAt ?? null,
      venue: event.venue ?? "",
      about: event.about ?? "",
      coverUrl: event.coverId ? await ctx.storage.getUrl(event.coverId) : null,
    }
  },
})

const STRUCTURE_LABELS = { swiss: "Swiss", pods: "Pods", open: "Open play" } as const

export const page = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const event = await ctx.db
      .query("events")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique()
    if (!event) return null
    const system = isSystemId(event.system) ? SYSTEMS[event.system] : undefined
    return {
      name: event.name,
      game: system
        ? [system.shortLabel, formatDefinition(event.system, event.format)?.label ?? event.format]
        : [event.gameName ?? ""],
      structure: STRUCTURE_LABELS[event.structure],
      bestOf: event.structure === "swiss" && event.bestOf > 1 ? event.bestOf : null,
      status: event.status,
      playerCount: event.playerCount,
      startsAt: event.startsAt ?? null,
      timeZone: event.timeZone ?? null,
      venue: event.venue ?? null,
      about: event.about ?? null,
      coverUrl: event.coverId ? await ctx.storage.getUrl(event.coverId) : null,
      version: event.updatedAt,
    }
  },
})

const nearbyTable = v.object({
  round: v.number(),
  table: v.number(),
  playerIds: v.array(v.string()),
  status: v.union(v.literal("open"), v.literal("reported"), v.literal("confirmed")),
  result: v.optional(eventTableResult),
  reportedBy: v.optional(v.string()),
})

export const importNearby = mutation({
  args: {
    nearbyId: v.string(),
    name: v.string(),
    format: v.string(),
    structure: v.union(v.literal("swiss"), v.literal("pods")),
    bestOf: bestOfValidator,
    points: eventPoints,
    plannedRounds: v.number(),
    roundMinutes: v.number(),
    round: v.number(),
    createdAt: v.number(),
    finishedAt: v.number(),
    players: v.array(
      v.object({ id: v.string(), name: v.string(), droppedAt: v.optional(v.number()) }),
    ),
    tables: v.array(nearbyTable),
    codeCandidates: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const existing = await ctx.db
      .query("events")
      .withIndex("by_owner_user_and_nearby_id", (q) =>
        q.eq("ownerUserId", user._id).eq("nearbyId", args.nearbyId),
      )
      .first()
    if (existing) return { eventId: existing._id, ownerId: user.clerkUserId }
    await limitGameRate(ctx, "eventCreate", user._id)
    const name = assertName(args.name, assertEventName)
    if (!name) throw new Error("Name the event")
    if (!formatDefinition("mtg", args.format)) throw new Error("Choose a format for this game")
    const settings = assertSettings({
      structure: args.structure,
      bestOf: args.bestOf,
      points: args.points,
    })
    if (args.players.length > MAX_EVENT_PLAYERS)
      throw eventError("event_full", `An event can have at most ${MAX_EVENT_PLAYERS} players`)
    if (!Number.isInteger(args.round) || args.round < 0 || args.round > MAX_EVENT_ROUNDS)
      throw new Error(`An event can have at most ${MAX_EVENT_ROUNDS} rounds`)
    if (args.tables.length > MAX_EVENT_TABLES) throw new Error("Too many tables")
    const known = new Set(args.players.map((player) => player.id))
    if (known.size !== args.players.length) throw new Error("Duplicate player")
    const seated = new Set<string>()
    for (const table of args.tables) {
      for (const key of [
        `table:${table.round}:${table.table}`,
        ...table.playerIds.map((id) => `seat:${table.round}:${id}`),
      ]) {
        if (seated.has(key)) throw new Error("A player or table appears twice in one round")
        seated.add(key)
      }
      if (!Number.isInteger(table.round) || table.round < 1 || table.round > args.round)
        throw new Error("A table belongs to a round that wasn't played")
      if (table.playerIds.some((id) => !known.has(id))) throw new Error("Unknown player")
      if (table.result?.kind === "bye") {
        if (table.playerIds.length !== 1) throw new Error("Only a lone player gets a bye")
      } else if (table.result) assertResult(table, table.result, settings, eventRules("mtg"))
    }
    const code = await claimCode(ctx, args.codeCandidates)
    const now = Date.now()
    const eventId = await ctx.db.insert("events", {
      ownerUserId: user._id,
      code,
      name,
      system: "mtg",
      format: args.format,
      ...settings,
      plannedRounds: assertPlannedRounds(args.plannedRounds),
      roundMinutes: assertRoundMinutes(args.roundMinutes),
      status: "finished",
      round: args.round,
      playerCount: args.players.length,
      createdAt: args.createdAt,
      updatedAt: now,
      finishedAt: args.finishedAt,
      nearbyId: args.nearbyId,
    })
    const playerIds = new Map<string, Id<"eventPlayers">>()
    for (const player of args.players)
      playerIds.set(
        player.id,
        await ctx.db.insert("eventPlayers", {
          eventId,
          name: assertName(player.name, assertDisplayName),
          joinedAt: args.createdAt,
          ...(player.droppedAt === undefined ? {} : { droppedAt: player.droppedAt }),
        }),
      )
    for (const table of args.tables)
      await ctx.db.insert("eventTables", {
        eventId,
        round: table.round,
        table: table.table,
        playerIds: table.playerIds.map((id) => playerIds.get(id)!),
        status: table.status,
        result: table.result,
        reportedBy: table.reportedBy === undefined ? undefined : playerIds.get(table.reportedBy),
        updatedAt: now,
      })
    return { eventId, ownerId: user.clerkUserId }
  },
})

export const resolveCode = mutation({
  args: { code: v.string(), deviceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await limitEventLookup(ctx, args.deviceId)
    const event = await eventForCode(ctx, args.code)
    return event?._id ?? null
  },
})

/** why: installed display screens from before `resolveCode` still call this. A query cannot spend rate-limit tokens, so remove it once they age out. */
export const byCode = query({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const code = codeOrUndefined(args.code)
    if (!code) return null
    const event = await ctx.db
      .query("events")
      .withIndex("by_code", (q) => q.eq("code", code))
      .first()
    return event?._id ?? null
  },
})

async function eventBoard(ctx: Pick<QueryCtx, "db">, event: Doc<"events">) {
  const [players, tables] = await Promise.all([
    loadPlayers(ctx, event._id),
    roundTables(ctx, event._id, event.round),
  ])
  const users = await Promise.all(
    players.map((player) => (player.userId ? ctx.db.get(player.userId) : null)),
  )
  return {
    id: event._id,
    code: event.code,
    name: event.name,
    system: event.system,
    gameName: event.gameName,
    format: event.format,
    structure: event.structure,
    bestOf: event.bestOf,
    points: event.points,
    plannedRounds: event.plannedRounds,
    roundMinutes: event.roundMinutes,
    status: event.status,
    round: event.round,
    clock: event.clock ?? null,
    players: players.map((player, index) => {
      const user = users[index]
      return {
        id: player._id,
        name: user ? accountName(user) : player.name,
        guest: player.userId === undefined,
        dropped: player.droppedAt !== undefined,
      }
    }),
    tables: tables
      .map((table) => ({
        id: table._id,
        table: table.table,
        playerIds: table.playerIds,
        status: table.status,
        result: table.result ?? null,
        reportedBy: table.reportedBy ?? null,
      }))
      .sort((a, b) => a.table - b.table),
  }
}

async function viewerOf(ctx: QueryCtx, event: Doc<"events">) {
  const identity = await ctx.auth.getUserIdentity()
  const user = identity
    ? await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
        .unique()
    : null
  if (!user) return { isOrganizer: false, myPlayerId: null }
  const player = await playerFor(ctx, event._id, user._id)
  return { isOrganizer: event.ownerUserId === user._id, myPlayerId: player?._id ?? null }
}

/** why: reading the caller makes Convex cache per account, rerunning for every phone on each change. Taking only `db` makes that a compile error. */
export const board = query({
  args: { eventId: v.id("events") },
  handler: async ({ db }, args) => {
    const event = await db.get(args.eventId)
    return event ? await eventBoard({ db }, event) : null
  },
})

export const viewer = query({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId)
    return event ? await viewerOf(ctx, event) : null
  },
})

/** why: installed apps from before board and viewer still call this; public, so a signed-out store screen can show the event from its code alone. */
export const view = query({
  args: { eventId: v.id("events") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId)
    if (!event) return null
    const [board, viewer] = await Promise.all([eventBoard(ctx, event), viewerOf(ctx, event)])
    return { ...board, ...viewer }
  },
})

/** why: callers pass the last complete round, so every report in the current round doesn't rerun standings on every phone. */
export const standings = query({
  args: { eventId: v.id("events"), throughRound: v.number() },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId)
    if (!event) return null
    if (!Number.isInteger(args.throughRound) || args.throughRound < 0) return []
    const [players, tables] = await Promise.all([
      loadPlayers(ctx, event._id),
      loadTables(ctx, event._id, Math.min(args.throughRound, event.round)),
    ])
    return computeStandings({
      players: players.map((player) => ({
        id: player._id,
        dropped: player.droppedAt !== undefined,
      })),
      tables: tables.map(tableOf),
      settings: settingsOf(event),
      rules: eventRules(event.system),
    })
  },
})

export const roundResults = query({
  args: { eventId: v.id("events"), round: v.number() },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.round) || args.round < 1 || args.round > MAX_EVENT_ROUNDS) return []
    const tables = await roundTables(ctx, args.eventId, args.round)
    return tables
      .map((table) => ({
        id: table._id,
        table: table.table,
        playerIds: table.playerIds,
        status: table.status,
        result: table.result ?? null,
      }))
      .sort((a, b) => a.table - b.table)
  },
})

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return []
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique()
    if (!user) return []
    const [ownedGroups, joined] = await Promise.all([
      Promise.all(
        (["registration", "active", "finished"] as const).map((status) =>
          ctx.db
            .query("events")
            .withIndex("by_owner_user_and_status", (q) =>
              q.eq("ownerUserId", user._id).eq("status", status),
            )
            .order("desc")
            .take(MAX_LISTED_EVENTS),
        ),
      ),
      ctx.db
        .query("eventPlayers")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .order("desc")
        .take(MAX_LISTED_EVENTS),
    ])
    const events = new Map(ownedGroups.flat().map((event) => [event._id, event]))
    const joinedEventIds = [
      ...new Set(joined.map((player) => player.eventId).filter((id) => !events.has(id))),
    ]
    const joinedEvents = await Promise.all(joinedEventIds.map((id) => ctx.db.get(id)))
    for (const event of joinedEvents) if (event) events.set(event._id, event)
    return [...events.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_LISTED_EVENTS)
      .map((event) => ({
        id: event._id,
        name: event.name,
        system: event.system,
        gameName: event.gameName,
        format: event.format,
        structure: event.structure,
        status: event.status,
        round: event.round,
        playerCount: event.playerCount,
        isOrganizer: event.ownerUserId === user._id,
        updatedAt: event.updatedAt,
      }))
  },
})
