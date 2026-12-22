import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { addDeckResult } from "./lib/deckResults"
import { expectWithinBudget } from "../test/perf/budget"

// why: Convex sends values as JSON, and these hold no int64 or bytes that its encoding would wrap.
const websocketBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

function magicCard(index: number, board: "commander" | "main" = "main") {
  const hex = index.toString(16).padStart(12, "0")
  const id = `00000000-0000-4000-8000-${hex}`
  return {
    oracleId: id,
    scryfallId: id,
    name: board === "commander" ? `Commander Card ${index}` : `Deck Card ${index}`,
    imageUrl: `https://cards.scryfall.io/normal/front/0/0/${id}.jpg`,
    smallImageUrl: `https://cards.scryfall.io/small/front/0/0/${id}.jpg`,
    quantity: 1,
    board,
    ...(board === "commander" ? { commanderColor: "U" as const } : {}),
  }
}

async function seedDeckShelf(deckCount: number) {
  const t = makeConvexTest()
  const owner = await signedIn(t, "perf-deck-owner", "PerfOwner")
  await t.run(async (ctx) => {
    await ctx.db.insert("userEntitlements", {
      userId: owner.userId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
      updatedAt: 1_700_000_000_000,
    })
    await ctx.db.insert("userEntitlements", {
      userId: owner.userId,
      feature: "deck_versions",
      enabled: true,
      source: "test",
      updatedAt: 1_700_000_000_000,
    })
  })

  const cardsV1 = [
    magicCard(1, "commander"),
    ...Array.from({ length: 24 }, (_, idx) => magicCard(idx + 2)),
  ]
  const cardsV2 = [
    magicCard(1, "commander"),
    ...Array.from({ length: 29 }, (_, idx) => magicCard(idx + 2)),
  ]

  const deckIds: Id<"decks">[] = []
  for (let i = 0; i < deckCount; i++) {
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: `Commander Deck ${String(i + 1).padStart(2, "0")}`,
      format: "commander",
      game: "mtg",
      note: `Detailed primer notes for deck ${i + 1}: mulligan for ramp, protect the commander, and keep interaction open for combo turns.`,
      cards: cardsV1,
    })
    const v2 = await owner.mutation(api.decks.createVersion, {
      deckId,
      name: "Tuned list",
    })
    await owner.mutation(api.decks.saveVersion, {
      deckId,
      versionId: v2,
      cards: cardsV2,
    })
    deckIds.push(deckId)
  }

  await t.run(async (ctx) => {
    for (let i = 0; i < Math.min(5, deckIds.length); i++) {
      const deck = (await ctx.db.get(deckIds[i]))!
      for (let g = 0; g < 2; g++) {
        await addDeckResult(ctx, {
          resultId: `perf-game-${i}-${g}`,
          userId: owner.userId,
          deckKey: deck.deckKey,
          kind: "game",
          source: "connected",
          outcome: g === 0 ? "win" : "loss",
          finishedAt: 1_700_000_000_000 + i * 10_000 + g * 1_000,
          podSize: 4,
          deltas: {
            games: {
              total: 1,
              wins: g === 0 ? 1 : 0,
              losses: g === 0 ? 0 : 1,
              draws: 0,
              unknown: 0,
            },
          },
        })
      }
    }
  })

  return { t, owner, deckIds }
}

async function seedHistoryFeed() {
  const t = makeConvexTest()
  const owner = await signedIn(t, "perf-history-owner", "Alice")
  const baseTime = 1_700_000_000_000
  const fp = `v1:${"a".repeat(64)}`

  await t.run(async (ctx) => {
    const matchIds = []
    for (let m = 0; m < 2; m++) {
      const matchId = await ctx.db.insert("matches", {
        source: "connected",
        publicId: `perf_match_${String(m).padStart(8, "0")}`,
        ownerUserId: owner.userId,
        bestOf: 3,
        status: "finished",
        system: "mtg",
        format: "modern",
        gameIds: [],
        seats: [
          {
            seat: 1,
            displayName: "Alice",
            userId: owner.userId,
            gamesWon: 2,
            gamesDrawn: 0,
            outcome: "win",
          },
          { seat: 2, displayName: "Bob", gamesWon: 1, gamesDrawn: 0, outcome: "loss" },
        ],
        createdAt: baseTime + m * 100_000,
        updatedAt: baseTime + m * 100_000,
        finishedAt: baseTime + m * 100_000 + 50_000,
      })
      matchIds.push(matchId)
    }

    for (let i = 0; i < 20; i++) {
      const matchIndex = i < 6 ? Math.floor(i / 3) : undefined
      const matchId = matchIndex !== undefined ? matchIds[matchIndex] : undefined
      const finishedAt = baseTime + i * 60_000
      const gameId = await ctx.db.insert("games", {
        publicId: `perf_history_game_${String(i).padStart(6, "0")}`,
        hostUserId: owner.userId,
        mode: "connected",
        status: "finished",
        playerCount: 4,
        startingLife: 40,
        ruleset: "commander",
        system: "mtg",
        format: "commander",
        ...(matchId ? { matchId, matchGameNumber: (i % 3) + 1, matchBestOf: 3 as const } : {}),
        createdAt: finishedAt - 30_000,
        updatedAt: finishedAt,
      })
      const players = []
      for (let seat = 1; seat <= 4; seat++) {
        const playerId = await ctx.db.insert("gamePlayers", {
          gameId,
          seat,
          ...(seat === 1 ? { userId: owner.userId } : {}),
          displayName: seat === 1 ? "Alice" : `Opponent ${seat}`,
          color: "#7C3AED",
          shape: "circle",
          currentLife: seat === 1 ? 24 : 0,
          joinedAt: finishedAt - 30_000,
        })
        players.push({
          playerId,
          localId: `seat-${seat}`,
          resultId: `game:perf_history_game_${String(i).padStart(6, "0")}:${playerId}`,
          deckKey: `deck-key-${seat}-${String(i).padStart(4, "0")}`,
          deckFingerprint: fp,
          deckLabel: {
            name: `Deck ${seat}`,
            identity: [
              {
                cardId: `00000000-0000-4000-8000-${String(seat).padStart(12, "0")}`,
                name: `Atraxa, Praetors' Voice ${seat}`,
              },
            ],
          },
          seat,
          displayName: seat === 1 ? "Alice" : `Opponent ${seat}`,
          ...(seat === 1 ? { userId: owner.userId, usernameAtFinish: "alice" } : {}),
          deckNameAtFinish: `Commander Deck ${seat}`,
          deckVersionNumber: 2,
          outcome: seat === 1 ? ("win" as const) : ("loss" as const),
          color: "#7C3AED",
          shape: "circle",
          finalLife: seat === 1 ? 24 : 0,
          mulligans: 1,
        })
      }
      const summaryId = await ctx.db.insert("gameSummaries", {
        clientGameId: `perf_history_game_${String(i).padStart(6, "0")}`,
        gameId,
        publicId: `perf_history_game_${String(i).padStart(6, "0")}`,
        terminalStatus: "finished",
        startingLife: 40,
        ruleset: "commander",
        system: "mtg",
        format: "commander",
        eventCount: 42,
        finishedAt,
        players,
        resultKind: "win",
        winnerPlayerIds: [players[0].playerId],
        ...(matchId ? { matchId } : {}),
      })
      await ctx.db.insert("gameHistoryEntries", {
        userId: owner.userId,
        source: "connected",
        gameId,
        summaryId,
        ...(matchId ? { matchId } : {}),
        finishedAt,
        outcome: "win",
      })
    }

    for (let m = 0; m < 5; m++) {
      const finishedAt = baseTime + (20 + m) * 60_000
      const matchId = await ctx.db.insert("matches", {
        source: "manual",
        publicId: `perf_manual_${String(m).padStart(8, "0")}`,
        ownerUserId: owner.userId,
        bestOf: 3,
        system: "mtg",
        format: "modern",
        eventName: "Friday Night Magic",
        roundNumber: m + 1,
        seats: [
          {
            seat: 1,
            displayName: "Alice",
            userId: owner.userId,
            deckName: "Boros Energy",
            gamesWon: 2,
            gamesDrawn: 0,
            outcome: "win",
          },
          {
            seat: 2,
            displayName: `Opponent ${m}`,
            deckName: "Dimir Murktide",
            gamesWon: 1,
            gamesDrawn: 0,
            outcome: "loss",
          },
        ],
        createdAt: finishedAt,
        updatedAt: finishedAt,
        finishedAt,
      })
      await ctx.db.insert("gameHistoryEntries", {
        userId: owner.userId,
        source: "manual",
        matchId,
        finishedAt,
        outcome: "win",
      })
    }
  })

  return { t, owner }
}

async function seedDeckTotals(totalKeys: number) {
  const t = makeConvexTest()
  const owner = await signedIn(t, "perf-totals-owner", "TotalsOwner")
  await t.run(async (ctx) => {
    for (let i = 0; i < totalKeys; i++) {
      await ctx.db.insert("deckKeyStats", {
        userId: owner.userId,
        deckKey: `deck-key-${String(i).padStart(4, "0")}`,
        fingerprint: "all",
        games: 10,
        wins: 6,
        losses: 4,
        draws: 0,
        unknown: 0,
        updatedAt: 1_700_000_000_000 + i,
      })
    }
  })
  return { t, owner }
}

describe("Convex query payload and read budgets", () => {
  beforeEach(() => {
    // why: convex-test derives _creationTime and pagination cursors from Date.now(), so freezing it keeps byte counts deterministic across runs.
    jest.spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("keeps decks.listMine compact and legacy within DB read and websocket budgets on 20 decks", async () => {
    const { owner } = await seedDeckShelf(20)
    const compact = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.decks.listMine, { compact: true })
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })
    const legacy = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.decks.listMine, {})
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })

    expect(compact.result.decks).toHaveLength(20)
    expect(legacy.result.decks).toHaveLength(20)
    expectWithinBudget(
      {
        "compact websocket bytes": websocketBytes(compact.result),
        "compact documents read": compact.metrics.documentsRead.used,
        "compact database queries": compact.metrics.databaseQueries.used,
        "compact bytes read": compact.metrics.bytesRead.used,
        "legacy websocket bytes": websocketBytes(legacy.result),
        "legacy documents read": legacy.metrics.documentsRead.used,
        "legacy database queries": legacy.metrics.databaseQueries.used,
        "legacy bytes read": legacy.metrics.bytesRead.used,
      },
      {
        "compact websocket bytes": 12946,
        "compact documents read": 72,
        "compact database queries": 51,
        "compact bytes read": 27025,
        "legacy websocket bytes": 23877,
        "legacy documents read": 72,
        "legacy database queries": 51,
        "legacy bytes read": 27025,
      },
    )
  })

  it("keeps history.entries compact within websocket and read budgets on 25 entries", async () => {
    const { owner } = await seedHistoryFeed()
    const compact = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.history.entries, {
        paginationOpts: { cursor: null, numItems: 25 },
        compact: true,
      })
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })
    const legacy = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.history.entries, {
        paginationOpts: { cursor: null, numItems: 25 },
      })
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })

    expect(compact.result.page).toHaveLength(25)
    expect(legacy.result.page).toHaveLength(25)
    expectWithinBudget(
      {
        "compact websocket bytes": websocketBytes(compact.result),
        "compact documents read": compact.metrics.documentsRead.used,
        "compact database queries": compact.metrics.databaseQueries.used,
        "legacy websocket bytes": websocketBytes(legacy.result),
        "legacy documents read": legacy.metrics.documentsRead.used,
        "legacy database queries": legacy.metrics.databaseQueries.used,
      },
      {
        "compact websocket bytes": 21233,
        "compact documents read": 59,
        "compact database queries": 37,
        "legacy websocket bytes": 57213,
        "legacy documents read": 59,
        "legacy database queries": 37,
      },
    )
  })

  it("scopes deckStats.totalsByKey reads and payload when deckKeys are provided", async () => {
    const { owner } = await seedDeckTotals(25)
    const scoped = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.deckStats.totalsByKey, {
        deckKeys: ["deck-key-0000", "deck-key-0001"],
      })
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })
    const unscoped = await owner.query(async (ctx) => {
      const result = await ctx.runQuery(api.deckStats.totalsByKey, {})
      const metrics = await ctx.meta.getTransactionMetrics()
      return { result, metrics }
    })

    expect(scoped.result).toHaveLength(2)
    expect(unscoped.result).toHaveLength(25)
    expectWithinBudget(
      {
        "scoped websocket bytes": websocketBytes(scoped.result),
        "scoped documents read": scoped.metrics.documentsRead.used,
        "scoped database queries": scoped.metrics.databaseQueries.used,
        "unscoped websocket bytes": websocketBytes(unscoped.result),
        "unscoped documents read": unscoped.metrics.documentsRead.used,
        "unscoped database queries": unscoped.metrics.databaseQueries.used,
      },
      {
        "scoped websocket bytes": 163,
        "scoped documents read": 3,
        "scoped database queries": 4,
        "unscoped websocket bytes": 2026,
        "unscoped documents read": 26,
        "unscoped database queries": 3,
      },
    )
  })
})
