import type { FunctionArgs } from "convex/server"

import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { addDeckResult } from "./lib/deckResults"

const T = 1_700_000_000_000
const list = (n: number) => `v1:${String(n).repeat(64)}`

function game(
  publicId: string,
  options: { win: boolean; fingerprint?: string; players?: number; finishedAt: number },
): FunctionArgs<typeof api.games.publishFinishedLocalGame> {
  const seats = Array.from({ length: options.players ?? 2 }, (_, index) => ({
    localId: `seat-${index}`,
    seat: index + 1,
    displayName: index === 0 ? "Me" : `Rival ${index}`,
    color: "#123456",
    currentLife: index === 0 ? 20 : 0,
  }))
  seats[0] = {
    ...seats[0],
    me: true,
    deckKey: "burn",
    deckName: "Burn",
    ...(options.fingerprint ? { deckFingerprint: options.fingerprint } : {}),
  } as (typeof seats)[number]
  return {
    publicId,
    system: "mtg",
    format: "modern",
    ruleset: "modern",
    startingLife: 20,
    startedAt: options.finishedAt - 60_000,
    finishedAt: options.finishedAt,
    eventCount: 1,
    players: seats,
    result: { kind: "win", winnerLocalIds: [options.win ? "seat-0" : "seat-1"] },
  }
}

it("breaks a deck's results down by source, list and pod size for its owner only", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await actor.mutation(
    api.games.publishFinishedLocalGame,
    game("local-game-000000001", { win: true, fingerprint: list(1), finishedAt: T + 1_000 }),
  )
  await actor.mutation(
    api.games.publishFinishedLocalGame,
    game("local-game-000000002", {
      win: false,
      fingerprint: list(1),
      players: 4,
      finishedAt: T + 2_000,
    }),
  )
  await actor.mutation(
    api.games.publishFinishedLocalGame,
    game("local-game-000000003", { win: true, players: 4, finishedAt: T + 3_000 }),
  )

  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(summary.all).toMatchObject({ games: 3, wins: 2, losses: 1 })
  expect(summary.lists).toEqual([expect.objectContaining({ fingerprint: list(1), games: 2 })])
  expect(summary.scannedAll).toBe(true)
  expect(summary.slices).toEqual(
    expect.arrayContaining([
      {
        source: "scryve",
        fingerprint: list(1),
        podSize: 2,
        wentFirst: null,
        keptHand: null,
        mulligans: null,
        games: 1,
        wins: 1,
        losses: 0,
        draws: 0,
        firstAt: T + 1_000,
        lastAt: T + 1_000,
      },
      {
        source: "scryve",
        fingerprint: list(1),
        podSize: 4,
        wentFirst: null,
        keptHand: null,
        mulligans: null,
        games: 1,
        wins: 0,
        losses: 1,
        draws: 0,
        firstAt: T + 2_000,
        lastAt: T + 2_000,
      },
      {
        source: "scryve",
        fingerprint: null,
        podSize: 4,
        wentFirst: null,
        keptHand: null,
        mulligans: null,
        games: 1,
        wins: 1,
        losses: 0,
        draws: 0,
        firstAt: T + 3_000,
        lastAt: T + 3_000,
      },
    ]),
  )

  const other = await signedIn(t, "other")
  expect(await other.query(api.deckStats.summary, { deckKey: "burn" })).toMatchObject({
    all: null,
    lists: [],
    slices: [],
  })
  await expect(t.query(api.deckStats.summary, { deckKey: "burn" })).rejects.toThrow()
})

it("pages a deck's games newest first with filters and the ids History opens", async () => {
  const actor = await signedIn(makeConvexTest(), "owner")
  for (const [index, fingerprint] of [list(1), undefined, list(1)].entries())
    await actor.mutation(
      api.games.publishFinishedLocalGame,
      game(`local-game-00000000${index}`, {
        win: index !== 1,
        fingerprint,
        players: 3,
        finishedAt: T + 1_000 * (index + 1),
      }),
    )

  const first = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    paginationOpts: { numItems: 2, cursor: null },
  })
  expect(first.page.map((row) => row.finishedAt)).toEqual([T + 3_000, T + 2_000])
  expect(first.page[0]).toMatchObject({
    outcome: "win",
    podSize: 3,
    gamePublicId: "local-game-000000002",
    matchPublicId: null,
    opponents: [{ name: "Rival 1" }, { name: "Rival 2" }],
  })
  expect(first.isDone).toBe(false)

  const untracked = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    fingerprint: null,
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(untracked.page.map((row) => row.outcome)).toEqual(["loss"])
  const tracked = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    fingerprint: list(1),
    source: "scryve",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(tracked.page).toHaveLength(2)
})

it("caps breakdowns at 200 recent results while keeping exact lifetime and list totals", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await t.run(async (ctx) => {
    const userId = (await ctx.db.query("users").first())!._id
    for (let index = 0; index < 200; index++)
      await addDeckResult(ctx, {
        userId,
        resultId: `game:${index}:1`,
        deckKey: "burn",
        fingerprint: list(1),
        kind: "game",
        source: "local",
        outcome: "win",
        podSize: 4,
        finishedAt: T + index,
        deltas: { games: { total: 1, wins: 1, losses: 0, draws: 0, unknown: 0 } },
      })
  })
  expect((await actor.query(api.deckStats.summary, { deckKey: "burn" })).scannedAll).toBe(true)
  await t.run(async (ctx) => {
    await addDeckResult(ctx, {
      userId: (await ctx.db.query("users").first())!._id,
      resultId: "game:old:1",
      deckKey: "burn",
      fingerprint: list(1),
      kind: "game",
      source: "local",
      outcome: "loss",
      podSize: 2,
      finishedAt: T - 1,
      deltas: { games: { total: 1, wins: 0, losses: 1, draws: 0, unknown: 0 } },
    })
  })
  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(summary.scannedAll).toBe(false)
  expect(summary.slices).toEqual([
    expect.objectContaining({ games: 200, wins: 200, losses: 0, podSize: 4 }),
  ])
  expect(summary.all).toMatchObject({ games: 201, wins: 200, losses: 1 })
  expect(summary.lists).toEqual([
    expect.objectContaining({ fingerprint: list(1), games: 201, wins: 200, losses: 1 }),
  ])
})

it("masks a blocked opponent's name the way History does", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await actor.mutation(
    api.games.publishFinishedLocalGame,
    game("local-game-000000009", { win: true, finishedAt: T }),
  )
  const opponents = async () =>
    (
      await actor.query(api.deckStats.games, {
        deckKey: "burn",
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page[0].opponents.map((opponent) => opponent.name)
  await t.run(async (ctx) => {
    const rival = await ctx.db.insert("users", {
      clerkUserId: "rival",
      displayName: "rival",
      createdAt: T,
      updatedAt: T,
    })
    const summary = (await ctx.db.query("gameSummaries").first())!
    await ctx.db.patch(summary._id, {
      players: summary.players.map((player, index) =>
        index === 1 ? { ...player, userId: rival, usernameAtFinish: "rivalname" } : player,
      ),
    })
  })
  expect(await opponents()).toContain("rivalname")
  await t.run(async (ctx) => {
    const owner = (await ctx.db.query("users").collect()).find(
      (user) => user.displayName === "owner",
    )!
    const rival = (await ctx.db.query("users").collect()).find(
      (user) => user.clerkUserId === "rival",
    )!
    await ctx.db.insert("userBlocks", {
      blockerUserId: owner._id,
      blockedUserId: rival._id,
      createdAt: T,
    })
  })
  expect(await opponents()).not.toContain("rivalname")
})

const atraxa = [{ cardId: "atraxa", name: "Atraxa, Praetors' Voice" }]
const krenko = [{ cardId: "krenko", name: "Krenko, Mob Boss" }]

it("lists each opponent's commanders unless that player is blocked", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  const args = game("local-game-000000010", { win: true, finishedAt: T })
  args.players[1] = { ...args.players[1], deckLabel: { identity: atraxa } }
  await actor.mutation(api.games.publishFinishedLocalGame, args)
  const identities = async () =>
    (
      await actor.query(api.deckStats.games, {
        deckKey: "burn",
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page[0].opponents.map((opponent) => opponent.identity)
  expect(await identities()).toEqual([atraxa])

  await t.run(async (ctx) => {
    const owner = (await ctx.db.query("users").first())!
    const rival = await ctx.db.insert("users", {
      clerkUserId: "rival",
      displayName: "rival",
      createdAt: T,
      updatedAt: T,
    })
    const summary = (await ctx.db.query("gameSummaries").first())!
    await ctx.db.patch(summary._id, {
      players: summary.players.map((player, index) =>
        index === 1 ? { ...player, userId: rival } : player,
      ),
    })
    await ctx.db.insert("userBlocks", {
      blockerUserId: owner._id,
      blockedUserId: rival,
      createdAt: T,
    })
  })
  expect(await identities()).toEqual([undefined])
})

it("hides an opponent's commanders behind a deck name that fails the name filter", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  const deckId = await actor.mutation(api.decks.create, { name: "Burn", format: "commander" })
  const deckVersionId = await actor.mutation(api.decks.saveVersion, { deckId, cards: [] })
  await actor.mutation(api.matches.recordManualMatch, {
    publicId: "manual-identity-000001",
    bestOf: 1,
    finishedAt: T,
    me: { seat: 1, deckVersionId, outcome: "win" },
    opponents: [
      { seat: 2, displayName: "Ana", deckLabel: { identity: krenko }, outcome: "loss" },
      {
        seat: 3,
        displayName: "Cy",
        deckName: "Shitty Dragons",
        deckLabel: { identity: atraxa },
        outcome: "loss",
      },
    ],
  })
  const { deckKey } = (await actor.query(api.decks.listMine, {})).decks[0]
  const page = await actor.query(api.deckStats.games, {
    deckKey,
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(page.page[0].opponents).toEqual([
    { name: "Ana", deckName: undefined, identity: krenko },
    { name: "Cy", deckName: "Shitty Dragons", identity: undefined },
  ])
})

it("shows a commander name that fails the name filter as Commander", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  const args = game("local-game-000000011", { win: true, finishedAt: T })
  args.players[1] = { ...args.players[1], deckLabel: { identity: atraxa } }
  await actor.mutation(api.games.publishFinishedLocalGame, args)
  await t.run(async (ctx) => {
    const summary = (await ctx.db.query("gameSummaries").first())!
    await ctx.db.patch(summary._id, {
      players: summary.players.map((player, index) =>
        index === 1
          ? {
              ...player,
              deckLabel: { identity: [...krenko, { cardId: "slur", name: "Hitler" }] },
            }
          : player,
      ),
    })
  })

  const page = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    paginationOpts: { numItems: 10, cursor: null },
  })

  expect(page.page[0].opponents.map((opponent) => opponent.identity)).toEqual([
    [{ cardId: "hidden", name: "Commander" }, ...krenko],
  ])
})

it("counts a connected match through its games only", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  const userId = (await t.run(async (ctx) => ctx.db.query("users").first()))!._id
  await t.run(async (ctx) => {
    for (const [resultId, kind, outcome] of [
      ["game:a:1", "game", "win"],
      ["game:b:1", "game", "loss"],
      ["game:c:1", "game", "win"],
      ["match:m:1", "match", "win"],
    ] as const)
      await addDeckResult(ctx, {
        resultId,
        userId,
        deckKey: "burn",
        kind,
        source: "connected",
        outcome,
        finishedAt: T,
        deltas: {},
      })
  })
  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(summary.slices.reduce((total, slice) => total + slice.games, 0)).toBe(3)
  const games = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(games.page.map((row) => row.kind)).toEqual(["game", "game", "game"])
})

it("lists each of the caller's deck keys with its total record", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await actor.mutation(
    api.games.publishFinishedLocalGame,
    game("local-game-000000001", { win: true, fingerprint: list(1), finishedAt: T }),
  )
  expect(await actor.query(api.deckStats.totalsByKey, {})).toEqual([
    { deckKey: "burn", games: 1, wins: 1, losses: 0, draws: 0, unknown: 0 },
  ])
  expect(await actor.query(api.deckStats.totalsByKey, { deckKeys: ["burn", "missing"] })).toEqual([
    { deckKey: "burn", games: 1, wins: 1, losses: 0, draws: 0, unknown: 0 },
  ])
  expect(await actor.query(api.deckStats.totalsByKey, { deckKeys: ["missing"] })).toEqual([])
  expect(await actor.query(api.deckStats.totalsByKey, { deckKeys: [] })).toEqual([])
  const other = await signedIn(t, "other")
  expect(await other.query(api.deckStats.totalsByKey, {})).toEqual([])
})

it("includes manual match totals in each deck key's total", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await t.run(async (ctx) => {
    await addDeckResult(ctx, {
      userId: (await ctx.db.query("users").first())!._id,
      resultId: "match:manual:0",
      deckKey: "burn",
      kind: "match",
      source: "manual",
      outcome: "loss",
      finishedAt: T,
      deltas: { manualMatches: { total: 1, wins: 0, losses: 1, draws: 0, unknown: 0 } },
    })
  })
  expect(await actor.query(api.deckStats.totalsByKey, {})).toEqual([
    {
      deckKey: "burn",
      games: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      unknown: 0,
      manualMatches: { total: 1, wins: 0, losses: 1, draws: 0, unknown: 0 },
    },
  ])
})

it("separates true, false and untracked turn order slices and combines game filters", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  for (const [index, firstPlayerLocalId] of ["seat-0", "seat-1", undefined].entries()) {
    await actor.mutation(api.games.publishFinishedLocalGame, {
      ...game(`turn-order-game-00000${index}`, {
        win: index === 0,
        fingerprint: list(1),
        players: 3,
        finishedAt: T + index,
      }),
      firstPlayerLocalId,
    })
  }
  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(summary.slices).toHaveLength(3)
  expect(summary.slices.map(({ wentFirst, games }) => [wentFirst, games])).toEqual([
    [null, 1],
    [false, 1],
    [true, 1],
  ])
  for (const [index, wentFirst] of [true, false, null].entries()) {
    const page = await actor.query(api.deckStats.games, {
      deckKey: "burn",
      fingerprint: list(1),
      podSize: 3,
      source: "scryve",
      wentFirst,
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(page.page.map((row) => row.gamePublicId)).toEqual([`turn-order-game-00000${index}`])
  }
  const all = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(all.page).toHaveLength(3)
  const other = await signedIn(t, "other", "Other")
  expect(
    await other.query(api.deckStats.games, {
      deckKey: "burn",
      wentFirst: true,
      paginationOpts: { numItems: 10, cursor: null },
    }),
  ).toMatchObject({ page: [] })
})

it("splits slices by kept hand and mulligans, and filters games by kept hand", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  for (const [index, mulligans] of [0, 1, undefined].entries()) {
    const args = game(`mulligan-game-00000${index}`, { win: index === 0, finishedAt: T + index })
    await actor.mutation(api.games.publishFinishedLocalGame, {
      ...args,
      ...(mulligans === undefined ? {} : { freeMulligans: "none" as const }),
      players: args.players.map((player, seat) =>
        seat === 0 && mulligans !== undefined ? { ...player, mulligans } : player,
      ),
    })
  }
  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(
    summary.slices.map(({ keptHand, mulligans, games }) => [keptHand, mulligans, games]),
  ).toEqual([
    [null, null, 1],
    [6, 1, 1],
    [7, 0, 1],
  ])
  for (const [index, keptHand] of [7, 6, null].entries()) {
    const page = await actor.query(api.deckStats.games, {
      deckKey: "burn",
      keptHand,
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(page.page.map((row) => row.gamePublicId)).toEqual([`mulligan-game-00000${index}`])
  }
})

it("rolls up opponent matchups across 2-player and 3+ player pods without double-counting duplicates", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")

  const duelAtraxaWin = game("matchup-game-000001", { win: true, finishedAt: T + 1_000 })
  duelAtraxaWin.players[1] = { ...duelAtraxaWin.players[1], deckLabel: { identity: atraxa } }
  await actor.mutation(api.games.publishFinishedLocalGame, duelAtraxaWin)

  const podAtraxaLoss = game("matchup-game-000002", {
    win: false,
    players: 4,
    finishedAt: T + 2_000,
  })
  podAtraxaLoss.players[1] = { ...podAtraxaLoss.players[1], deckLabel: { identity: atraxa } }
  podAtraxaLoss.players[2] = { ...podAtraxaLoss.players[2], deckLabel: { identity: atraxa } }
  podAtraxaLoss.players[3] = { ...podAtraxaLoss.players[3], deckLabel: { identity: krenko } }
  await actor.mutation(api.games.publishFinishedLocalGame, podAtraxaLoss)

  const namedDuelWin = game("matchup-game-000003", { win: true, finishedAt: T + 3_000 })
  namedDuelWin.players[1] = { ...namedDuelWin.players[1], deckLabel: { name: "Boros Energy" } }
  await actor.mutation(api.games.publishFinishedLocalGame, namedDuelWin)

  const namedDuelLoss = game("matchup-game-000004", { win: false, finishedAt: T + 4_000 })
  namedDuelLoss.players[1] = {
    ...namedDuelLoss.players[1],
    deckLabel: { name: "  boros   energy " },
  }
  await actor.mutation(api.games.publishFinishedLocalGame, namedDuelLoss)

  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  expect(summary.matchups).toEqual([
    {
      key: "name:boros energy",
      names: ["boros energy"],
      duel: { games: 2, wins: 1, losses: 1, draws: 0 },
      multiplayer: { games: 0, wins: 0, losses: 0, draws: 0 },
      lastAt: T + 4_000,
    },
    {
      key: "id:atraxa",
      names: ["Atraxa, Praetors' Voice"],
      duel: { games: 1, wins: 1, losses: 0, draws: 0 },
      multiplayer: { games: 1, wins: 0, losses: 1, draws: 0 },
      lastAt: T + 2_000,
    },
    {
      key: "id:krenko",
      names: ["Krenko, Mob Boss"],
      duel: { games: 0, wins: 0, losses: 0, draws: 0 },
      multiplayer: { games: 1, wins: 0, losses: 1, draws: 0 },
      lastAt: T + 2_000,
    },
  ])

  const allAtraxa = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    paginationOpts: { numItems: 1, cursor: null },
  })
  expect(allAtraxa.page.map((row) => row.gamePublicId)).toEqual(["matchup-game-000002"])
  expect(allAtraxa.isDone).toBe(false)

  const allAtraxaPage2 = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    paginationOpts: { numItems: 1, cursor: allAtraxa.continueCursor },
  })
  expect(allAtraxaPage2.page.map((row) => row.gamePublicId)).toEqual(["matchup-game-000001"])
  expect(allAtraxaPage2.isDone).toBe(true)

  const duelOnly = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    podScope: "duel",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(duelOnly.page.map((row) => row.gamePublicId)).toEqual(["matchup-game-000001"])

  const multiplayerOnly = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    podScope: "multiplayer",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(multiplayerOnly.page.map((row) => row.gamePublicId)).toEqual(["matchup-game-000002"])
})

it("excludes blocked opponents and filtered deck names from matchup rollups and filters", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  const deckId = await actor.mutation(api.decks.create, { name: "Burn", format: "commander" })
  const deckVersionId = await actor.mutation(api.decks.saveVersion, { deckId, cards: [] })
  await actor.mutation(api.matches.recordManualMatch, {
    publicId: "manual-matchup-filter-1",
    bestOf: 1,
    finishedAt: T + 1_000,
    me: { seat: 1, deckVersionId, outcome: "win" },
    opponents: [
      { seat: 2, displayName: "Ana", deckLabel: { identity: krenko }, outcome: "loss" },
      {
        seat: 3,
        displayName: "Cy",
        deckName: "Shitty Dragons",
        deckLabel: { identity: atraxa },
        outcome: "loss",
      },
    ],
  })
  const { deckKey } = (await actor.query(api.decks.listMine, {})).decks[0]
  const summaryBeforeBlock = await actor.query(api.deckStats.summary, { deckKey })
  expect(summaryBeforeBlock.matchups.map((row) => row.key)).toEqual(["id:krenko"])

  await t.run(async (ctx) => {
    const owner = (await ctx.db.query("users").first())!
    const rival = await ctx.db.insert("users", {
      clerkUserId: "rival",
      displayName: "rival",
      createdAt: T,
      updatedAt: T,
    })
    const result = (await ctx.db.query("deckResults").first())!
    await ctx.db.patch(result._id, {
      opponents: (result.opponents ?? []).map((opponent) =>
        opponent.displayName === "Ana" ? { ...opponent, userId: rival } : opponent,
      ),
    })
    await ctx.db.insert("userBlocks", {
      blockerUserId: owner._id,
      blockedUserId: rival,
      createdAt: T,
    })
  })

  const summaryAfterBlock = await actor.query(api.deckStats.summary, { deckKey })
  expect(summaryAfterBlock.matchups).toEqual([])
  const blockedGames = await actor.query(api.deckStats.games, {
    deckKey,
    matchupKey: "id:krenko",
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(blockedGames.page).toEqual([])
})

it("preserves populated multiplayer matchups even when 50 newer duel matchups exist", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await t.run(async (ctx) => {
    const userId = (await ctx.db.query("users").first())!._id
    await addDeckResult(ctx, {
      userId,
      resultId: "game:pod:1",
      deckKey: "burn",
      kind: "game",
      source: "local",
      outcome: "win",
      podSize: 4,
      finishedAt: T,
      opponents: [
        { displayName: "A", deck: { identity: atraxa } },
        { displayName: "B", deck: { identity: krenko } },
        { displayName: "C", deck: { name: "Dimir Control" } },
      ],
      deltas: { games: { total: 1, wins: 1, losses: 0, draws: 0, unknown: 0 } },
    })
    for (let index = 0; index < 50; index++) {
      await addDeckResult(ctx, {
        userId,
        resultId: `game:duel:${index}:1`,
        deckKey: "burn",
        kind: "game",
        source: "local",
        outcome: "win",
        podSize: 2,
        finishedAt: T + 1_000 + index,
        opponents: [{ displayName: "Rival", deck: { name: `Duel Deck ${index}` } }],
        deltas: { games: { total: 1, wins: 1, losses: 0, draws: 0, unknown: 0 } },
      })
    }
  })

  const summary = await actor.query(api.deckStats.summary, { deckKey: "burn" })
  const multiplayerKeys = summary.matchups
    .filter((row) => row.multiplayer.games > 0)
    .map((row) => row.key)
  expect(multiplayerKeys).toEqual(
    expect.arrayContaining(["id:atraxa", "id:krenko", "name:dimir control"]),
  )
  expect(summary.matchups.filter((row) => row.duel.games > 0)).toHaveLength(50)
})

it("continues matchup pagination stably when a newer matching game is inserted between pages", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")

  for (const [id, finishedAt] of [
    ["matchup-cursor-00001", T + 1_000],
    ["matchup-cursor-00002", T + 2_000],
  ] as const) {
    const args = game(id, { win: true, finishedAt })
    args.players[1] = { ...args.players[1], deckLabel: { identity: atraxa } }
    await actor.mutation(api.games.publishFinishedLocalGame, args)
  }

  const page1 = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    paginationOpts: { numItems: 1, cursor: null },
  })
  expect(page1.page.map((row) => row.gamePublicId)).toEqual(["matchup-cursor-00002"])
  expect(page1.isDone).toBe(false)

  const newer = game("matchup-cursor-00003", { win: false, finishedAt: T + 3_000 })
  newer.players[1] = { ...newer.players[1], deckLabel: { identity: atraxa } }
  await actor.mutation(api.games.publishFinishedLocalGame, newer)

  const page2 = await actor.query(api.deckStats.games, {
    deckKey: "burn",
    matchupKey: "id:atraxa",
    paginationOpts: { numItems: 1, cursor: page1.continueCursor },
  })
  expect(page2.page.map((row) => row.gamePublicId)).toEqual(["matchup-cursor-00001"])
  expect(page2.isDone).toBe(true)
})

it("resolves all requested deckKeys even when the owner has more than 1,000 totals", async () => {
  const t = makeConvexTest()
  const actor = await signedIn(t, "owner")
  await t.run(async (ctx) => {
    const userId = (await ctx.db.query("users").first())!._id
    for (let index = 0; index < 1001; index++) {
      await ctx.db.insert("deckKeyStats", {
        userId,
        deckKey: `deck-${String(index).padStart(4, "0")}`,
        fingerprint: "all",
        games: 1,
        wins: index === 1000 ? 1 : 0,
        losses: index === 1000 ? 0 : 1,
        draws: 0,
        unknown: 0,
        updatedAt: T + index,
      })
    }
  })

  const requestedKeys = [
    ...Array.from({ length: 49 }, (_, index) => `deck-${String(index).padStart(4, "0")}`),
    "deck-1000",
    "missing-deck",
  ]
  const rows = await actor.query(api.deckStats.totalsByKey, { deckKeys: requestedKeys })

  expect(rows).toHaveLength(50)
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ deckKey: "deck-1000", games: 1, wins: 1, losses: 0 }),
    ]),
  )
  expect(await actor.query(api.deckStats.totalsByKey, { deckKeys: [] })).toEqual([])
})
