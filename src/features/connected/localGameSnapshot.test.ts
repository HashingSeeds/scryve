import {
  buildFinishedLocalGameSnapshot,
  buildLocalGameSnapshot,
} from "@/features/connected/localGameSnapshot"
import {
  asPlayerId,
  commanderDamageKey,
  createLocalGame,
  PARTNER_COMMANDER,
} from "@/features/game/domain"
import type { LocalGame } from "@/features/game/types"

import { api } from "../../../convex/_generated/api"
import { makeConvexTest, signedIn } from "../../../test/convexTest"

const identifiers = {
  operationId: "publish_operation_0000001",
  publicId: "published-game-id-00001",
  inviteToken: "t".repeat(43),
  manualCodeCandidates: ["ABC234", "DEF567"],
}

function commanderGame(): LocalGame {
  return createLocalGame({
    players: [
      { name: "Ada", color: "#FF0000" },
      { name: "Grace", color: "#00FF00" },
      { name: "Alan", color: "#0000FF" },
    ],
    startingLife: 40,
    system: "mtg",
    format: "commander",
  })
}

describe("buildLocalGameSnapshot", () => {
  it("leaves the first-player offer on the device", () => {
    const game: LocalGame = { ...commanderGame(), firstChooserSeat: 1, firstPlayerOffered: true }
    const snapshot = buildLocalGameSnapshot({
      game,
      hostPlayerId: game.players[0].id,
      ...identifiers,
    })
    expect(JSON.stringify(snapshot)).not.toMatch(/firstChooserSeat|firstPlayerOffered/)
  })

  it("carries an undecided match's score by server seat", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
      match: { bestOf: 3 },
    })
    const second: LocalGame = {
      ...game,
      match: { ...game.match!, gameNumber: 2, wins: [0, 1], draws: 0 },
    }
    const snapshot = (played: LocalGame) =>
      buildLocalGameSnapshot({ game: played, hostPlayerId: played.players[0].id, ...identifiers })

    expect(snapshot(second).match).toEqual({
      bestOf: 3,
      gameNumber: 2,
      gamesDrawn: 0,
      seats: [
        { seat: 1, gamesWon: 0 },
        { seat: 2, gamesWon: 1 },
      ],
    })
    expect(
      snapshot({ ...second, match: { ...second.match!, result: { outcomes: ["loss", "win"] } } })
        .match,
    ).toBeUndefined()
  })

  it("rebases zero-based local seats onto the server's one-based seats", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
    })
    const snapshot = buildLocalGameSnapshot({
      game,
      hostPlayerId: game.players[0].id,
      ...identifiers,
    })

    expect(game.players.map((player) => player.seat)).toEqual([0, 1])
    expect(snapshot.players.map((player) => player.seat)).toEqual([1, 2])
    expect(snapshot.players.map((player) => player.localId)).toEqual([
      game.players[0].id,
      game.players[1].id,
    ])
    expect(snapshot.hostLocalId).toBe(game.players[0].id)
  })

  it("carries per-seat life rather than the starting life", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
    })
    const played: LocalGame = {
      ...game,
      players: [{ ...game.players[0], life: 17 }, game.players[1]],
    }

    const snapshot = buildLocalGameSnapshot({
      game: played,
      hostPlayerId: played.players[0].id,
      ...identifiers,
    })

    expect(snapshot.players.map((player) => player.currentLife)).toEqual([17, 20])
  })

  it("maps commander damage keys onto one-based seat pairs", () => {
    const game = commanderGame()
    const [ada, grace, alan] = game.players
    const played: LocalGame = {
      ...game,
      commanderDamage: {
        [commanderDamageKey(ada.id, grace.id)]: 7,
        [commanderDamageKey(alan.id, ada.id)]: 21,
        [commanderDamageKey(alan.id, ada.id, PARTNER_COMMANDER)]: 4,
      },
    }

    const snapshot = buildLocalGameSnapshot({
      game: played,
      hostPlayerId: ada.id,
      ...identifiers,
    })

    expect(snapshot.commanderTotals).toEqual([
      { fromSeat: 1, toSeat: 2, total: 7 },
      { fromSeat: 3, toSeat: 1, total: 21 },
      { fromSeat: 3, toSeat: 1, commander: PARTNER_COMMANDER, total: 4 },
    ])
  })

  it("omits commander totals outside Commander games", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
      system: "mtg",
      format: "standard",
    })
    const played: LocalGame = {
      ...game,
      commanderDamage: { [commanderDamageKey(game.players[0].id, game.players[1].id)]: 5 },
    }

    expect(
      buildLocalGameSnapshot({ game: played, hostPlayerId: game.players[0].id, ...identifiers })
        .commanderTotals,
    ).toBeUndefined()
  })

  it("carries the table by local player id and leaves behind one the server would reject", () => {
    const game = commanderGame()
    const [ada, grace] = game.players.map(({ id }) => id)
    const table = {
      designations: { monarch: ada },
      players: { [grace]: { counters: { poison: 3, commanderTax: 4 } } },
    }
    const build = (candidate: LocalGame) =>
      buildLocalGameSnapshot({ game: candidate, hostPlayerId: ada, ...identifiers })

    expect(build({ ...game, table }).table).toEqual(table)
    expect(
      build({ ...game, table: { ...table, designations: { notADesignation: ada } } }).table,
    ).toBeUndefined()
  })

  it("falls back to a system-less ruleset when the game has no format", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
    })

    const snapshot = buildLocalGameSnapshot({
      game,
      hostPlayerId: game.players[0].id,
      ...identifiers,
    })

    expect(snapshot.ruleset).toBe("none")
    expect(snapshot.format).toBeUndefined()
  })

  it("refuses a host seat that is not in the game", () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 20,
    })

    expect(() =>
      buildLocalGameSnapshot({ game, hostPlayerId: asPlayerId("player_missing"), ...identifiers }),
    ).toThrow("The host seat must be one of this game's players")
  })
})

describe("buildFinishedLocalGameSnapshot", () => {
  it("marks the account's seat, deck and mulligans and references winners by local id", () => {
    const game = commanderGame()
    const snapshot = buildFinishedLocalGameSnapshot({
      schemaVersion: 1,
      id: game.id,
      status: "finished",
      system: "mtg",
      format: "commander",
      startingLife: 40,
      players: [{ ...game.players[0], life: 12 }, game.players[1], game.players[2]],
      firstPlayerId: game.players[2].id,
      eventCount: 9,
      createdAt: 100,
      finishedAt: 200,
      result: { kind: "win", winnerPlayerIds: [game.players[1].id] },
      account: {
        ownerId: "owner",
        mePlayerId: game.players[1].id,
        deckVersionId: "version-1",
        deckKey: "key",
        deckFingerprint: `v1:${"b".repeat(64)}`,
        deckName: "Burn",
        freeMulligans: "first",
        mulligans: 2,
      },
    })
    expect(snapshot).toMatchObject({
      publicId: game.id,
      freeMulligans: "first",
      retriesThrottled: true,
      system: "mtg",
      format: "commander",
      ruleset: "commander",
      startedAt: 100,
      finishedAt: 200,
      eventCount: 9,
      firstPlayerLocalId: game.players[2].id,
      result: { kind: "win", winnerLocalIds: [game.players[1].id] },
    })
    expect(snapshot.players.map(({ seat, currentLife }) => [seat, currentLife])).toEqual([
      [1, 12],
      [2, 40],
      [3, 40],
    ])
    expect(snapshot.players[0].me).toBeUndefined()
    expect(snapshot.players[1]).toMatchObject({
      me: true,
      deckVersionId: "version-1",
      deckKey: "key",
      deckFingerprint: `v1:${"b".repeat(64)}`,
      deckName: "Burn",
      mulligans: 2,
    })
    expect(snapshot.players[0].deckKey).toBeUndefined()
    expect(snapshot.players[0].mulligans).toBeUndefined()
    expect(snapshot.players[2].deckVersionId).toBeUndefined()
  })

  it("sends a nearby guest's own mulligans on the guest's seat", () => {
    const game = commanderGame()
    const guest = game.players[2].id
    const snapshot = buildFinishedLocalGameSnapshot({
      schemaVersion: 1,
      id: game.id,
      status: "finished",
      system: "mtg",
      format: "commander",
      startingLife: 40,
      players: game.players,
      eventCount: 1,
      createdAt: 100,
      finishedAt: 200,
      nearbyMulligans: { free: "first", counts: { [guest]: 2 } },
      seatPassHashes: { [guest]: "a".repeat(64) },
      account: { ownerId: "owner", mePlayerId: game.players[0].id },
    })
    expect(snapshot.freeMulligans).toBe("first")
    expect(snapshot.nearby).toBe(true)
    expect(snapshot.players.map(({ mulligans }) => mulligans)).toEqual([undefined, undefined, 2])
  })

  it("leaves out a system this app doesn't know, so the server still accepts the game", () => {
    const game = commanderGame()
    const snapshot = buildFinishedLocalGameSnapshot({
      schemaVersion: 1,
      id: game.id,
      status: "finished",
      system: "not-a-system",
      startingLife: 20,
      players: game.players,
      eventCount: 1,
      createdAt: 100,
      finishedAt: 200,
    })
    expect(snapshot.system).toBeUndefined()
    expect(snapshot.firstPlayerLocalId).toBeUndefined()
  })

  it("caps life at the server's limit, so one runaway seat can't sink the upload", () => {
    const game = commanderGame()
    const snapshot = buildFinishedLocalGameSnapshot({
      schemaVersion: 1,
      id: game.id,
      status: "finished",
      startingLife: 40,
      players: [
        { ...game.players[0], life: 1_999_998 },
        { ...game.players[1], life: -1_999_998 },
        game.players[2],
      ],
      eventCount: 2,
      createdAt: 100,
      finishedAt: 200,
    })
    expect(snapshot.players.map(({ currentLife }) => currentLife)).toEqual([
      1_000_000, -1_000_000, 40,
    ])
  })
})

it("uploads a local deck without a synced version", () => {
  const game = commanderGame()
  const snapshot = buildFinishedLocalGameSnapshot({
    ...game,
    status: "finished",
    eventCount: 1,
    finishedAt: 100,
    account: {
      ownerId: "owner",
      mePlayerId: game.players[0].id,
      deckKey: "local",
      deckName: "Local Burn",
      deckFingerprint: `v1:${"a".repeat(64)}`,
    },
  })
  expect(snapshot.players[0]).toMatchObject({
    deckKey: "local",
    deckName: "Local Burn",
    deckFingerprint: `v1:${"a".repeat(64)}`,
  })
  expect(snapshot.players[0].deckVersionId).toBeUndefined()
})

describe("publishing a started local game", () => {
  it("keeps the running turn, its clock and the turn groups", async () => {
    const local = createLocalGame({
      players: ["Ada", "Grace", "Alan", "Kim"].map((name, index) => ({
        name,
        color: ["#FF0000", "#00FF00", "#0000FF", "#FFFF00"][index],
      })),
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const [ada, grace, alan, kim] = local.players.map(({ id }) => id)
    const game: LocalGame = {
      ...local,
      turn: {
        playerId: alan,
        number: 3,
        startedAt: 50_000,
        operationId: "turn-operation-00000003",
        spent: { [ada]: 30_000, [alan]: 12_000 },
      },
      turnGroups: [
        [ada, grace],
        [alan, kim],
      ],
    }
    const t = makeConvexTest()
    const host = await signedIn(t, "host-subject", "Host")

    const created = await host.mutation(
      api.games.publishLocalGame,
      buildLocalGameSnapshot({ game, hostPlayerId: ada, ...identifiers }),
    )

    const idOf = new Map(created.players.map(({ localId, playerId }) => [localId, playerId]))
    const stored = await t.run(async (ctx) =>
      ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique(),
    )
    expect(stored?.turn).toEqual({
      playerId: idOf.get(alan),
      number: 3,
      startedAt: 50_000,
      operationId: "turn-operation-00000003",
      spent: { [idOf.get(ada)!]: 30_000, [idOf.get(alan)!]: 12_000 },
    })
    expect(stored?.turnGroups).toEqual([
      [idOf.get(ada), idOf.get(grace)],
      [idOf.get(alan), idOf.get(kim)],
    ])
  })

  it("carries a commander seat's partners setting into the published game", async () => {
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000", partners: true },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const t = makeConvexTest()
    const host = await signedIn(t, "host-subject", "Host")

    const created = await host.mutation(
      api.games.publishLocalGame,
      buildLocalGameSnapshot({ game, hostPlayerId: game.players[0].id, ...identifiers }),
    )
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.players.map(({ partners }) => !!partners)).toEqual([true, false])
  })

  it("marks a published commander seat as partners when partner damage was already dealt or its deck has partners", async () => {
    const base = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#00FF00" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
    })
    const [ada, grace] = base.players
    const game: LocalGame = {
      ...base,
      commanderDamage: { [commanderDamageKey(grace.id, ada.id, PARTNER_COMMANDER)]: 4 },
    }
    const t = makeConvexTest()
    const host = await signedIn(t, "host-subject-2", "Host")

    const created = await host.mutation(
      api.games.publishLocalGame,
      buildLocalGameSnapshot({
        game,
        hostPlayerId: ada.id,
        partnerPlayerIds: new Set([ada.id]),
        ...identifiers,
      }),
    )
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.players.map(({ partners }) => !!partners)).toEqual([true, true])

    const retried = await host.mutation(
      api.games.publishLocalGame,
      buildLocalGameSnapshot({
        game,
        hostPlayerId: ada.id,
        ...identifiers,
      }),
    )
    expect(retried.publicId).toBe(created.publicId)
    expect(retried.manualCode).toBe(created.manualCode)
  })
})
