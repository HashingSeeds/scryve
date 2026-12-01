import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { MAX_EVENT_PLAYERS, MAX_EVENT_ROUNDS } from "./lib/events/model"
import {
  applyHubCommand,
  createHubEvent,
  hubStandings,
  joinHub,
  nearbyImport,
} from "../src/features/events/nearby/hubEvent"

const swiss = {
  name: "Friday Modern",
  system: "mtg",
  format: "modern",
  structure: "swiss" as const,
  bestOf: 3 as const,
  plannedRounds: 3,
  roundMinutes: 50,
  joinAsPlayer: false,
}

async function setup(players = ["ana", "ben", "cat"]) {
  const t = makeConvexTest()
  const organizer = await signedIn(t, "organizer")
  const { eventId, code } = await organizer.mutation(api.events.create, {
    ...swiss,
    codeCandidates: ["ABC123"],
  })
  const actors = new Map<string, Awaited<ReturnType<typeof signedIn>>>()
  for (const name of players) {
    const actor = await signedIn(t, name)
    await actor.mutation(api.events.join, { code: code.toLowerCase() })
    actors.set(name, actor)
  }
  return { t, organizer, eventId, code, actors }
}

async function deleteAccount(t: ConvexTestHarness, subject: string) {
  const requestId = await t.run(async (ctx) => {
    const user = (await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", subject))
      .unique())!
    return await ctx.db.insert("accountDeletionRequests", {
      clerkUserId: subject,
      userId: user._id,
      status: "processing",
      attempts: 0,
      requestedAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  for (let step = 0; step < 8; step += 1)
    await t.mutation(internal.accountDeletion.processUserLinkedData, { requestId })
}

async function tablesOf(t: ConvexTestHarness, eventId: Id<"events">) {
  const view = await t.query(api.events.view, { eventId })
  return view!.tables
}

describe("events", () => {
  it("pairs a round with a bye for the odd player and starts the clock", async () => {
    const { t, organizer, eventId } = await setup()
    await organizer.mutation(api.events.startNextRound, { eventId })
    const view = await t.query(api.events.view, { eventId })
    expect(view).toMatchObject({ status: "active", round: 1, isOrganizer: false })
    expect(view!.clock).toMatchObject({ durationMs: 50 * 60_000 })
    expect(view!.tables.map((table) => table.playerIds.length)).toEqual([2, 1])
    expect(view!.tables[1]).toMatchObject({ status: "confirmed", result: { kind: "bye" } })
  })

  it("serves every caller one board, says who is asking apart, and keeps view for older apps", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana", "ben"])
    const ana = actors.get("ana")!
    const board = await t.query(api.events.board, { eventId })
    expect(await organizer.query(api.events.board, { eventId })).toEqual(board)
    expect(await ana.query(api.events.board, { eventId })).toEqual(board)
    expect(board).not.toHaveProperty("isOrganizer")

    const anaViewer = await ana.query(api.events.viewer, { eventId })
    expect(anaViewer).toEqual({ isOrganizer: false, myPlayerId: board!.players[0].id })
    expect(await organizer.query(api.events.viewer, { eventId })).toEqual({
      isOrganizer: true,
      myPlayerId: null,
    })
    expect(await t.query(api.events.viewer, { eventId })).toEqual({
      isOrganizer: false,
      myPlayerId: null,
    })
    expect(await ana.query(api.events.view, { eventId })).toEqual({ ...board, ...anaViewer })
  })

  it("lets one player report and another at the table confirm", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana", "ben"])
    await organizer.mutation(api.events.startNextRound, { eventId })
    const [table] = await tablesOf(t, eventId)
    const ana = actors.get("ana")!
    const ben = actors.get("ben")!
    const anaView = await ana.query(api.events.view, { eventId })
    const anaSeat = table.playerIds.indexOf(anaView!.myPlayerId!)
    const gamesWon = anaSeat === 0 ? [2, 1] : [1, 2]

    await ana.mutation(api.events.report, {
      tableId: table.id,
      result: { kind: "match", gamesWon, gamesDrawn: 0 },
    })
    await expect(ana.mutation(api.events.confirm, { tableId: table.id })).rejects.toThrow(
      "Another player at your table confirms your report",
    )
    await ben.mutation(api.events.confirm, { tableId: table.id })
    expect((await tablesOf(t, eventId))[0]).toMatchObject({ status: "confirmed" })
    await expect(
      ben.mutation(api.events.report, {
        tableId: table.id,
        result: { kind: "match", gamesWon: [2, 0], gamesDrawn: 0 },
      }),
    ).rejects.toThrow("Ask the organizer to change a confirmed result")

    const standings = await t.query(api.events.standings, { eventId, throughRound: 1 })
    expect(standings![0]).toMatchObject({ playerId: anaView!.myPlayerId, points: 3, rank: 1 })
  })

  it("keeps players off other tables and rejects impossible scores", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana", "ben", "cat", "dan"])
    await organizer.mutation(api.events.startNextRound, { eventId })
    const tables = await tablesOf(t, eventId)
    const ana = actors.get("ana")!
    const anaId = (await ana.query(api.events.view, { eventId }))!.myPlayerId!
    const other = tables.find((table) => !table.playerIds.includes(anaId))!
    const mine = tables.find((table) => table.playerIds.includes(anaId))!

    await expect(
      ana.mutation(api.events.report, {
        tableId: other.id,
        result: { kind: "match", gamesWon: [2, 0], gamesDrawn: 0 },
      }),
    ).rejects.toThrow("You can only report your own table")
    await expect(
      ana.mutation(api.events.report, {
        tableId: mine.id,
        result: { kind: "match", gamesWon: [3, 0], gamesDrawn: 0 },
      }),
    ).rejects.toThrow("Each player wins 0–2 games")
  })

  it("waits for every result before pairing the next round, and the organizer can enter them", async () => {
    const { t, organizer, eventId } = await setup(["ana", "ben"])
    await organizer.mutation(api.events.startNextRound, { eventId })
    await expect(organizer.mutation(api.events.startNextRound, { eventId })).rejects.toThrow(
      "Enter every result before the next round",
    )
    const [table] = await tablesOf(t, eventId)
    await organizer.mutation(api.events.report, {
      tableId: table.id,
      result: { kind: "match", gamesWon: [1, 1], gamesDrawn: 1 },
    })
    expect((await tablesOf(t, eventId))[0]).toMatchObject({ status: "confirmed" })
    await organizer.mutation(api.events.startNextRound, { eventId })
    expect((await t.query(api.events.view, { eventId }))!.round).toBe(2)
  })

  it("removes a player who drops before the first round and keeps one who drops after", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana", "ben", "cat"])
    const cat = actors.get("cat")!
    const catId = (await cat.query(api.events.view, { eventId }))!.myPlayerId!
    await cat.mutation(api.events.dropPlayer, { playerId: catId })
    expect((await t.query(api.events.view, { eventId }))!.players).toHaveLength(2)

    const guestId = await organizer.mutation(api.events.addGuest, { eventId, name: "Dee" })
    await organizer.mutation(api.events.startNextRound, { eventId })
    await organizer.mutation(api.events.dropPlayer, { playerId: guestId })
    const players = (await t.query(api.events.view, { eventId }))!.players
    expect(players.find((player) => player.id === guestId)).toMatchObject({
      guest: true,
      dropped: true,
    })
  })

  it("runs an event for a game Scryve doesn't know under the name the organizer typed", async () => {
    const t = makeConvexTest()
    const organizer = await signedIn(t, "organizer")
    const other = { ...swiss, system: "none", format: "", codeCandidates: ["OTHER1"] }
    await expect(organizer.mutation(api.events.create, other)).rejects.toThrow("Name the game")
    const { eventId, code } = await organizer.mutation(api.events.create, {
      ...other,
      gameName: " One Piece ",
    })
    for (const name of ["ana", "ben"])
      await (await signedIn(t, name)).mutation(api.events.join, { code })
    await organizer.mutation(api.events.startNextRound, { eventId })
    const [table] = await tablesOf(t, eventId)
    await organizer.mutation(api.events.report, {
      tableId: table.id,
      result: { kind: "match", gamesWon: [2, 1], gamesDrawn: 0 },
    })
    expect(await t.query(api.events.board, { eventId })).toMatchObject({
      system: "none",
      gameName: "One Piece",
    })
    const standings = await t.query(api.events.standings, { eventId, throughRound: 1 })
    expect(standings!.map((standing) => standing.points)).toEqual([3, 0])
  })

  it("runs open play as a sign-up list with no rounds", async () => {
    const t = makeConvexTest()
    const organizer = await signedIn(t, "organizer")
    const { eventId, code } = await organizer.mutation(api.events.create, {
      ...swiss,
      structure: "open",
      bestOf: 1,
      codeCandidates: ["OPEN01"],
    })
    for (const name of ["ana", "ben"])
      await (await signedIn(t, name)).mutation(api.events.join, { code })
    await expect(organizer.mutation(api.events.startNextRound, { eventId })).rejects.toThrow(
      "Open play has no rounds",
    )
    await organizer.mutation(api.events.finish, { eventId })
    await expect(organizer.mutation(api.events.remove, { eventId })).rejects.toThrow(
      "This event has finished",
    )
    expect(await t.query(api.events.board, { eventId })).toMatchObject({
      structure: "open",
      plannedRounds: 0,
      status: "finished",
      players: [{ name: expect.any(String) }, { name: expect.any(String) }],
    })
  })

  it("shares an event page with the details the organizer chose, and only the organizer edits it", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana"])
    const details = {
      eventId,
      startsAt: Date.UTC(2026, 11, 5, 0, 30),
      timeZone: "America/Chicago",
      venue: " Dragon's Lair ",
      about: "Bring a Modern deck.",
    }
    await expect(actors.get("ana")!.mutation(api.events.updatePage, details)).rejects.toThrow(
      "Only the organizer can do that",
    )
    const { timeZone: _, ...withoutZone } = details
    await expect(organizer.mutation(api.events.updatePage, withoutZone)).rejects.toThrow(
      "Unknown time zone",
    )
    await expect(
      organizer.mutation(api.events.updatePage, { ...details, startsAt: 1e16 }),
    ).rejects.toThrow("Choose a start time")
    const slug = await organizer.mutation(api.events.updatePage, details)
    expect(await organizer.mutation(api.events.updatePage, { ...withoutZone, about: "" })).toBe(
      slug,
    )
    expect(await t.query(api.events.page, { slug })).toEqual({
      name: "Friday Modern",
      game: ["Magic", "Modern"],
      structure: "Swiss",
      bestOf: 3,
      status: "registration",
      playerCount: 1,
      startsAt: details.startsAt,
      timeZone: "America/Chicago",
      venue: "Dragon's Lair",
      about: null,
      coverUrl: null,
      version: expect.any(Number),
    })
    expect(await t.query(api.events.page, { slug: "nope" })).toBeNull()
  })

  it("refuses a cover that isn't a photo", async () => {
    const { t, organizer, eventId } = await setup([])
    const page = await t.run((ctx) =>
      ctx.storage.store(new Blob(["<html>"], { type: "text/html" })),
    )
    await expect(
      organizer.mutation(api.events.setCover, { eventId, coverId: page }),
    ).rejects.toThrow("Choose a JPEG or PNG photo")
  })

  it("caps how many unfinished events one organizer runs", async () => {
    const t = makeConvexTest()
    const organizer = await signedIn(t, "organizer")
    for (let index = 0; index < 5; index++)
      await organizer.mutation(api.events.create, {
        ...swiss,
        codeCandidates: [`CODE0${index}`],
      })
    await expect(
      organizer.mutation(api.events.create, { ...swiss, codeCandidates: ["CODE05"] }),
    ).rejects.toThrow("Finish an event first")
  })

  it("refuses an unknown code once a player has guessed too many", async () => {
    const { actors } = await setup(["ana"])
    const ana = actors.get("ana")!
    for (let guess = 0; guess < 9; guess += 1)
      expect(await ana.mutation(api.events.join, { code: `ZZZZ${10 + guess}` })).toBeNull()
    await expect(ana.mutation(api.events.join, { code: "ZZZZ99" })).rejects.toThrow(
      "Too many requests",
    )
  })

  describe("code lookups", () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it("lets a signed-out display find its event, a few lookups a device", async () => {
      const { t, eventId, code } = await setup([])
      for (let lookup = 0; lookup < 10; lookup += 1)
        expect(await t.mutation(api.events.resolveCode, { code, deviceId: "display-a" })).toBe(
          eventId,
        )
      await expect(
        t.mutation(api.events.resolveCode, { code, deviceId: "display-a" }),
      ).rejects.toThrow("Too many requests")
      expect(await t.mutation(api.events.resolveCode, { code, deviceId: "display-b" })).toBe(
        eventId,
      )
    })

    it("caps signed-out lookups across every device", async () => {
      const { t, code } = await setup([])
      for (let device = 0; device < 30; device += 1)
        await t.mutation(api.events.resolveCode, { code, deviceId: `display-${device}` })
      await expect(
        t.mutation(api.events.resolveCode, { code, deviceId: "display-new" }),
      ).rejects.toThrow("Too many requests")
    })

    it("caps wrong codes across accounts, then refuses live codes too", async () => {
      const { t, code } = await setup([])
      for (let account = 0; account < 12; account += 1) {
        const guesser = await signedIn(t, `guesser-${account}`)
        for (let guess = 0; guess < 10; guess += 1)
          expect(
            await guesser.mutation(api.events.join, {
              code: `Z${String(account * 10 + guess).padStart(5, "0")}`,
            }),
          ).toBeNull()
      }
      const player = await signedIn(t, "player")
      await expect(player.mutation(api.events.join, { code })).rejects.toThrow("Too many requests")
    })
  })

  it("keeps the organizer's controls from players", async () => {
    const { actors, eventId } = await setup()
    await expect(
      actors.get("ana")!.mutation(api.events.startNextRound, { eventId }),
    ).rejects.toThrow("Only the organizer")
  })

  it("starts the next round on a reported result without waiting for confirmation", async () => {
    const { t, organizer, eventId, actors } = await setup(["ana", "ben"])
    await organizer.mutation(api.events.startNextRound, { eventId })
    const [table] = await tablesOf(t, eventId)
    const reporter = [...actors.values()][0]!
    await reporter.mutation(api.events.report, {
      tableId: table!.id,
      result: { kind: "match", gamesWon: [2, 0], gamesDrawn: 0 },
    })

    expect(await organizer.mutation(api.events.startNextRound, { eventId })).toBe(2)
  })

  it("detaches a deleted organizer and anonymizes a deleted player", async () => {
    jest.useFakeTimers()
    const { t, organizer, eventId } = await setup(["ana", "ben"])
    await organizer.mutation(api.events.startNextRound, { eventId })
    const slug = await organizer.mutation(api.events.updatePage, {
      eventId,
      startsAt: 0,
      timeZone: "UTC",
      venue: "Dragon's Lair",
      about: "",
    })
    await deleteAccount(t, "organizer")
    await deleteAccount(t, "ana")
    expect(await t.query(api.events.page, { slug })).toBeNull()

    const rows = await t.run(async (ctx) => ({
      event: await ctx.db.get(eventId),
      players: await ctx.db
        .query("eventPlayers")
        .withIndex("by_event", (q) => q.eq("eventId", eventId))
        .collect(),
    }))
    expect(rows.event).toMatchObject({ status: "finished" })
    expect(rows.event?.ownerUserId).toBeUndefined()
    expect(rows.event?.clock).toBeUndefined()
    expect(rows.players.map((player) => [player.name, player.userId === undefined])).toEqual([
      ["Deleted player", true],
      ["ben", false],
    ])
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  describe("importing a nearby event", () => {
    const nearby = {
      nearbyId: "event_abc",
      name: "Wifi Night",
      format: "modern",
      structure: "swiss" as const,
      bestOf: 3 as const,
      points: { win: 3, draw: 1, loss: 0 },
      plannedRounds: 1,
      roundMinutes: 50,
      round: 1,
      createdAt: 1,
      finishedAt: 2,
      players: [
        { id: "p1", name: "Kim" },
        { id: "p2", name: "Gus" },
        { id: "p3", name: "Lin" },
      ],
      tables: [
        {
          round: 1,
          table: 1,
          playerIds: ["p1", "p2"],
          status: "confirmed" as const,
          result: { kind: "match" as const, gamesWon: [2, 1], gamesDrawn: 0 },
          reportedBy: "p1",
        },
        {
          round: 1,
          table: 2,
          playerIds: ["p3"],
          status: "confirmed" as const,
          result: { kind: "bye" as const },
        },
      ],
      codeCandidates: ["NRB123", "NRB124"],
    }

    it("stores the finished event once, however often it's sent", async () => {
      const { t, organizer } = await setup([])
      const first = await organizer.mutation(api.events.importNearby, nearby)
      const again = await organizer.mutation(api.events.importNearby, nearby)
      expect(again.eventId).toBe(first.eventId)
      expect(again.ownerId).toBe("organizer")

      const view = await t.query(api.events.view, { eventId: first.eventId })
      expect(view).toMatchObject({ status: "finished", round: 1, name: "Wifi Night" })
      const standings = await t.query(api.events.standings, {
        eventId: first.eventId,
        throughRound: 1,
      })
      expect(standings!.map((row) => [row.points, row.wins])).toEqual([
        [3, 1],
        [3, 1],
        [0, 0],
      ])
    })

    it.each([
      [
        "a table naming a player the event doesn't have",
        { tables: [{ ...nearby.tables[0]!, playerIds: ["p1", "ghost"] }] },
        "Unknown player",
      ],
      [
        "a player listed twice",
        { players: [...nearby.players, { id: "p1", name: "Kim again" }] },
        "Duplicate player",
      ],
      [
        "a player seated twice in a round",
        { tables: [nearby.tables[0]!, { ...nearby.tables[1]!, playerIds: ["p1"] }] },
        "appears twice",
      ],
      [
        "a table number used twice in a round",
        { tables: [nearby.tables[0]!, { ...nearby.tables[1]!, table: 1 }] },
        "appears twice",
      ],
      [
        "a table in a round that wasn't played",
        { tables: [{ ...nearby.tables[0]!, round: 2 }] },
        "wasn't played",
      ],
      [
        "a bye shared by two players",
        { tables: [{ ...nearby.tables[1]!, playerIds: ["p1", "p3"] }] },
        "lone player",
      ],
    ])("refuses %s", async (_case, change, message) => {
      const { organizer } = await setup([])
      await expect(
        organizer.mutation(api.events.importNearby, { ...nearby, nearbyId: "event_x", ...change }),
      ).rejects.toThrow(message)
    })

    it("saves the largest event a host can run, with the host's standings", async () => {
      let event = createHubEvent(
        {
          id: "event_max",
          code: "MAX123",
          name: "Store Championship",
          format: "modern",
          structure: "swiss",
          bestOf: 3,
          plannedRounds: MAX_EVENT_ROUNDS,
          roundMinutes: 50,
        },
        1,
      )
      for (let seat = 1; seat <= MAX_EVENT_PLAYERS; seat++)
        event = joinHub(
          event,
          { name: `Player ${seat}`, token: `token-${seat}-0000000` },
          `p${seat}`,
        ).event
      const organizer = { kind: "organizer" } as const
      for (let round = 1; round <= MAX_EVENT_ROUNDS; round++) {
        event = applyHubCommand(event, organizer, { kind: "startRound" }, round)
        for (const table of event.tables)
          if (table.round === round && table.status === "open")
            event = applyHubCommand(
              event,
              organizer,
              {
                kind: "report",
                tableId: table.id,
                result: {
                  kind: "match",
                  gamesWon: table.table % 3 ? [2, 1] : [1, 1],
                  gamesDrawn: 1,
                },
              },
              round,
            )
      }
      event = applyHubCommand(event, organizer, { kind: "finish" }, MAX_EVENT_ROUNDS + 1)

      const { t, organizer: account } = await setup([])
      const { eventId } = await account.mutation(
        api.events.importNearby,
        nearbyImport(event, ["MAX123", "MAX124"]),
      )
      const saved = await t.query(api.events.standings, {
        eventId,
        throughRound: MAX_EVENT_ROUNDS,
      })
      const names = new Map(event.players.map((player) => [player.id, player.name]))
      const view = await t.query(api.events.view, { eventId })
      const savedNames = new Map<string, string>(
        view!.players.map((player) => [player.id, player.name]),
      )
      const tables = await t.run((ctx) =>
        ctx.db
          .query("eventTables")
          .withIndex("by_event_and_round", (q) => q.eq("eventId", eventId))
          .collect(),
      )
      expect(tables).toHaveLength((MAX_EVENT_PLAYERS / 2) * MAX_EVENT_ROUNDS)
      expect(
        saved!.map(({ playerId, ...row }) => ({ ...row, name: savedNames.get(playerId) })),
      ).toEqual(
        hubStandings(event, MAX_EVENT_ROUNDS).map(({ playerId, ...row }) => ({
          ...row,
          name: names.get(playerId),
        })),
      )
    })

    it("gives each organizer their own copy of the same nearby event", async () => {
      const { t, organizer } = await setup([])
      const other = await signedIn(t, "other-organizer")
      const mine = await organizer.mutation(api.events.importNearby, nearby)
      const theirs = await other.mutation(api.events.importNearby, {
        ...nearby,
        codeCandidates: ["NRB125", "NRB126"],
      })
      expect(theirs.eventId).not.toBe(mine.eventId)
    })
  })
})
