import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"

const MATCH_AT = Date.UTC(2026, 9, 3)
const GAME_AT = Date.UTC(2026, 9, 2)
const PUBLIC_ID = "manual-match-000001"

async function seedGame(t: ConvexTestHarness, userId: Id<"users">) {
  await t.run(async (ctx) => {
    const gameId = await ctx.db.insert("games", {
      publicId: "history-game-0000000000000001",
      hostUserId: userId,
      mode: "connected",
      status: "finished",
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      createdAt: GAME_AT,
      updatedAt: GAME_AT,
    })
    const summaryId = await ctx.db.insert("gameSummaries", {
      gameId,
      publicId: "history-game-0000000000000001",
      terminalStatus: "finished",
      startingLife: 20,
      ruleset: "standard",
      eventCount: 3,
      finishedAt: GAME_AT,
      players: [],
    })
    await ctx.db.insert("gameHistoryEntries", {
      userId,
      gameId,
      summaryId,
      finishedAt: GAME_AT,
      outcome: "loss",
    })
  })
}

async function recordMatch(actor: ReturnType<ConvexTestHarness["withIdentity"]>) {
  return await actor.mutation(api.matches.recordManualMatch, {
    publicId: PUBLIC_ID,
    bestOf: 3,
    finishedAt: MATCH_AT,
    eventName: "FNM",
    roundNumber: 2,
    me: { seat: 1, gamesWon: 2, gamesDrawn: 0, outcome: "win" },
    opponents: [{ seat: 2, displayName: "Bob", deckName: "Burn", gamesWon: 1, outcome: "loss" }],
  })
}

describe("history.entries", () => {
  it("lists manual matches and Scryve games in one page, newest first", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-owner", "Alice")
    const { userId } = actor
    await seedGame(t, userId)
    const { matchId } = await recordMatch(actor)

    const result = await actor.query(api.history.entries, {
      paginationOpts: { cursor: null, numItems: 10 },
    })

    expect(result.isDone).toBe(true)
    expect(result.migrationRequired).toBe(true)
    expect(result.page).toEqual([
      {
        kind: "match",
        matchId,
        publicId: PUBLIC_ID,
        bestOf: 3,
        eventName: "FNM",
        roundNumber: 2,
        finishedAt: MATCH_AT,
        outcome: "win",
        seats: [
          { seat: 1, displayName: "Alice", gamesWon: 2, gamesDrawn: 0, outcome: "win", mine: true },
          {
            seat: 2,
            displayName: "Bob",
            deckName: "Burn",
            gamesWon: 1,
            outcome: "loss",
            mine: false,
          },
        ],
      },
      expect.objectContaining({
        kind: "game",
        publicId: "history-game-0000000000000001",
        eventCount: 3,
        finishedAt: GAME_AT,
        outcome: "loss",
        terminalStatus: "finished",
      }),
    ])
    const game = result.page[1]
    expect(game.kind === "game" && game.source).toBeUndefined()
  })
})

const SCRYVE_MATCH_ID = "match_local_bo3_000001"

function scryveMatchGame(gameNumber: number, winner: "me" | "them") {
  const finishedAt = GAME_AT + gameNumber * 60_000
  return {
    publicId: `game_local_match_${String(gameNumber).padStart(6, "0")}`,
    system: "mtg",
    format: "modern",
    ruleset: "modern",
    startingLife: 20,
    startedAt: finishedAt - 30_000,
    finishedAt,
    eventCount: 3,
    players: [
      { localId: "me", seat: 1, displayName: "Alice", color: "#7C3AED", currentLife: 4, me: true },
      { localId: "them", seat: 2, displayName: "Grace", color: "#2563EB", currentLife: 0 },
    ],
    result: { kind: "win" as const, winnerLocalIds: [winner] },
    match: { publicId: SCRYVE_MATCH_ID, bestOf: 3 as const, gameNumber },
  }
}

describe("history.entries Scryve matches", () => {
  it("adds the match summary to every game of a Scryve match", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-owner", "Alice")
    const page = async () =>
      (await actor.query(api.history.entries, { paginationOpts: { cursor: null, numItems: 10 } }))
        .page

    await actor.mutation(api.games.publishFinishedLocalGame, scryveMatchGame(1, "me"))
    await actor.mutation(api.games.publishFinishedLocalGame, scryveMatchGame(2, "them"))
    const active = await page()
    expect(active.map((row) => (row.kind === "game" ? row.match : undefined))).toEqual([
      {
        publicId: SCRYVE_MATCH_ID,
        bestOf: 3,
        status: "active",
        seats: [
          { seat: 1, mine: true },
          { seat: 2, mine: false },
        ],
      },
      expect.objectContaining({ publicId: SCRYVE_MATCH_ID, status: "active" }),
    ])

    await actor.mutation(api.games.publishFinishedLocalGame, scryveMatchGame(3, "me"))
    const finishedAt = GAME_AT + 4 * 60_000
    await actor.mutation(api.matches.finishScryveMatch, {
      publicId: SCRYVE_MATCH_ID,
      finishedAt,
      gameCount: 3,
      seats: [
        { seat: 1, gamesWon: 2, gamesDrawn: 0, outcome: "win" },
        { seat: 2, gamesWon: 1, gamesDrawn: 0, outcome: "loss" },
      ],
    })
    const finished = await page()
    expect(finished).toHaveLength(3)
    expect(finished.map((row) => (row.kind === "game" ? row.matchGameNumber : undefined))).toEqual([
      3, 2, 1,
    ])
    for (const row of finished) {
      expect(row.kind === "game" && row.match).toEqual({
        publicId: SCRYVE_MATCH_ID,
        bestOf: 3,
        status: "finished",
        finishedAt,
        outcome: "win",
        seats: [
          { seat: 1, gamesWon: 2, gamesDrawn: 0, outcome: "win", mine: true },
          { seat: 2, gamesWon: 1, gamesDrawn: 0, outcome: "loss", mine: false },
        ],
      })
    }
  })
})

describe("history.entries winners", () => {
  it("names who won each game, so a row can say Won by", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-owner", "Alice")
    await actor.mutation(api.games.publishFinishedLocalGame, scryveMatchGame(1, "them"))
    const [row] = (
      await actor.query(api.history.entries, { paginationOpts: { cursor: null, numItems: 10 } })
    ).page
    if (row.kind !== "game") throw new Error("expected a game")
    const grace = row.players.find((player) => player.displayName === "Grace")
    expect(row.winnerPlayerIds).toEqual([grace?.playerId])
  })

  it("projects compact player rows while keeping legacy entries intact", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-compact", "Alice")
    await actor.mutation(api.games.publishFinishedLocalGame, scryveMatchGame(1, "me"))

    const [legacy] = (
      await actor.query(api.history.entries, { paginationOpts: { cursor: null, numItems: 10 } })
    ).page
    const [compact] = (
      await actor.query(api.history.entries, {
        paginationOpts: { cursor: null, numItems: 10 },
        compact: true,
      })
    ).page

    if (legacy.kind !== "game" || compact.kind !== "game") throw new Error("expected games")
    expect(legacy.players[0]).toHaveProperty("seat")
    expect(compact.players[0]).not.toHaveProperty("seat")
    expect(compact.players[0]).not.toHaveProperty("finalLife")
    expect(compact.players[0]).toMatchObject({
      playerId: legacy.players[0].playerId,
      displayName: legacy.players[0].displayName,
      color: legacy.players[0].color,
    })
    expect(compact.outcome).toBe(legacy.outcome)
    expect(compact.winnerPlayerIds).toEqual(legacy.winnerPlayerIds)
  })
})

describe("history.manualMatch", () => {
  it("lets a player without a username save, open, and delete a result", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-no-username", "Jane")
    const { userId } = actor
    const user = await t.run((ctx) => ctx.db.get(userId))
    expect(user?.username).toBeUndefined()
    const { matchId } = await recordMatch(actor)

    await expect(
      actor.query(api.history.manualMatch, { publicId: PUBLIC_ID }),
    ).resolves.toMatchObject({ matchId })
    await actor.mutation(api.matches.deleteManualMatch, { matchId })

    await expect(actor.query(api.history.manualMatch, { publicId: PUBLIC_ID })).resolves.toBeNull()
    const page = await actor.query(api.history.entries, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(page.page).toEqual([])
  })

  it("returns the owner's match and hides it from everyone else", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-owner", "Alice")
    const stranger = await signedIn(t, "history-stranger", "Mallory")
    const { matchId } = await recordMatch(actor)

    await expect(
      actor.query(api.history.manualMatch, { publicId: PUBLIC_ID }),
    ).resolves.toMatchObject({
      matchId,
      bestOf: 3,
      seats: [expect.objectContaining({ mine: true }), expect.anything()],
    })
    await expect(
      stranger.query(api.history.manualMatch, { publicId: PUBLIC_ID }),
    ).resolves.toBeNull()
    await expect(t.query(api.history.manualMatch, { publicId: PUBLIC_ID })).rejects.toThrow()
  })
})
