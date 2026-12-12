import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { canSetMatchBestOf } from "./lib/matchResults"

const token = "t".repeat(43)
const nextToken = "n".repeat(43)

async function activeGame(
  t: ConvexTestHarness,
  options: {
    publicId?: string
    playerCount?: number
    startingLife?: number
    ruleset?: string
    matchBestOf?: 1 | 3 | 5
    joinGuest?: boolean
  } = {},
) {
  const host = await signedIn(t, "host-subject", "Host")
  const publicId = options.publicId ?? "public-setup-game-1234"
  if (options.joinGuest) {
    await host.mutation(api.games.createLobby, {
      publicId,
      playerCount: options.playerCount ?? 2,
      startingLife: options.startingLife ?? 40,
      ruleset: options.ruleset ?? "commander",
      ...(options.matchBestOf ? { matchBestOf: options.matchBestOf } : {}),
      inviteToken: token,
      manualCodeCandidates: ["ABC234", "DEF567"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-host-0001",
    })
    const guest = await signedIn(t, "guest-subject", "Guest")
    await guest.mutation(api.games.claimSeat, {
      manualCode: "ABC234",
      displayName: "Guest",
      color: "#2563EB",
      deviceId: "device-guest-0001",
    })
    await host.mutation(api.games.startGame, { publicId })
    return { host, guest, publicId }
  }
  await host.mutation(api.games.publishLocalGame, {
    operationId: `publish-${publicId}`,
    publicId,
    inviteToken: token,
    manualCodeCandidates: ["ABC234", "DEF567"],
    ruleset: options.ruleset ?? "commander",
    system: "mtg",
    format: options.ruleset ?? "commander",
    startingLife: options.startingLife ?? 40,
    hostLocalId: "local-1",
    deviceId: "device-host-0001",
    ...(options.matchBestOf
      ? {
          match: {
            bestOf: options.matchBestOf,
            gameNumber: 1,
            gamesDrawn: 0,
            seats: Array.from({ length: options.playerCount ?? 4 }, (_, index) => ({
              seat: index + 1,
              gamesWon: 0,
            })),
          },
        }
      : {}),
    players: Array.from({ length: options.playerCount ?? 4 }, (_, index) => ({
      localId: `local-${index + 1}`,
      seat: index + 1,
      displayName: `Player ${index + 1}`,
      color: ["#7C3AED", "#2563EB", "#16A34A", "#D97706"][index % 4],
      currentLife: options.startingLife ?? 40,
    })),
  })
  return { host, guest: undefined, publicId }
}

describe("canSetMatchBestOf", () => {
  it("allows any match length in game 1 and blocks invalid downgrades in later games", () => {
    expect(canSetMatchBestOf(undefined, undefined)).toBe(true)
    expect(canSetMatchBestOf(3, { gameNumber: 1, wins: [0, 0] })).toBe(true)
    expect(canSetMatchBestOf(undefined, { gameNumber: 1, wins: [0, 0] })).toBe(true)

    expect(canSetMatchBestOf(undefined, { gameNumber: 2, wins: [1, 0] })).toBe(false)
    expect(canSetMatchBestOf(1, { gameNumber: 2, wins: [1, 0] })).toBe(false)
    expect(canSetMatchBestOf(3, { gameNumber: 2, wins: [1, 0] })).toBe(true)
    expect(canSetMatchBestOf(5, { gameNumber: 2, wins: [1, 0] })).toBe(true)

    expect(canSetMatchBestOf(undefined, { gameNumber: 4, wins: [2, 1] })).toBe(false)
    expect(canSetMatchBestOf(1, { gameNumber: 4, wins: [2, 1] })).toBe(false)
    expect(canSetMatchBestOf(3, { gameNumber: 4, wins: [2, 1] })).toBe(false)
    expect(canSetMatchBestOf(5, { gameNumber: 4, wins: [2, 1] })).toBe(true)

    expect(canSetMatchBestOf(undefined, { bestOf: 3, gameNumber: 2, wins: [0, 0] })).toBe(false)
    expect(canSetMatchBestOf(1, { bestOf: 3, gameNumber: 2, wins: [0, 0] })).toBe(false)
    expect(canSetMatchBestOf(3, { bestOf: 3, gameNumber: 2, wins: [0, 0] })).toBe(true)
    expect(canSetMatchBestOf(5, { bestOf: 3, gameNumber: 6, wins: [1, 1] })).toBe(true)
  })
})

describe("updateGameSetup and rematch setup overrides", () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it("lets the host edit setup in-place before play, and rejects non-hosts", async () => {
    const t = makeConvexTest()
    const { host, guest, publicId } = await activeGame(t, { joinGuest: true })
    await host.mutation(api.games.setSeatPartners, {
      publicId,
      seat: 1,
      partners: true,
      deviceId: "device-host-0001",
    })

    await expect(
      guest!.mutation(api.games.updateGameSetup, {
        publicId,
        setup: { startingLife: 30 },
      }),
    ).rejects.toThrow("Host permission required")

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: {
        system: "mtg",
        format: "standard",
        ruleset: "standard",
        startingLife: 20,
        playerCount: 4,
        matchBestOf: 3,
      },
      invite: { token: nextToken, manualCodeCandidates: ["JKL890", "MNO123"] },
    })

    const projection = await host.query(api.games.lobbyProjection, { publicId })
    expect(projection.format).toBe("standard")
    expect(projection.players[0].partners).toBeUndefined()
    expect(projection.startingLife).toBe(20)
    expect(projection.playerCount).toBe(4)
    expect(projection.players).toHaveLength(4)
    expect(projection.players.every((p) => p.currentLife === 20)).toBe(true)
    expect(projection.match).toMatchObject({ bestOf: 3, gameNumber: 1 })
    expect(projection.invitation?.manualCode).toBe("ABC234")

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { playerCount: 2 },
    })
    const shrunk = await host.query(api.games.lobbyProjection, { publicId })
    expect(shrunk.playerCount).toBe(2)
    expect(shrunk.players).toHaveLength(2)

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { playerCount: 3 },
      invite: { token: "u".repeat(43), manualCodeCandidates: ["PQR456"] },
    })
    const third = await signedIn(t, "third-subject", "Third")
    await third.mutation(api.games.claimSeat, {
      manualCode: "ABC234",
      seat: 3,
      displayName: "Third",
      color: "#16A34A",
      deviceId: "device-third-0001",
    })
    await expect(
      host.mutation(api.games.updateGameSetup, {
        publicId,
        setup: { playerCount: 2 },
      }),
    ).rejects.toThrow("Player count cannot remove a joined player")
  })

  it("blocks pre-play setup edits after play starts, while allowing live match upgrades", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
    })
    const before = await host.query(api.games.lobbyProjection, { publicId })

    await host.mutation(api.games.changeLife, {
      publicId,
      playerId: before.players[0].playerId,
      delta: -3,
      operationId: "op-life-change-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
    })

    await expect(
      host.mutation(api.games.updateGameSetup, {
        publicId,
        setup: { startingLife: 40 },
      }),
    ).rejects.toThrow("Setup changes apply next game once play begins")

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { matchBestOf: 3 },
    })
    let projection = await host.query(api.games.lobbyProjection, { publicId })
    expect(projection.match).toMatchObject({ bestOf: 3, gameNumber: 1 })

    const finished = await host.mutation(api.games.finishGame, {
      publicId,
      result: { kind: "win", winnerPlayerIds: [before.players[0].playerId] },
      rematch: {
        publicId: "public-setup-game-g2-1234",
        inviteToken: nextToken,
        manualCodeCandidates: ["XYZ987"],
      },
    })
    const g2Id = finished.rematchPublicId!

    await expect(
      host.mutation(api.games.updateGameSetup, {
        publicId: g2Id,
        setup: { matchBestOf: null },
      }),
    ).rejects.toThrow("Cannot lower the match length")
    await expect(
      host.mutation(api.games.updateGameSetup, {
        publicId: g2Id,
        setup: { matchBestOf: 1 },
      }),
    ).rejects.toThrow("Cannot lower the match length")

    await host.mutation(api.games.updateGameSetup, {
      publicId: g2Id,
      setup: { matchBestOf: 5 },
    })
    projection = await host.query(api.games.lobbyProjection, { publicId: g2Id })
    expect(projection.match).toMatchObject({ bestOf: 5, gameNumber: 2 })
  })

  it("applies rematch setup overrides on both finishGame and abandonGame", async () => {
    const t = makeConvexTest()
    const { host, guest, publicId } = await activeGame(t, { joinGuest: true })
    await host.mutation(api.games.setSeatPartners, {
      publicId,
      seat: 1,
      partners: true,
      deviceId: "device-host-0001",
    })
    const before = await host.query(api.games.lobbyProjection, { publicId })

    await host.mutation(api.games.changeLife, {
      publicId,
      playerId: before.players[0].playerId,
      delta: -5,
      operationId: "op-life-change-0002",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
    })

    const abandoned = await host.mutation(api.games.abandonGame, {
      publicId,
      rematch: {
        publicId: "public-rematch-override-1",
        inviteToken: nextToken,
        manualCodeCandidates: ["QWE321"],
        setup: {
          system: "mtg",
          format: "standard",
          ruleset: "standard",
          startingLife: 20,
          playerCount: 3,
        },
      },
    })
    expect(abandoned.rematchPublicId).toBe("public-rematch-override-1")

    const oldProjection = await guest!.query(api.games.lobbyProjection, { publicId })
    expect(oldProjection.status).toBe("abandoned")
    expect(oldProjection.rematchPublicId).toBe("public-rematch-override-1")

    const nextProjection = await host.query(api.games.lobbyProjection, {
      publicId: "public-rematch-override-1",
    })
    expect(nextProjection.format).toBe("standard")
    expect(nextProjection.players[0].partners).toBeUndefined()
    expect(nextProjection.startingLife).toBe(20)
    expect(nextProjection.playerCount).toBe(3)
    expect(nextProjection.players).toHaveLength(3)
    expect(nextProjection.invitation?.manualCode).toBe("QWE321")
  })

  it("clears firstPlayerId and waiting turn if shrinking seats removes the first player", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, { playerCount: 4, startingLife: 40 })
    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { firstPlayerMode: "pick" },
    })
    const before = await host.query(api.games.lobbyProjection, { publicId })
    const seat4Id = before.players[3].playerId
    await host.mutation(api.games.chooseFirstPlayer, { publicId, playerId: seat4Id })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { playerCount: 2 },
    })
    const after = await host.query(api.games.lobbyProjection, { publicId })
    expect(after.playerCount).toBe(2)
    expect(after.firstPlayer?.playerId).toBeUndefined()
    expect(after.table?.turn).toBeUndefined()
  })

  it("settles the previous Bo3 match when finishGame starts a rematch with a setup override", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      matchBestOf: 3,
    })
    const before = await host.query(api.games.lobbyProjection, { publicId })
    await host.mutation(api.games.changeLife, {
      publicId,
      playerId: before.players[0].playerId,
      delta: -2,
      operationId: "op-life-change-0003",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
    })

    const finished = await host.mutation(api.games.finishGame, {
      publicId,
      result: { kind: "win", winnerPlayerIds: [before.players[0].playerId] },
      rematch: {
        publicId: "public-finish-override-1",
        inviteToken: nextToken,
        manualCodeCandidates: ["ZZZ111"],
        setup: {
          system: "mtg",
          format: "commander",
          ruleset: "commander",
          startingLife: 40,
          playerCount: 4,
        },
      },
    })
    expect(finished.rematchPublicId).toBe("public-finish-override-1")

    const oldMatchStatus = await t.run(async (ctx) => {
      const oldGame = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
        .unique()
      const oldMatch = oldGame?.matchId ? await ctx.db.get(oldGame.matchId) : null
      return oldMatch?.source === "connected" ? oldMatch.status : undefined
    })
    expect(oldMatchStatus).toBe("finished")

    const nextProjection = await host.query(api.games.lobbyProjection, {
      publicId: "public-finish-override-1",
    })
    expect(nextProjection.format).toBe("commander")
    expect(nextProjection.startingLife).toBe(40)
    expect(nextProjection.playerCount).toBe(4)
  })

  it("clears Archenemy first player, waiting turn, chooser, and rolls when Archenemy is turned off", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, { playerCount: 4, startingLife: 40 })
    const initial = await host.query(api.games.lobbyProjection, { publicId })
    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
        .unique()
      await ctx.db.patch(game!._id, {
        firstChooser: { playerId: initial.players[2].playerId, reason: "loss" },
        firstRolls: { [initial.players[0].playerId]: 12 },
      })
    })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: {
        variant: "archenemy",
        modeSetup: { archenemy: { seat: 1 } },
      },
    })
    const withArchenemy = await host.query(api.games.lobbyProjection, { publicId })
    const turnWithArchenemy = await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
        .unique()
      return game?.turn
    })
    expect(withArchenemy.firstPlayer?.playerId).toBe(withArchenemy.players[0].playerId)
    expect(turnWithArchenemy?.playerId).toBe(withArchenemy.players[0].playerId)

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { variant: null, modeSetup: null, firstPlayerMode: "pick" },
    })
    const cleared = await host.query(api.games.lobbyProjection, { publicId })
    const clearedFields = await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
        .unique()
      return {
        turn: game?.turn ?? null,
        firstChooser: game?.firstChooser ?? null,
        firstRolls: game?.firstRolls ?? null,
      }
    })
    expect(cleared.firstPlayer?.playerId).toBeUndefined()
    expect(clearedFields).toEqual({ turn: null, firstChooser: null, firstRolls: null })

    const seat2Id = cleared.players[1].playerId
    await host.mutation(api.games.chooseFirstPlayer, { publicId, playerId: seat2Id })
    const picked = await host.query(api.games.lobbyProjection, { publicId })
    expect(picked.firstPlayer?.playerId).toBe(seat2Id)
  })

  it("enforces match capacity and rejects match-only overrides on an active match rematch", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      matchBestOf: 3,
    })

    await expect(
      host.mutation(api.games.finishGame, {
        publicId,
        result: { kind: "draw" },
        rematch: {
          publicId: "public-mismatch-rematch-01",
          inviteToken: nextToken,
          manualCodeCandidates: ["MIS123"],
          setup: { matchBestOf: 5 },
        },
      }),
    ).rejects.toThrow("Update match length on the active game before rematching")

    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
        .unique()
      const match = game?.matchId ? await ctx.db.get(game.matchId) : null
      if (match?.source === "connected") {
        await ctx.db.patch(match._id, {
          gameIds: Array.from({ length: 20 }, () => game!._id),
        })
      }
    })
    const before = await host.query(api.games.lobbyProjection, { publicId })
    const finished = await host.mutation(api.games.finishGame, {
      publicId,
      result: { kind: "draw" },
      rematch: {
        publicId: "public-capped-rematch-01",
        inviteToken: nextToken,
        manualCodeCandidates: ["CAP123"],
        setup: {},
      },
    })
    expect(finished.rematchPublicId).toBeUndefined()
    expect(before.match?.bestOf).toBe(3)
  })

  it("applies setup atomically on endMatch and rolls back the match end when setup fails", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      joinGuest: true,
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      matchBestOf: 3,
    })
    const g1 = await host.query(api.games.lobbyProjection, { publicId })
    const finished = await host.mutation(api.games.finishGame, {
      publicId,
      result: { kind: "win", winnerPlayerIds: [g1.players[0].playerId] },
      rematch: {
        publicId: "public-endmatch-g2-0001",
        inviteToken: nextToken,
        manualCodeCandidates: ["END234"],
      },
    })
    const g2Id = finished.rematchPublicId!
    const outcomes = [
      { seat: 1, outcome: "win" as const },
      { seat: 2, outcome: "loss" as const },
    ]

    await expect(
      host.mutation(api.games.endMatch, {
        publicId: g2Id,
        seats: outcomes,
        setup: { variant: "treachery" },
      }),
    ).rejects.toThrow("Treachery")

    const afterFailed = await host.query(api.games.lobbyProjection, { publicId: g2Id })
    expect(afterFailed.match).toMatchObject({
      bestOf: 3,
      gameNumber: 2,
      status: "active",
      canEnd: true,
    })

    await host.mutation(api.games.endMatch, {
      publicId: g2Id,
      seats: outcomes,
      setup: {
        system: "mtg",
        format: "commander",
        ruleset: "commander",
        startingLife: 40,
        playerCount: 4,
      },
      invite: { token: "e".repeat(43), manualCodeCandidates: ["END456"] },
    })

    const afterApplied = await host.query(api.games.lobbyProjection, { publicId: g2Id })
    expect(afterApplied.format).toBe("commander")
    expect(afterApplied.startingLife).toBe(40)
    expect(afterApplied.playerCount).toBe(4)
    expect(afterApplied.players).toHaveLength(4)
    expect(afterApplied.match).toMatchObject({
      bestOf: 3,
      gameNumber: 1,
      status: "active",
      seats: [
        { seat: 1, gamesWon: 0 },
        { seat: 2, gamesWon: 0 },
        { seat: 3, gamesWon: 0 },
        { seat: 4, gamesWon: 0 },
      ],
    })
  })

  it("preserves guest deckLabel on pre-play edits until system or format changes", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      playerCount: 4,
      startingLife: 40,
      ruleset: "commander",
    })
    await host.mutation(api.games.labelGuestSeatDeck, {
      publicId,
      seat: 2,
      deckLabel: { name: "Atraxa" },
    })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { startingLife: 30, playerCount: 3 },
    })
    const kept = await host.query(api.games.lobbyProjection, { publicId })
    expect(kept.players[1].deckLabel).toEqual({ name: "Atraxa" })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { system: "mtg", format: "standard", ruleset: "standard", startingLife: 20 },
    })
    const cleared = await host.query(api.games.lobbyProjection, { publicId })
    expect(cleared.players[1].deckLabel).toBeUndefined()
  })

  it("projects host-only minSetupPlayers and allDeviceClaimed matching server rules", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "claim-host", "Host")
    const fullId = "public-full-device-lobby"
    await host.mutation(api.games.createLobby, {
      publicId: fullId,
      playerCount: 4,
      startingLife: 40,
      ruleset: "commander",
      inviteToken: token,
      manualCodeCandidates: ["FUL234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-host-0001",
    })
    for (const index of [2, 3, 4]) {
      const guest = await signedIn(t, `claim-guest-${index}`, `Guest ${index}`)
      await guest.mutation(api.games.claimSeat, {
        manualCode: "FUL234",
        displayName: `Guest ${index}`,
        color: ["#2563EB", "#16A34A", "#D97706"][index - 2],
        deviceId: `device-guest-000${index}`,
      })
    }
    await host.mutation(api.games.startGame, { publicId: fullId })

    const fullProjection = await host.query(api.games.lobbyProjection, { publicId: fullId })
    expect(fullProjection.invitation).not.toBeNull()
    expect(fullProjection.allDeviceClaimed).toBe(true)
    expect(fullProjection.minSetupPlayers).toBeUndefined()

    const soloHost = await signedIn(t, "solo-host", "Solo")
    const soloId = "public-host-seat-3-game"
    await soloHost.mutation(api.games.publishLocalGame, {
      operationId: `publish-${soloId}`,
      publicId: soloId,
      inviteToken: nextToken,
      manualCodeCandidates: ["SOL234"],
      ruleset: "commander",
      system: "mtg",
      format: "commander",
      startingLife: 40,
      hostLocalId: "local-3",
      deviceId: "device-host-0001",
      players: Array.from({ length: 4 }, (_, index) => ({
        localId: `local-${index + 1}`,
        seat: index + 1,
        displayName: `Player ${index + 1}`,
        color: ["#7C3AED", "#2563EB", "#16A34A", "#D97706"][index],
        currentLife: 40,
      })),
    })
    await soloHost.mutation(api.games.revokeInvite, { publicId: soloId })

    const soloProjection = await soloHost.query(api.games.lobbyProjection, { publicId: soloId })
    expect(soloProjection.invitation).toBeNull()
    expect(soloProjection.allDeviceClaimed).toBeUndefined()
    expect(soloProjection.minSetupPlayers).toBe(3)
    await expect(
      soloHost.mutation(api.games.updateGameSetup, { publicId: soloId, setup: { playerCount: 2 } }),
    ).rejects.toThrow("Player count cannot remove a joined player")
    await soloHost.mutation(api.games.updateGameSetup, {
      publicId: soloId,
      setup: { playerCount: 3 },
    })
    expect(
      (await soloHost.query(api.games.lobbyProjection, { publicId: soloId })).playerCount,
    ).toBe(3)
  })

  it("keeps the game unplayed and eventSequence monotonic after clearing a waiting Turn 1", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, { playerCount: 4, startingLife: 40 })
    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { firstPlayerMode: "pick" },
    })
    const initial = await host.query(api.games.lobbyProjection, { publicId, tableVersion: 3 })
    const seat4Id = initial.players[3].playerId
    await host.mutation(api.games.chooseFirstPlayer, { publicId, playerId: seat4Id })
    await host.mutation(api.games.tableAction, {
      publicId,
      operationId: "op-waiting-turn-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
      action: { kind: "turn.set", playerId: seat4Id, toPlayerId: seat4Id },
    })

    const withWaiting = await host.query(api.games.lobbyProjection, { publicId, tableVersion: 3 })
    expect(withWaiting.eventSequence).toBe(1)
    expect(withWaiting.table?.turn).toMatchObject({ number: 1, waiting: true, playerId: seat4Id })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { firstPlayerMode: null },
    })
    const afterClear = await host.query(api.games.lobbyProjection, { publicId, tableVersion: 3 })
    expect(afterClear.eventSequence).toBe(1)
    expect(afterClear.preplayEventCount).toBe(1)
    expect(afterClear.table?.turn).toBeUndefined()

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { startingLife: 30, firstPlayerMode: "pick" },
    })
    await host.mutation(api.games.chooseFirstPlayer, { publicId, playerId: seat4Id })
    await host.mutation(api.games.tableAction, {
      publicId,
      operationId: "op-waiting-turn-0002",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
      action: { kind: "turn.set", playerId: seat4Id, toPlayerId: seat4Id },
    })

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { playerCount: 2 },
    })
    const afterShrink = await host.query(api.games.lobbyProjection, { publicId, tableVersion: 3 })
    expect(afterShrink.playerCount).toBe(2)
    expect(afterShrink.eventSequence).toBe(2)
    expect(afterShrink.preplayEventCount).toBe(2)
    expect(afterShrink.table?.turn).toBeUndefined()

    await host.mutation(api.games.updateGameSetup, {
      publicId,
      setup: { startingLife: 25 },
    })
    const afterThirdEdit = await host.query(api.games.lobbyProjection, { publicId })
    expect(afterThirdEdit.startingLife).toBe(25)

    await host.mutation(api.games.changeLife, {
      publicId,
      playerId: afterThirdEdit.players[0].playerId,
      delta: -1,
      operationId: "op-first-real-play-01",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
    })
    await expect(
      host.mutation(api.games.updateGameSetup, { publicId, setup: { startingLife: 40 } }),
    ).rejects.toThrow("Setup changes apply next game once play begins")
  })

  it("allows ending the match from Game 2 while Turn 1 is waiting", async () => {
    const t = makeConvexTest()
    const { host, publicId } = await activeGame(t, {
      joinGuest: true,
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      matchBestOf: 3,
    })
    const g1 = await host.query(api.games.lobbyProjection, { publicId })
    const finished = await host.mutation(api.games.finishGame, {
      publicId,
      result: { kind: "win", winnerPlayerIds: [g1.players[0].playerId] },
      rematch: {
        publicId: "public-endmatch-wait-g2",
        inviteToken: nextToken,
        manualCodeCandidates: ["WAI234"],
      },
    })
    const g2Id = finished.rematchPublicId!
    const g2 = await host.query(api.games.lobbyProjection, { publicId: g2Id, tableVersion: 3 })
    const seat1Id = g2.players[0].playerId
    await host.mutation(api.games.tableAction, {
      publicId: g2Id,
      operationId: "op-g2-waiting-turn-1",
      deviceId: "device-host-0001",
      clientCreatedAt: Date.now(),
      action: { kind: "turn.set", playerId: seat1Id, toPlayerId: seat1Id },
    })

    const withWaiting = await host.query(api.games.lobbyProjection, {
      publicId: g2Id,
      tableVersion: 3,
    })
    expect(withWaiting.eventSequence).toBe(1)
    expect(withWaiting.table?.turn).toMatchObject({ number: 1, waiting: true })
    expect(withWaiting.match).toMatchObject({ canEnd: true })

    await host.mutation(api.games.endMatch, {
      publicId: g2Id,
      seats: [
        { seat: 1, outcome: "win" },
        { seat: 2, outcome: "loss" },
      ],
      setup: { startingLife: 25 },
    })
    const afterEnd = await host.query(api.games.lobbyProjection, { publicId: g2Id })
    expect(afterEnd.startingLife).toBe(25)
    expect(afterEnd.match).toMatchObject({ bestOf: 3, gameNumber: 1, status: "active" })
  })
})
