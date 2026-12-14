import { ConvexHttpClient } from "convex/browser"
import { ConvexError } from "convex/values"

import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { TABLE_VERSION, type TableAction } from "./lib/table"

const token = "t".repeat(43)

async function lobby(
  t: ConvexTestHarness,
  options: {
    deckRequired?: boolean
    playerCount?: number
    layout?: "tabletop"
    system?: { system: string; ruleset: string; startingLife: number }
    editsAnySeat?: boolean
    maxSeats?: number
  } = {},
) {
  const host = await signedIn(t, "host-subject", "Host")
  const created = await host.mutation(api.games.createLobby, {
    publicId: "public-game-id-123456",
    playerCount: options.playerCount ?? 2,
    startingLife: 40,
    ruleset: "commander",
    ...options.system,
    ...(options.deckRequired === undefined ? {} : { deckRequired: options.deckRequired }),
    ...(options.layout ? { layout: options.layout } : {}),
    ...(options.editsAnySeat ? { editsAnySeat: true } : {}),
    ...(options.maxSeats ? { maxSeats: options.maxSeats } : {}),
    inviteToken: token,
    manualCodeCandidates: ["ABC234", "DEF567"],
    hostDisplayName: "Host",
    hostColor: "#7C3AED",
    deviceId: "device-host-0001",
  })
  return { host, created }
}

describe("Convex connected-game authorization", () => {
  it("rejects unauthenticated creation and nonmember projection without disclosure", async () => {
    const t = makeConvexTest()
    await expect(
      t.mutation(api.games.createLobby, {
        publicId: "public-game-id-123456",
        playerCount: 2,
        startingLife: 20,
        ruleset: "standard",
        inviteToken: token,
        manualCodeCandidates: ["ABC234"],
        hostDisplayName: "Nope",
        hostColor: "#000000",
      }),
    ).rejects.toThrow("Authentication required")
    await lobby(t)
    const stranger = await signedIn(t, "stranger", "Stranger")
    await expect(
      stranger.query(api.games.lobbyProjection, { publicId: "public-game-id-123456" }),
    ).rejects.toThrow("Game unavailable")
    await expect(
      stranger.query(api.games.lobbyProjection, { publicId: "does-not-exist-123" }),
    ).rejects.toThrow("Game unavailable")
    await expect(
      stranger.query(api.games.lobbyProjection, { publicId: "x".repeat(65) }),
    ).rejects.toThrow("Invalid public game identifier")
  })

  it("claims one seat idempotently and prevents a full-lobby race", async () => {
    const t = makeConvexTest()
    const { created } = await lobby(t)
    const joiner = await signedIn(t, "joiner", "Joiner")
    await expect(
      joiner.mutation(api.games.resolveInvite, { manualCode: "ABC234" }),
    ).resolves.toEqual({ valid: true })
    await expect(
      joiner.mutation(api.games.claimSeat, {
        manualCode: "ABC234",
        displayName: "Joiner",
        color: "#2563EB",
      }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
    await expect(
      joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
    const late = await signedIn(t, "late", "Late")
    await expect(
      late.mutation(api.games.claimSeat, { token, displayName: "Late", color: "#112233" }),
    ).rejects.toThrow("Lobby is full")
  })

  it("says a lobby is full at lookup, except to a player already seated there", async () => {
    const t = makeConvexTest()
    await lobby(t)
    const joiner = await signedIn(t, "joiner", "Joiner")
    const device = "device_joiner_000000000000"
    await expect(joiner.mutation(api.games.claimableSeats, { token })).resolves.toMatchObject({
      seats: [],
    })
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
      deviceId: device,
    })
    const late = await signedIn(t, "late", "Late")
    await expect(late.mutation(api.games.claimableSeats, { token })).rejects.toMatchObject({
      data: { code: "game_full" },
    })
    await expect(
      joiner.mutation(api.games.claimableSeats, { token, deviceId: device }),
    ).resolves.toMatchObject({ seats: [] })
    // why: installed clients look up without a device, so any seat of theirs still lets them through.
    await expect(joiner.mutation(api.games.claimableSeats, { token })).resolves.toMatchObject({
      seats: [],
    })
    await expect(
      joiner.mutation(api.games.claimableSeats, { token, deviceId: "device_other_0000000000000" }),
    ).rejects.toMatchObject({ data: { code: "game_full" } })
  })

  it("keeps clients out of games in a system they cannot play", async () => {
    const t = makeConvexTest()
    const { created } = await lobby(t)
    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique()
      await ctx.db.patch(game!._id, { system: "lorcana" })
    })
    const joiner = await signedIn(t, "joiner", "Joiner")
    const updateRequired = { data: { code: "update_required" } }
    await expect(joiner.mutation(api.games.claimableSeats, { token })).rejects.toMatchObject(
      updateRequired,
    )
    await expect(
      joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" }),
    ).rejects.toMatchObject(updateRequired)
    const systems = ["mtg", "ygo", "pokemon", "lorcana"]
    await expect(
      joiner.mutation(api.games.claimableSeats, { token, systems }),
    ).resolves.toMatchObject({ seats: [] })
    await expect(
      joiner.mutation(api.games.claimSeat, {
        token,
        displayName: "Joiner",
        color: "#2563EB",
        systems,
      }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
  })

  it("keeps clients that draw at most six seats out of bigger games", async () => {
    const t = makeConvexTest()
    await expect(lobby(t, { playerCount: 8 })).rejects.toMatchObject({
      data: { code: "update_required" },
    })
    const { created } = await lobby(t, { playerCount: 8, maxSeats: 10 })
    const old = await signedIn(t, "old", "Old")
    const join = { token, displayName: "Old", color: "#2563EB" }
    const updateRequired = { data: { code: "update_required" } }
    await expect(old.mutation(api.games.claimableSeats, { token })).rejects.toMatchObject(
      updateRequired,
    )
    await expect(old.mutation(api.games.claimSeat, join)).rejects.toMatchObject(updateRequired)
    const current = await signedIn(t, "current", "Current")
    await expect(
      current.mutation(api.games.claimSeat, { ...join, displayName: "Current", maxSeats: 10 }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
    const page = { paginationOpts: { numItems: 10, cursor: null } }
    await expect(current.query(api.games.activeConnectedGames, page)).resolves.toMatchObject({
      page: [],
    })
    await expect(
      current.query(api.games.activeConnectedGames, { ...page, maxSeats: 10 }),
    ).resolves.toMatchObject({ page: [{ publicId: created.publicId, playerCount: 8 }] })
  })

  it("won't grow a lobby past six seats while an older client sits in it", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { playerCount: 4, maxSeats: 10 })
    const grow = { publicId: created.publicId, playerCount: 8 }
    await expect(host.mutation(api.games.updateLobbySettings, grow)).resolves.toMatchObject({
      playerCount: 8,
    })
    await host.mutation(api.games.updateLobbySettings, { ...grow, playerCount: 4 })
    const old = await signedIn(t, "old", "Old")
    await old.mutation(api.games.claimSeat, { token, displayName: "Old", color: "#2563EB" })
    await expect(host.mutation(api.games.updateLobbySettings, grow)).rejects.toMatchObject({
      data: { code: "seat_limit" },
    })
    await expect(
      host.mutation(api.games.updateLobbySettings, { ...grow, playerCount: 6 }),
    ).resolves.toMatchObject({ playerCount: 6 })
    // why: once that player updates Scryve and rejoins, their seat stops holding the table at six.
    await old.mutation(api.games.claimSeat, {
      token,
      displayName: "Old",
      color: "#2563EB",
      maxSeats: 10,
    })
    await expect(host.mutation(api.games.updateLobbySettings, grow)).resolves.toMatchObject({
      playerCount: 8,
    })
  })

  it("claims separate seats for separate devices on the same signed-in account", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)

    await expect(
      host.mutation(api.games.claimSeat, {
        manualCode: "ABC234",
        displayName: "Second device",
        color: "#2563EB",
        deviceId: "device-joiner-0002",
      }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
    await expect(
      host.mutation(api.games.claimSeat, {
        token,
        displayName: "Second device retry",
        color: "#2563EB",
        deviceId: "device-joiner-0002",
      }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })

    const projection = await host.query(api.games.lobbyProjection, {
      publicId: created.publicId,
      deviceId: "device-host-0001",
    })
    expect(projection.players).toHaveLength(2)
    expect(projection.players.map((player) => player.controlledByMe)).toEqual([true, false])
    await expect(
      host.mutation(api.games.startGame, { publicId: created.publicId }),
    ).resolves.toEqual({ publicId: created.publicId })
    await host.mutation(api.games.finishGame, { publicId: created.publicId })
    const history = await host.query(api.games.connectedHistory, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(history.page.map((game) => game.publicId)).toEqual([created.publicId])
  })

  it("enforces host-only start and requires all configured seats", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    await expect(
      host.mutation(api.games.startGame, { publicId: created.publicId }),
    ).rejects.toThrow("All configured seats")
    const joiner = await signedIn(t, "joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await expect(
      host.mutation(api.games.updateMySeat, {
        publicId: created.publicId,
        seat: 2,
        displayName: "Hijacked",
        color: "#000000",
      }),
    ).rejects.toThrow("Seat-owner permission")
    await expect(
      joiner.mutation(api.games.updateMySeat, {
        publicId: created.publicId,
        seat: 2,
        displayName: "Joiner updated",
        color: "#123456",
      }),
    ).resolves.toBeNull()
    await expect(
      joiner.mutation(api.games.startGame, { publicId: created.publicId }),
    ).rejects.toThrow("Host permission")
    await expect(
      host.mutation(api.games.startGame, { publicId: created.publicId }),
    ).resolves.toEqual({ publicId: created.publicId })
    const hostProjection = await host.query(api.games.lobbyProjection, {
      publicId: created.publicId,
    })
    const joinerProjection = await joiner.query(api.games.lobbyProjection, {
      publicId: created.publicId,
    })
    expect(hostProjection.players.map(({ controlledByMe: _, ...player }) => player)).toEqual(
      joinerProjection.players.map(({ controlledByMe: _, ...player }) => player),
    )
    expect(hostProjection.players.map((player) => player.controlledByMe)).toEqual([true, false])
    expect(joinerProjection.players.map((player) => player.controlledByMe)).toEqual([false, true])
    expect(hostProjection.status).toBe(joinerProjection.status)
    expect(hostProjection.players.map((player) => player.currentLife)).toEqual([40, 40])
  })

  it("lets only the host change lobby settings without removing occupied seats", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "settings-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
    })
    await expect(
      joiner.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 4,
      }),
    ).rejects.toThrow("Host permission")
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 1,
      }),
    ).rejects.toThrow("2–10 seats")
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 3,
      }),
    ).resolves.toEqual({ playerCount: 3, deckRequired: false })
    const third = await signedIn(t, "settings-third", "Third")
    await expect(
      third.mutation(api.games.claimSeat, {
        token,
        displayName: "Third",
        color: "#112233",
      }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 3 })
    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique()
      const player = await ctx.db
        .query("gamePlayers")
        .withIndex("by_game_seat", (q) => q.eq("gameId", game!._id).eq("seat", 2))
        .unique()
      await ctx.db.delete(player!._id)
    })
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 2,
      }),
    ).rejects.toThrow("cannot remove an occupied seat")
  })

  it("applies updated player and deck requirements to readiness and start", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { playerCount: 3 })
    const joiner = await signedIn(t, "requirements-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
    })

    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 2,
        deckRequired: true,
      }),
    ).resolves.toEqual({ playerCount: 2, deckRequired: true })
    await expect(
      host.query(api.games.lobbyProjection, { publicId: created.publicId }),
    ).resolves.toMatchObject({ playerCount: 2, deckRequired: true })
    await expect(
      host.mutation(api.games.startGame, { publicId: created.publicId }),
    ).rejects.toThrow("Every occupied seat must choose a deck")

    await host.mutation(api.games.updateLobbySettings, {
      publicId: created.publicId,
      deckRequired: false,
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        playerCount: 3,
      }),
    ).rejects.toThrow("Lobby settings can only change in a lobby")
  })

  it("keeps legacy lobbies deck-optional and blocks required lobbies without decks", async () => {
    const t = makeConvexTest()
    const { host: requiredHost, created: requiredLobby } = await lobby(t, {
      deckRequired: true,
    })
    const joiner = await signedIn(t, "required-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
    })

    await expect(
      requiredHost.query(api.games.lobbyProjection, { publicId: requiredLobby.publicId }),
    ).resolves.toMatchObject({ deckRequired: true })
    await expect(
      requiredHost.mutation(api.games.startGame, { publicId: requiredLobby.publicId }),
    ).rejects.toThrow("Every occupied seat must choose a deck")

    const legacy = await signedIn(t, "legacy-host", "Legacy host")
    const legacyLobby = await legacy.mutation(api.games.createLobby, {
      publicId: "legacy-public-game-id",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      inviteToken: "l".repeat(43),
      manualCodeCandidates: ["LEG234"],
      hostDisplayName: "Legacy host",
      hostColor: "#7C3AED",
    })
    const legacyJoiner = await signedIn(t, "legacy-joiner", "Legacy joiner")
    await legacyJoiner.mutation(api.games.claimSeat, {
      token: "l".repeat(43),
      displayName: "Legacy joiner",
      color: "#2563EB",
    })
    await expect(
      legacy.query(api.games.lobbyProjection, { publicId: legacyLobby.publicId }),
    ).resolves.toMatchObject({ deckRequired: false })
    await expect(
      legacy.mutation(api.games.startGame, { publicId: legacyLobby.publicId }),
    ).resolves.toEqual({ publicId: legacyLobby.publicId })
  })

  it("enforces invite revocation and manual-code collisions", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "joiner", "Joiner")
    await t.run(async (ctx) => {
      const invite = await ctx.db
        .query("invitations")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      await ctx.db.patch(invite!._id, { expiresAt: Date.now() - 1 })
    })
    await expect(
      joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" }),
    ).resolves.toBeNull()
    await t.run(async (ctx) => {
      const invite = await ctx.db
        .query("invitations")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      await ctx.db.patch(invite!._id, { expiresAt: Date.now() + 10_000 })
    })
    await host.mutation(api.games.revokeInvite, { publicId: created.publicId })
    await expect(
      joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" }),
    ).resolves.toBeNull()
    const secondHost = await signedIn(t, "second-host", "Second host")
    await expect(
      secondHost.mutation(api.games.createLobby, {
        publicId: "second-public-game-123",
        playerCount: 2,
        startingLife: 20,
        ruleset: "standard",
        inviteToken: "u".repeat(43),
        manualCodeCandidates: ["ABC234"],
        hostDisplayName: "Second host",
        hostColor: "#7C3AED",
      }),
    ).rejects.toThrow("Manual code collision")
  })

  it("rate-limits authenticated invite enumeration", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "scanner", "Scanner")
    for (let index = 0; index < 10; index += 1) {
      await expect(
        actor.mutation(api.games.resolveInvite, {
          manualCode: `ZZZ${String(index).padStart(3, "0")}`,
        }),
      ).resolves.toEqual({ valid: false })
    }
    await expect(actor.mutation(api.games.resolveInvite, { manualCode: "YYY999" })).rejects.toThrow(
      "Too many join attempts",
    )
  })

  it("caps wrong manual codes across accounts but keeps invite links working", async () => {
    jest.useFakeTimers()
    try {
      const t = makeConvexTest()
      await lobby(t)
      for (let account = 0; account < 12; account += 1) {
        const guesser = await signedIn(t, `guesser-${account}`)
        for (let guess = 0; guess < 10; guess += 1)
          await expect(
            guesser.mutation(api.games.claimableSeats, {
              manualCode: `Z${String(account * 10 + guess).padStart(5, "0")}`,
            }),
          ).resolves.toMatchObject({ invalid: true })
      }
      const joiner = await signedIn(t, "joiner", "Joiner")
      await expect(
        joiner.mutation(api.games.claimableSeats, { manualCode: "ABC234" }),
      ).rejects.toThrow("Too many join attempts")
      await expect(joiner.mutation(api.games.claimableSeats, { token })).resolves.toMatchObject({
        publicId: "public-game-id-123456",
      })
    } finally {
      jest.useRealTimers()
    }
  })

  it("rejects oversized rulesets and manual-code candidate payloads before database work", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "bounded-host", "Host")
    const base = {
      publicId: "bounded-public-game-id",
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      inviteToken: token,
      manualCodeCandidates: ["ABC234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
    }
    await expect(
      host.mutation(api.games.createLobby, { ...base, ruleset: "x".repeat(33) }),
    ).rejects.toThrow("Ruleset must be 1–32")
    await expect(
      host.mutation(api.games.createLobby, {
        ...base,
        publicId: "invalid.prefix.game",
      }),
    ).rejects.toThrow("Invalid public game identifier")
    await expect(
      host.mutation(api.games.createLobby, {
        ...base,
        manualCodeCandidates: Array.from({ length: 9 }, (_, index) => `ABC23${index}`),
      }),
    ).rejects.toThrow("Provide 1–8 manual code candidates")
    await expect(
      host.mutation(api.games.createLobby, {
        ...base,
        manualCodeCandidates: ["A".repeat(17)],
      }),
    ).rejects.toThrow("Manual code candidates must be 6–16")
    expect(await t.run((ctx) => ctx.db.query("games").collect())).toEqual([])
  })

  it("validates the connected game format for its system", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "format-host", "Host")
    const base = {
      publicId: "format-public-game-id",
      playerCount: 2,
      startingLife: 8000,
      ruleset: "advanced",
      system: "ygo",
      inviteToken: "f".repeat(43),
      manualCodeCandidates: ["FMT234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
    }

    await expect(host.mutation(api.games.createLobby, base)).resolves.toMatchObject({
      publicId: base.publicId,
    })
    await expect(
      host.mutation(api.games.createLobby, {
        ...base,
        publicId: "invalid-format-public-id",
        inviteToken: "g".repeat(43),
        manualCodeCandidates: ["BAD234"],
        format: "commander",
      }),
    ).rejects.toMatchObject({ data: { code: "unknown_format" } })

    const games = await t.run((ctx) => ctx.db.query("games").collect())
    expect(games).toHaveLength(1)
    expect(games[0]).toMatchObject({ system: "ygo", format: "advanced" })
  })

  it("preserves a legacy ruleset as the format when no format is supplied", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "legacy-format-host", "Host")

    await expect(
      host.mutation(api.games.createLobby, {
        publicId: "legacy-format-public-id",
        playerCount: 2,
        startingLife: 8000,
        ruleset: "legacy-custom-format",
        system: "ygo",
        inviteToken: "l".repeat(43),
        manualCodeCandidates: ["LEG234"],
        hostDisplayName: "Host",
        hostColor: "#7C3AED",
      }),
    ).resolves.toMatchObject({ publicId: "legacy-format-public-id" })

    const games = await t.run((ctx) => ctx.db.query("games").collect())
    expect(games).toHaveLength(1)
    expect(games[0]).toMatchObject({
      ruleset: "legacy-custom-format",
      format: "legacy-custom-format",
    })
  })

  it("keeps decks optional for no-system lobbies", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "no-system-host", "Host")

    const args = {
      publicId: "no-system-public-game-id",
      playerCount: 6,
      startingLife: 20,
      lifeStep: 5,
      ruleset: "none",
      system: "none",
      inviteToken: "n".repeat(43),
      manualCodeCandidates: ["NON234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
    }
    await expect(
      host.mutation(api.games.createLobby, { ...args, deckRequired: true }),
    ).rejects.toMatchObject({ data: { code: "deck_requirement_not_supported" } })
    const created = await host.mutation(api.games.createLobby, args)
    const projection = await host.query(api.games.lobbyProjection, {
      publicId: created.publicId,
    })

    expect(projection).toMatchObject({ system: "none", lifeStep: 5, deckRequired: false })
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        deckRequired: true,
      }),
    ).rejects.toMatchObject({ data: { code: "deck_requirement_not_supported" } })
    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique()
      await ctx.db.patch(game!._id, { deckRequired: true })
    })
    await expect(
      host.mutation(api.games.updateLobbySettings, {
        publicId: created.publicId,
        deckRequired: false,
      }),
    ).resolves.toEqual({ playerCount: 6, deckRequired: false })
    const games = await t.run((ctx) => ctx.db.query("games").collect())
    expect(games[0].format).toBeUndefined()
  })
})

async function activeGame(
  t: ConvexTestHarness,
  system?: NonNullable<Parameters<typeof lobby>[1]>["system"],
  editsAnySeat?: { host: boolean; joiner: boolean },
) {
  const { host, created } = await lobby(t, { system, editsAnySeat: editsAnySeat?.host })
  const joiner = await signedIn(t, "active-joiner", "Joiner")
  await joiner.mutation(api.games.claimSeat, {
    token,
    displayName: "Joiner",
    color: "#2563EB",
    ...(editsAnySeat?.joiner ? { editsAnySeat: true } : {}),
  })
  await host.mutation(api.games.startGame, { publicId: created.publicId })
  const hostProjection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
  return {
    host,
    joiner,
    publicId: created.publicId,
    hostPlayerId: hostProjection.players[0].playerId,
    joinerPlayerId: hostProjection.players[1].playerId,
  }
}

function lifeArgs(
  publicId: string,
  playerId: Id<"gamePlayers">,
  operationId: string,
  delta: number,
  deviceId = "device-host-0001",
) {
  return { publicId, playerId, operationId, delta, deviceId, clientCreatedAt: 1_700_000_000_000 }
}

function tableArgs<Action extends TableAction>(
  publicId: string,
  operationId: string,
  action: Action,
) {
  return {
    publicId,
    operationId,
    deviceId: "device-host-0001",
    clientCreatedAt: 1_700_000_000_000,
    action,
  }
}

describe("Convex realtime life writes", () => {
  it("returns stable codes and preserves messages for permanent life-write failures", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const stranger = await signedIn(t, "code-stranger", "Stranger")
    const args = lifeArgs(game.publicId, game.hostPlayerId, "operation-code-0001", 1)
    await game.host.mutation(api.games.changeLife, args)
    const failures = [
      {
        actor: t,
        args,
        code: "unauthenticated",
        message: "Authentication required",
      },
      {
        actor: stranger,
        args,
        code: "game_membership_required",
        message: "Game membership required",
      },
      {
        actor: game.host,
        args: { ...args, playerId: game.joinerPlayerId },
        code: "seat_owner_required",
        message: "Seat-owner permission required",
      },
      {
        actor: game.host,
        args: { ...args, publicId: "missing-game-id-123456" },
        code: "game_not_found",
        message: "Game not found",
      },
      {
        actor: game.host,
        args: { ...args, delta: 5 },
        code: "sync_operation_mismatch",
        message: "Operation identifier was reused with different data",
      },
      {
        actor: game.host,
        args: { ...args, operationId: "short" },
        code: "invalid_operation_id",
        message: "Invalid operation identifier",
      },
      {
        actor: game.host,
        args: { ...args, publicId: "missing-game-id-123456", operationId: "short" },
        code: "invalid_operation_id",
        message: "Invalid operation identifier",
      },
      {
        actor: game.host,
        args: { ...args, deviceId: "short" },
        code: "invalid_device_id",
        message: "Invalid device identifier",
      },
      ...[-1, 1.5, Number.MAX_VALUE].map((clientCreatedAt) => ({
        actor: game.host,
        args: { ...args, clientCreatedAt },
        code: "invalid_client_timestamp",
        message: "Invalid client timestamp",
      })),
      {
        actor: game.host,
        args: { ...args, delta: 0 },
        code: "invalid_life_delta",
        message: "Life delta must be a non-zero whole number from -999999 to 999999",
      },
    ]
    for (const { actor, args: write, code, message } of failures) {
      const result = actor.mutation(api.games.changeLife, write)
      await expect(result).rejects.toBeInstanceOf(ConvexError)
      await expect(result).rejects.toMatchObject({ data: { code, message } })
      await expect(result).rejects.toThrow(message)
    }
    await expect(
      game.host.mutation(api.games.changeLife, { ...args, publicId: "x".repeat(65) }),
    ).rejects.toThrow("Invalid public game identifier")
    await game.host.mutation(api.games.finishGame, { publicId: game.publicId })
    await expect(
      game.host.mutation(api.games.changeLife, { ...args, operationId: "operation-code-0002" }),
    ).rejects.toMatchObject({
      data: { code: "game_not_active", message: "Game is not active" },
    })
  })

  it("returns timestamp codes on every commander write path", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const resolution = {
      publicId: game.publicId,
      operationId: "commander-code-0001",
      deviceId: "device-joiner-001",
      clientCreatedAt: -1,
    }
    const writes = [
      () =>
        game.host.mutation(api.games.submitCommanderDamage, {
          ...resolution,
          fromPlayerId: game.hostPlayerId,
          toPlayerId: game.joinerPlayerId,
          delta: 1,
        }),
      () => game.joiner.mutation(api.games.confirmCommanderDamage, resolution),
      () => game.joiner.mutation(api.games.declineCommanderDamage, resolution),
    ]
    for (const write of writes)
      await expect(write()).rejects.toMatchObject({
        data: { code: "invalid_client_timestamp", message: "Invalid client timestamp" },
      })
  })

  it("paginates a staged migration and discovers an older active game past 100 finished memberships", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "legacy-member", "Legacy")
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "legacy-member"))
        .unique()
      await ctx.db.patch(user!._id, { membershipMigrationVersion: undefined })
      for (let index = 0; index < 105; index += 1) {
        const status = index === 0 ? "active" : "finished"
        const gameId = await ctx.db.insert("games", {
          publicId: `legacy_game_${String(index).padStart(16, "0")}`,
          hostUserId: user!._id,
          mode: "connected",
          status,
          playerCount: 2,
          startingLife: 20,
          ruleset: "standard",
          createdAt: index,
          ...(status === "active" ? { startedAt: index } : {}),
          updatedAt: index,
          eventSequence: 0,
        })
        await ctx.db.insert("gamePlayers", {
          gameId,
          seat: 1,
          userId: user!._id,
          displayName: "Legacy",
          color: "#123456",
          currentLife: 20,
          joinedAt: index,
        })
      }
    })
    let cursor: string | null = null
    let isDone = false
    let migrated = 0
    while (!isDone) {
      const result: {
        continueCursor: string
        isDone: boolean
        migratedCount: number
      } = await actor.mutation(api.games.migrateMyGameMemberships, { cursor })
      cursor = result.continueCursor
      isDone = result.isDone
      migrated += result.migratedCount
    }
    expect(migrated).toBe(105)
    await expect(
      actor.mutation(api.games.migrateMyGameMemberships, { cursor: null }),
    ).resolves.toMatchObject({ migratedCount: 0, isDone: true, alreadyComplete: true })
    const active = await actor.query(api.games.activeConnectedGames, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(active.page.map((game) => game.publicId)).toEqual(["legacy_game_0000000000000000"])
    const resumable = await t.run((ctx) =>
      ctx.db
        .query("gamePlayers")
        .filter((q) => q.eq(q.field("resumable"), true))
        .collect(),
    )
    expect(resumable).toHaveLength(1)
  })

  it("atomically updates totals and an immutable log for simultaneous same/different-player deltas", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const gameRowBefore = await t.run((ctx) =>
      ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", game.publicId))
        .unique(),
    )
    await Promise.all([
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "operation-same-host-1", 17),
      ),
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "operation-same-host-2", -1),
      ),
    ])
    await Promise.all([
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "operation-different-1", 1),
      ),
      game.joiner.mutation(
        api.games.changeLife,
        lifeArgs(
          game.publicId,
          game.joinerPlayerId,
          "operation-different-2",
          -5,
          "device-joiner-001",
        ),
      ),
    ])
    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players.map((player) => player.currentLife)).toEqual([57, 35])
    expect(projection.eventSequence).toBe(4)
    const allEvents = await t.run((ctx) => ctx.db.query("gameEvents").collect())
    expect(allEvents).toHaveLength(4)
    expect(allEvents[0]).toMatchObject({ kind: "life.changed", delta: 17 })
    expect(allEvents[0].sequence).toBeUndefined()
    const gameRowAfter = await t.run((ctx) => ctx.db.get(gameRowBefore!._id))
    expect(gameRowAfter).toEqual(gameRowBefore)
    const playerRows = await t.run((ctx) =>
      ctx.db
        .query("gamePlayers")
        .withIndex("by_game", (q) => q.eq("gameId", gameRowBefore!._id))
        .collect(),
    )
    expect(playerRows.map((player) => player.eventCount).sort()).toEqual([1, 3])
  })

  it("deduplicates lost acknowledgements and duplicate/reordered replay exactly once", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const second = lifeArgs(game.publicId, game.hostPlayerId, "operation-replay-0002", -1)
    const first = lifeArgs(game.publicId, game.hostPlayerId, "operation-replay-0001", 5)
    await game.host.mutation(api.games.changeLife, second)
    await game.host.mutation(api.games.changeLife, first)
    const duplicateFirst = await game.host.mutation(api.games.changeLife, first)
    const duplicateSecond = await game.host.mutation(api.games.changeLife, second)
    expect(duplicateFirst).toMatchObject({ deduplicated: true, operationId: first.operationId })
    expect(duplicateSecond).toMatchObject({ deduplicated: true, operationId: second.operationId })
    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players[0].currentLife).toBe(44)
    expect(projection.eventSequence).toBe(2)
    expect(await t.run((ctx) => ctx.db.query("gameEvents").collect())).toHaveLength(2)
    await expect(
      game.host.mutation(api.games.changeLife, {
        ...first,
        clientCreatedAt: first.clientCreatedAt + 1,
      }),
    ).rejects.toThrow("reused with different data")
  })

  it("stops Yu-Gi-Oh! Life Points at 0 and records only the change that applied", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, { system: "ygo", ruleset: "advanced", startingLife: 8000 })
    const lethal = lifeArgs(game.publicId, game.hostPlayerId, "operation-ygo-lethal-01", -8500)
    const overkill = lifeArgs(game.publicId, game.hostPlayerId, "operation-ygo-overkill-1", -1000)
    await expect(game.host.mutation(api.games.changeLife, lethal)).resolves.toMatchObject({
      currentLife: 0,
    })
    await expect(game.host.mutation(api.games.changeLife, overkill)).resolves.toMatchObject({
      currentLife: 0,
    })
    await expect(game.host.mutation(api.games.changeLife, lethal)).resolves.toMatchObject({
      deduplicated: true,
    })
    await expect(
      game.host.mutation(api.games.changeLife, { ...overkill, delta: -900 }),
    ).rejects.toThrow("reused with different data")
    const { publicId: _publicId, ...overkillOperation } = overkill
    await expect(
      game.host.query(api.games.connectedOperationStatus, {
        publicId: game.publicId,
        operation: { kind: "life.changed", ...overkillOperation },
      }),
    ).resolves.toMatchObject({ status: "acknowledged" })
    const events = await t.run((ctx) => ctx.db.query("gameEvents").collect())
    expect(events.map((event) => event.delta)).toEqual([-8000, undefined])

    await game.host.mutation(
      api.games.changeLife,
      lifeArgs(game.publicId, game.hostPlayerId, "operation-ygo-recover-1", 500),
    )
    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players[0].currentLife).toBe(500)
  })

  it("recovers the head operation without reading recent IDs in the modern projection", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = lifeArgs(game.publicId, game.hostPlayerId, "operation-status-0001", 5)
    await game.host.mutation(api.games.changeLife, args)

    await expect(
      game.host.query(api.games.lobbyProjection, {
        publicId: game.publicId,
        includeRecentOperationIds: false,
        operation: {
          kind: "life.changed",
          operationId: args.operationId,
          playerId: game.hostPlayerId,
          delta: args.delta,
          deviceId: args.deviceId,
          clientCreatedAt: args.clientCreatedAt,
        },
      }),
    ).resolves.toMatchObject({
      recentOperationIds: [],
      eventSequence: 1,
      operationStatus: {
        status: "acknowledged",
        operationId: args.operationId,
        projectionEventSequence: 1,
      },
      players: expect.arrayContaining([
        expect.objectContaining({ playerId: game.hostPlayerId, currentLife: 45 }),
      ]),
    })
    await expect(
      game.host.query(api.games.connectedOperationStatus, {
        publicId: game.publicId,
        operation: {
          kind: "life.changed",
          operationId: args.operationId,
          playerId: game.hostPlayerId,
          delta: args.delta,
          deviceId: args.deviceId,
          clientCreatedAt: args.clientCreatedAt,
        },
      }),
    ).resolves.toEqual({
      status: "acknowledged",
      operationId: args.operationId,
      projectionEventSequence: 1,
    })
    await expect(
      game.host.query(api.games.connectedOperationStatus, {
        publicId: game.publicId,
        operation: {
          kind: "life.changed",
          operationId: args.operationId,
          playerId: game.hostPlayerId,
          delta: -args.delta,
          deviceId: args.deviceId,
          clientCreatedAt: args.clientCreatedAt,
        },
      }),
    ).resolves.toMatchObject({
      status: "conflict",
      reason: expect.stringContaining("reused with different data"),
    })
    await expect(
      game.host.query(api.games.connectedOperationStatus, {
        publicId: game.publicId,
        operation: {
          kind: "life.changed",
          operationId: "operation-status-missing",
          playerId: game.hostPlayerId,
          delta: 1,
          deviceId: args.deviceId,
          clientCreatedAt: args.clientCreatedAt,
        },
      }),
    ).resolves.toEqual({ status: "not_found", operationId: "operation-status-missing" })
  })

  it("reads each seat and account once per life write and per projection rerun", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const documentsRead = (call: Parameters<typeof game.joiner.run>[0]) =>
      game.joiner.run(async (ctx) => {
        const before = await ctx.meta.getTransactionMetrics()
        await call(ctx)
        const after = await ctx.meta.getTransactionMetrics()
        return after.documentsRead.used - before.documentsRead.used
      })
    const args = lifeArgs(game.publicId, game.joinerPlayerId, "operation-read-budget1", -1)
    const gameAccountSeatAndRateLimit = 4
    const accountGameSeatsAndHostAccount = 5

    await expect(documentsRead((ctx) => ctx.runMutation(api.games.changeLife, args))).resolves.toBe(
      gameAccountSeatAndRateLimit,
    )
    await expect(
      documentsRead((ctx) =>
        ctx.runQuery(api.games.lobbyProjection, {
          publicId: game.publicId,
          includeRecentOperationIds: false,
        }),
      ),
    ).resolves.toBe(accountGameSeatsAndHostAccount)
  })

  it("finishes only online through the host transition, preserves summary/history, and rejects new writes", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const committed = lifeArgs(game.publicId, game.hostPlayerId, "operation-before-finish", -5)
    await game.host.mutation(api.games.changeLife, committed)
    await expect(
      game.joiner.mutation(api.games.finishGame, { publicId: game.publicId }),
    ).rejects.toThrow("Host permission")
    await game.host.mutation(api.games.finishGame, { publicId: game.publicId })
    await expect(
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "operation-after-finish1", 1),
      ),
    ).rejects.toThrow("Game is not active")
    await expect(game.host.mutation(api.games.changeLife, committed)).resolves.toMatchObject({
      deduplicated: true,
    })
    await expect(
      game.host.mutation(api.games.finishGame, { publicId: game.publicId }),
    ).rejects.toThrow("Only an active game")
    const summary = await game.joiner.query(api.games.connectedSummary, { publicId: game.publicId })
    expect(summary).toMatchObject({ eventCount: 1 })
    expect(summary!.players.map((player) => player.finalLife)).toEqual([35, 40])
    const history = await game.host.query(api.games.connectedHistory, {
      paginationOpts: { numItems: 1, cursor: null },
    })
    expect(history.page).toHaveLength(1)
    const events = await game.host.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { numItems: 1, cursor: null },
    })
    expect(events.page).toHaveLength(1)
    expect(events.page[0]).toMatchObject({ operationId: committed.operationId, delta: -5 })
    const active = await game.host.query(api.games.activeConnectedGames, {
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(active.page).toEqual([])
  })
})

describe("connected game lifecycle and API hardening", () => {
  it("reports only joinable invites and rotates the current invite atomically", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "rotation-joiner", "Joiner")
    const rotatedToken = "r".repeat(43)
    await expect(
      host.mutation(api.games.rotateInvite, {
        publicId: created.publicId,
        inviteToken: rotatedToken,
        manualCodeCandidates: ["ROT234"],
      }),
    ).resolves.toMatchObject({ inviteToken: rotatedToken, manualCode: "ROT234" })
    await expect(joiner.mutation(api.games.resolveInvite, { token })).resolves.toEqual({
      valid: false,
    })
    await expect(
      joiner.mutation(api.games.resolveInvite, { token: rotatedToken }),
    ).resolves.toEqual({ valid: true })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.invitation).toMatchObject({ token: rotatedToken, manualCode: "ROT234" })
    await joiner.mutation(api.games.claimSeat, {
      token: rotatedToken,
      displayName: "Joiner",
      color: "#2563EB",
    })
    const late = await signedIn(t, "rotation-late", "Late")
    await expect(late.mutation(api.games.resolveInvite, { token: rotatedToken })).resolves.toEqual({
      valid: false,
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    await expect(late.mutation(api.games.resolveInvite, { token: rotatedToken })).resolves.toEqual({
      valid: false,
    })
  })

  it("lets one member leave discovery without changing the game or other memberships", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const rowBefore = await t.run((ctx) =>
      ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", game.publicId))
        .unique(),
    )
    await expect(
      game.joiner.mutation(api.games.leaveMyGame, { publicId: game.publicId }),
    ).resolves.toMatchObject({ left: true })
    const rows = await t.run((ctx) =>
      ctx.db
        .query("gamePlayers")
        .withIndex("by_game", (q) => q.eq("gameId", rowBefore!._id))
        .collect(),
    )
    expect(rows.sort((a, b) => a.seat - b.seat).map((row) => row.resumable)).toEqual([true, false])
    expect(await t.run((ctx) => ctx.db.get(rowBefore!._id))).toEqual(rowBefore)
  })

  it("frees a lobby seat when its player leaves", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const leaver = await signedIn(t, "lobby-leaver", "Leaver")
    await leaver.mutation(api.games.claimSeat, { token, displayName: "Leaver", color: "#2563EB" })
    await expect(
      leaver.mutation(api.games.leaveMyGame, { publicId: created.publicId }),
    ).resolves.toMatchObject({ left: true })

    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.players.map((player) => player.seat)).toEqual([1])
    const next = await signedIn(t, "lobby-next", "Next")
    await expect(
      next.mutation(api.games.claimSeat, { token, displayName: "Next", color: "#112233" }),
    ).resolves.toEqual({ publicId: created.publicId, seat: 2 })
    await expect(
      leaver.query(api.games.lobbyProjection, { publicId: created.publicId }),
    ).rejects.toThrow("Game unavailable")
  })

  it("does not transfer lobby host authority and allows explicit lobby abandon", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "lobby-policy-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
    })
    await expect(
      host.mutation(api.games.leaveMyGame, { publicId: created.publicId }),
    ).rejects.toThrow("Hosts must finish or abandon")
    await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique()
      const hostSeat = await ctx.db
        .query("gamePlayers")
        .withIndex("by_game_user", (q) => q.eq("gameId", game!._id).eq("userId", game!.hostUserId))
        .first()
      await ctx.db.patch(hostSeat!._id, { resumable: false })
    })
    const recoverable = await host.query(api.games.activeConnectedGames, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(recoverable.page).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ publicId: created.publicId, isHost: true, status: "lobby" }),
      ]),
    )
    await expect(
      joiner.mutation(api.games.startGame, { publicId: created.publicId }),
    ).rejects.toThrow("Host permission")
    await expect(
      joiner.mutation(api.games.abandonGame, { publicId: created.publicId }),
    ).rejects.toThrow("Host permission")
    await expect(
      host.mutation(api.games.abandonGame, { publicId: created.publicId }),
    ).resolves.toMatchObject({ publicId: created.publicId })
    const summary = await joiner.query(api.games.connectedSummary, { publicId: created.publicId })
    expect(summary).toMatchObject({ eventCount: 0, terminalStatus: "abandoned" })
  })

  it("records deck results only for finished games, not abandoned ones", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "stats-host", "Host")
    const joiner = await signedIn(t, "stats-joiner", "Joiner")
    const deckId = await host.mutation(api.decks.create, {
      name: "Stats Deck",
      format: "commander",
    })
    const deckVersionId = await host.mutation(api.decks.saveVersion, { deckId, cards: [] })
    const lobbyWithDeck = async (name: string) => {
      const inviteToken = name.padEnd(43, "x")
      const { publicId } = await host.mutation(api.games.createLobby, {
        publicId: `${name}-public-id-123456`,
        playerCount: 2,
        startingLife: 40,
        ruleset: "commander",
        inviteToken,
        manualCodeCandidates: [name.slice(0, 3).toUpperCase() + "234"],
        hostDisplayName: "Host",
        hostColor: "#7C3AED",
        deviceId: "device-host-0001",
      })
      await host.mutation(api.decks.selectForSeat, { publicId, seat: 1, deckVersionId })
      return { publicId, inviteToken }
    }
    const startWithJoiner = async ({
      publicId,
      inviteToken,
    }: {
      publicId: string
      inviteToken: string
    }) => {
      await joiner.mutation(api.games.claimSeat, {
        token: inviteToken,
        displayName: "Joiner",
        color: "#2563EB",
      })
      await host.mutation(api.games.startGame, { publicId })
      return publicId
    }
    const deckRecords = () =>
      t.run(async (ctx) => ({
        results: (await ctx.db.query("deckGameResults").collect()).length,
        deckGames: (await ctx.db.query("deckStats").collect()).map(({ games }) => games),
        versionGames: (await ctx.db.query("deckVersionStats").collect()).map(({ games }) => games),
      }))
    const none = { results: 0, deckGames: [], versionGames: [] }

    const neverStarted = await lobbyWithDeck("unstarted")
    await host.mutation(api.games.abandonGame, { publicId: neverStarted.publicId })
    expect(await deckRecords()).toEqual(none)

    const abandoned = await startWithJoiner(await lobbyWithDeck("abandoned"))
    await host.mutation(api.games.abandonGame, { publicId: abandoned })
    expect(await deckRecords()).toEqual(none)

    const finished = await startWithJoiner(await lobbyWithDeck("finished"))
    const projection = await host.query(api.games.lobbyProjection, { publicId: finished })
    await host.mutation(api.games.finishGame, {
      publicId: finished,
      result: { kind: "win", winnerPlayerIds: [projection.players[0].playerId] },
    })
    expect(await deckRecords()).toEqual({ results: 0, deckGames: [], versionGames: [1] })
  })

  it("abandons lobby/active games idempotently with correct bounded summaries and replay", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const gameRow = await t.run((ctx) =>
      ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", game.publicId))
        .unique(),
    )
    await t.run((ctx) => ctx.db.patch(gameRow!._id, { eventSequence: 7 }))
    const hostWrite = lifeArgs(game.publicId, game.hostPlayerId, "operation-abandon-host", -1)
    await game.host.mutation(api.games.changeLife, hostWrite)
    await game.joiner.mutation(
      api.games.changeLife,
      lifeArgs(
        game.publicId,
        game.joinerPlayerId,
        "operation-abandon-joiner",
        5,
        "device-joiner-002",
      ),
    )
    await expect(
      game.joiner.mutation(api.games.abandonGame, { publicId: game.publicId }),
    ).rejects.toThrow("Host permission")
    const first = await game.host.mutation(api.games.abandonGame, { publicId: game.publicId })
    const replay = await game.host.mutation(api.games.abandonGame, { publicId: game.publicId })
    expect(replay.summaryId).toBe(first.summaryId)
    await expect(game.host.mutation(api.games.changeLife, hostWrite)).resolves.toMatchObject({
      deduplicated: true,
    })
    const summary = await game.joiner.query(api.games.connectedSummary, { publicId: game.publicId })
    expect(summary).toMatchObject({
      eventCount: 9,
      terminalStatus: "abandoned",
      terminalReason: "host_abandoned",
    })
    expect(summary!.players.map((player) => player.finalLife)).toEqual([39, 45])
    const resumable = await t.run((ctx) =>
      ctx.db
        .query("gamePlayers")
        .withIndex("by_game", (q) => q.eq("gameId", gameRow!._id))
        .collect(),
    )
    expect(resumable.every((player) => player.resumable === false)).toBe(true)
  })

  it("orders and paginates history without a global event sequence", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const gameRow = await t.run((ctx) =>
      ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", game.publicId))
        .unique(),
    )
    for (let index = 1; index <= 3; index += 1) {
      await t.run(async (ctx) => {
        const player = await ctx.db.get(game.hostPlayerId)
        await ctx.db.insert("gameEvents", {
          gameId: gameRow!._id,
          playerId: game.hostPlayerId,
          operationId: `operation-history-000${index}`,
          kind: "life.changed",
          delta: 1,
          actorUserId: player!.userId,
          deviceId: "device-history-001",
          clientCreatedAt: index,
          serverCreatedAt: 1_800_000_000_000,
        })
      })
    }
    const rawEvents = await t.run((ctx) =>
      ctx.db
        .query("gameEvents")
        .withIndex("by_game_server_time", (q) => q.eq("gameId", gameRow!._id))
        .collect(),
    )
    expect(rawEvents.map((event) => event.serverCreatedAt)).toEqual([
      1_800_000_000_000, 1_800_000_000_000, 1_800_000_000_000,
    ])
    expect(rawEvents.map((event) => event._creationTime)).toEqual(
      [...rawEvents.map((event) => event._creationTime)].sort((a, b) => a - b),
    )
    const first = await game.host.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { numItems: 2, cursor: null },
    })
    const second = await game.host.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    })
    expect(first.page.map((event) => event.operationId)).toEqual([
      "operation-history-0003",
      "operation-history-0002",
    ])
    expect(second.page.map((event) => event.operationId)).toEqual(["operation-history-0001"])
    expect([...first.page, ...second.page].every((event) => event.sequence === null)).toBe(true)
    expect(new Set([...first.page, ...second.page].map((event) => event.eventId)).size).toBe(3)
  })

  it("abandons stale games in bounded batches and refreshes recently active candidates", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "stale-host", "Stale Host")
    const now = Date.now()
    const staleAt = now - 31 * 24 * 60 * 60 * 1000
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "stale-host"))
        .unique()
      for (let index = 0; index < 30; index += 1) {
        const gameId = await ctx.db.insert("games", {
          publicId: `stale_game_${String(index).padStart(16, "0")}`,
          hostUserId: user!._id,
          mode: "connected",
          status: "lobby",
          playerCount: 2,
          startingLife: 20,
          ruleset: "standard",
          createdAt: staleAt,
          updatedAt: staleAt,
          eventSequence: 0,
        })
        await ctx.db.insert("gamePlayers", {
          gameId,
          seat: 1,
          userId: user!._id,
          displayName: "Stale Host",
          color: "#123456",
          currentLife: 20,
          eventCount: 0,
          resumable: true,
          joinedAt: staleAt,
        })
      }
    })
    const first = await t.mutation(internal.games.cleanupStaleGames, {})
    expect(first).toMatchObject({ examined: 25, abandoned: 25, batchSizePerStatus: 25 })
    const second = await t.mutation(internal.games.cleanupStaleGames, {})
    expect(second).toMatchObject({ examined: 5, abandoned: 5 })
    await expect(t.mutation(internal.games.cleanupStaleGames, {})).resolves.toMatchObject({
      examined: 0,
      abandoned: 0,
    })
    const active = await actor.query(api.games.activeConnectedGames, {
      paginationOpts: { numItems: 50, cursor: null },
    })
    expect(active.page).toEqual([])

    const recentId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "stale-host"))
        .unique()
      const gameId = await ctx.db.insert("games", {
        publicId: "recent_active_game_0001",
        hostUserId: user!._id,
        mode: "connected",
        status: "active",
        playerCount: 2,
        startingLife: 20,
        ruleset: "standard",
        createdAt: staleAt,
        startedAt: staleAt,
        updatedAt: staleAt,
        eventSequence: 0,
      })
      await ctx.db.insert("gamePlayers", {
        gameId,
        seat: 1,
        userId: user!._id,
        displayName: "Stale Host",
        color: "#123456",
        currentLife: 20,
        eventCount: 1,
        lastEventAt: now,
        resumable: true,
        joinedAt: staleAt,
      })
      return gameId
    })
    await expect(t.mutation(internal.games.cleanupStaleGames, {})).resolves.toMatchObject({
      examined: 1,
      abandoned: 0,
    })
    expect(await t.run((ctx) => ctx.db.get(recentId))).toMatchObject({
      status: "active",
      updatedAt: now,
    })
  })
})

function commanderArgs(
  publicId: string,
  fromPlayerId: Id<"gamePlayers">,
  toPlayerId: Id<"gamePlayers">,
  operationId: string,
  delta: number,
  deviceId = "device-host-0001",
) {
  return {
    publicId,
    fromPlayerId,
    toPlayerId,
    operationId,
    delta,
    deviceId,
    clientCreatedAt: 1_700_000_000_000,
  }
}

/** why: a claim sent before claims landed at once can still be waiting on its defender. */
async function waitingClaim(
  t: ConvexTestHarness,
  game: Awaited<ReturnType<typeof activeGame>>,
  operationId: string,
  delta: number,
) {
  await t.run(async (ctx) => {
    const attacker = await ctx.db.get(game.hostPlayerId)
    await ctx.db.insert("gameCommanderClaims", {
      gameId: attacker!.gameId,
      operationId,
      fromPlayerId: game.hostPlayerId,
      toPlayerId: game.joinerPlayerId,
      delta,
      status: "pending",
      actorUserId: attacker!.userId,
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
    })
  })
}

describe("connected commander damage claims", () => {
  it("refuses to treat a commander claim as a replayed life change", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const operationId = "commander-or-life-0001"
    await game.host.mutation(
      api.games.submitCommanderDamage,
      commanderArgs(game.publicId, game.hostPlayerId, game.joinerPlayerId, operationId, 7),
    )
    await t.run((ctx) =>
      ctx.db.patch(game.joinerPlayerId, { userId: undefined, deviceId: undefined }),
    )

    await expect(
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.joinerPlayerId, operationId, 7),
      ),
    ).rejects.toMatchObject({ data: { code: "sync_operation_mismatch" } })
  })

  it("lands a claim at once where only a seat's owner edits it, and replays an older app's confirm or decline", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = commanderArgs(
      game.publicId,
      game.hostPlayerId,
      game.joinerPlayerId,
      "commander-claim-0001",
      7,
    )
    await expect(game.host.mutation(api.games.submitCommanderDamage, args)).resolves.toMatchObject({
      status: "confirmed",
      deduplicated: false,
    })
    await expect(game.host.mutation(api.games.submitCommanderDamage, args)).resolves.toMatchObject({
      status: "confirmed",
      deduplicated: true,
    })
    const defender = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(defender.players.map((player) => player.currentLife)).toEqual([40, 33])
    expect(defender.commanderDamage).toMatchObject({
      totals: [{ fromPlayerId: game.hostPlayerId, toPlayerId: game.joinerPlayerId, total: 7 }],
      pendingClaims: [],
    })
    const eventCount = async () =>
      (await t.run((ctx) => ctx.db.query("gameEvents").collect())).length
    const events = await eventCount()

    const resolution = {
      publicId: game.publicId,
      operationId: "commander-claim-0001",
      resolutionOperationId: "commander-resolution-0001",
      deviceId: "device-joiner-001",
      clientCreatedAt: 1_700_000_000_001,
    }
    for (const resolve of [api.games.confirmCommanderDamage, api.games.declineCommanderDamage])
      await expect(game.joiner.mutation(resolve, resolution)).resolves.toMatchObject({
        operationId: "commander-resolution-0001",
        status: "confirmed",
        deduplicated: true,
        total: 7,
        currentLife: 33,
      })
    const { publicId, resolutionOperationId, operationId, ...sent } = resolution
    for (const accepted of [true, false])
      await expect(
        game.joiner.query(api.games.connectedOperationStatus, {
          publicId,
          operation: {
            kind: "commanderDamage.resolved",
            operationId: resolutionOperationId,
            claimOperationId: operationId,
            toPlayerId: game.joinerPlayerId,
            accepted,
            ...sent,
          },
        }),
      ).resolves.toMatchObject({ status: "acknowledged" })
    await expect(
      game.host.mutation(api.games.declineCommanderDamage, {
        ...resolution,
        deviceId: "device-host-0001",
      }),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })
    expect(await eventCount()).toBe(events)
  })

  it("supports negative claims and projects lethal damage", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const claim = (operationId: string, delta: number) =>
      game.host.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(game.publicId, game.hostPlayerId, game.joinerPlayerId, operationId, delta),
      )
    await claim("commander-claim-0002", 21)
    let projection = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players[1]).toMatchObject({
      currentLife: 19,
      eliminatedByCommanderDamage: true,
    })

    await claim("commander-claim-0003", -3)
    projection = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players[1]).toMatchObject({
      currentLife: 22,
      eliminatedByCommanderDamage: false,
    })
    expect(projection.commanderDamage?.totals[0]).toMatchObject({ total: 18 })
  })

  it("lets the defender record a hit from an opponent's commander", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.joiner.mutation(
      api.games.submitCommanderDamage,
      commanderArgs(
        game.publicId,
        game.hostPlayerId,
        game.joinerPlayerId,
        "commander-claim-0004",
        3,
        "device-joiner-001",
      ),
    )
    const projection = await game.host.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.players[1]).toMatchObject({ currentLife: 37 })
    expect(projection.commanderDamage?.totals[0]).toMatchObject({ total: 3 })
  })

  it("rejects seats that neither deal nor take the hit, and non-Commander games", async () => {
    const t = makeConvexTest()
    const { host: lobbyHost, created: threeSeats } = await lobby(t, { playerCount: 3 })
    const bystander = await signedIn(t, "bystander-joiner", "Bystander")
    for (const [joiner, name] of [
      [await signedIn(t, "defender-joiner", "Defender"), "Defender"],
      [bystander, "Bystander"],
    ] as const)
      await joiner.mutation(api.games.claimSeat, { token, displayName: name, color: "#2563EB" })
    await lobbyHost.mutation(api.games.startGame, { publicId: threeSeats.publicId })
    const seats = (
      await lobbyHost.query(api.games.lobbyProjection, { publicId: threeSeats.publicId })
    ).players
    await expect(
      bystander.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(
          threeSeats.publicId,
          seats[0].playerId,
          seats[1].playerId,
          "commander-claim-0005",
          1,
          "device-joiner-001",
        ),
      ),
    ).rejects.toThrow("Seat-owner permission required for the attacking seat")

    const host = await signedIn(t, "noncommander-host", "Host")
    const created = await host.mutation(api.games.createLobby, {
      publicId: "standard-public-game-123456",
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      inviteToken: "n".repeat(43),
      manualCodeCandidates: ["STD234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-standard-0001",
    })
    const joiner = await signedIn(t, "noncommander-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token: "n".repeat(43),
      displayName: "Joiner",
      color: "#2563EB",
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    await expect(
      host.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(
          created.publicId,
          projection.players[0].playerId,
          projection.players[1].playerId,
          "commander-claim-0006",
          1,
        ),
      ),
    ).rejects.toThrow("only available in Commander games")
  })

  it("declines claims that can never land so the attacker's queue drains", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const claimArgs = (operationId: string, delta: number) =>
      commanderArgs(game.publicId, game.hostPlayerId, game.joinerPlayerId, operationId, delta)
    const claim = (operationId: string, delta: number) =>
      game.host.mutation(api.games.submitCommanderDamage, claimArgs(operationId, delta))
    await claim("commander-queued-0001", 5)
    const eventCount = async () =>
      (await t.run((ctx) => ctx.db.query("gameEvents").collect())).length
    await expect(claim("commander-queued-0003", -6)).resolves.toMatchObject({
      status: "declined",
      deduplicated: false,
    })
    const eventsAfterDecline = await eventCount()
    await expect(claim("commander-queued-0003", -6)).resolves.toMatchObject({
      status: "declined",
      deduplicated: true,
    })
    expect(await eventCount()).toBe(eventsAfterDecline)
    const { publicId, ...submitted } = claimArgs("commander-queued-0003", -6)
    await expect(
      game.host.query(api.games.connectedOperationStatus, {
        publicId,
        operation: { kind: "commanderDamage.submitted", ...submitted },
      }),
    ).resolves.toMatchObject({ status: "acknowledged" })
    const projection = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.players.map((player) => player.currentLife)).toEqual([40, 35])
    expect(projection.commanderDamage?.totals).toMatchObject([{ total: 5 }])
  })

  it("declines totals above 999 and refuses a decline id another event already uses", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const claim = (operationId: string, delta: number) =>
      game.host.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(game.publicId, game.hostPlayerId, game.joinerPlayerId, operationId, delta),
      )
    await claim("commander-ceiling-0001", 999)
    await expect(claim("commander-ceiling-0002", 1)).resolves.toMatchObject({
      status: "declined",
    })

    await game.host.mutation(
      api.games.changeLife,
      lifeArgs(game.publicId, game.hostPlayerId, "commander-ceiling-0003_declined", -1),
    )
    await expect(claim("commander-ceiling-0003", 1)).rejects.toMatchObject({
      data: { code: "sync_operation_mismatch" },
    })
    await expect(claim("commander-ceiling-0003", 1)).rejects.toMatchObject({
      data: { code: "sync_operation_mismatch" },
    })
  })

  it("confirms a claim left waiting from before claims landed at once", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await waitingClaim(t, game, "commander-waiting-0001", 4)
    const defender = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(defender.commanderDamage?.pendingClaims).toMatchObject([
      { operationId: "commander-waiting-0001", delta: 4 },
    ])
    const operation = {
      kind: "commanderDamage.resolved" as const,
      operationId: "commander-resolution-wait",
      claimOperationId: "commander-waiting-0001",
      toPlayerId: game.joinerPlayerId,
      accepted: true,
      deviceId: "device-joiner-001",
      clientCreatedAt: 1_700_000_000_004,
    }
    const status = () =>
      game.joiner.query(api.games.connectedOperationStatus, { publicId: game.publicId, operation })
    await expect(status()).resolves.toMatchObject({ status: "not_found" })

    await expect(
      game.joiner.mutation(api.games.confirmCommanderDamage, {
        publicId: game.publicId,
        operationId: "commander-waiting-0001",
        resolutionOperationId: "commander-resolution-wait",
        deviceId: "device-joiner-001",
        clientCreatedAt: 1_700_000_000_004,
      }),
    ).resolves.toMatchObject({
      status: "confirmed",
      deduplicated: false,
      total: 4,
      currentLife: 36,
    })
    await expect(status()).resolves.toMatchObject({ status: "acknowledged" })
    await waitingClaim(t, game, "commander-waiting-0002", 3)
    await expect(
      game.joiner.mutation(api.games.confirmCommanderDamage, {
        publicId: game.publicId,
        operationId: "commander-waiting-0002",
        resolutionOperationId: "commander-resolution-wait",
        deviceId: "device-joiner-001",
        clientCreatedAt: 1_700_000_000_005,
      }),
    ).rejects.toMatchObject({ data: { code: "sync_operation_mismatch" } })
  })

  it("settles a waiting claim that no longer fits as declined, so the confirming queue drains", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await waitingClaim(t, game, "commander-waiting-0003", -4)
    await expect(
      game.joiner.mutation(api.games.confirmCommanderDamage, {
        publicId: game.publicId,
        operationId: "commander-waiting-0003",
        resolutionOperationId: "commander-resolution-misfit",
        deviceId: "device-joiner-001",
        clientCreatedAt: 1_700_000_000_006,
      }),
    ).resolves.toMatchObject({ status: "declined", deduplicated: false })
    const defender = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(defender.commanderDamage?.pendingClaims ?? []).toEqual([])
  })

  it("tracks partner commander damage separately, so only 21 from one commander is lethal", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const first = (operationId: string, delta: number) =>
      commanderArgs(game.publicId, game.hostPlayerId, game.joinerPlayerId, operationId, delta)
    const partner = (operationId: string, delta: number) => ({
      ...first(operationId, delta),
      commander: 1,
    })

    await game.host.mutation(api.games.submitCommanderDamage, first("first-commander-0001", 11))
    await game.host.mutation(api.games.submitCommanderDamage, partner("partner-commander-0001", 11))
    let projection = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.players[1]).toMatchObject({
      currentLife: 18,
      eliminatedByCommanderDamage: false,
    })
    const pair = { fromPlayerId: game.hostPlayerId, toPlayerId: game.joinerPlayerId }
    expect(projection.commanderDamage?.totals).toEqual(
      expect.arrayContaining([
        { ...pair, total: 11 },
        { ...pair, commander: 1, total: 11 },
      ]),
    )

    await game.host.mutation(api.games.submitCommanderDamage, partner("partner-commander-0002", 10))
    projection = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.players[1]).toMatchObject({ eliminatedByCommanderDamage: true })
    expect(projection.commanderDamage?.totals).toEqual(
      expect.arrayContaining([
        { ...pair, total: 11 },
        { ...pair, commander: 1, total: 21 },
      ]),
    )

    const events = await game.joiner.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { cursor: null, numItems: 20 },
    })
    expect(
      events.page
        .filter((event) => event.claimOperationId === "partner-commander-0002")
        .map((event) => [event.kind, event.commander]),
    ).toEqual([
      ["commanderDamage.confirmed", 1],
      ["commanderDamage.claimed", 1],
    ])

    const { publicId, ...submitted } = partner("partner-commander-0002", 10)
    const status = (operation: Omit<typeof submitted, "commander"> & { commander?: number }) =>
      game.host.query(api.games.connectedOperationStatus, {
        publicId,
        operation: { kind: "commanderDamage.submitted", ...operation },
      })
    await expect(status(submitted)).resolves.toMatchObject({ status: "acknowledged" })
    await expect(status({ ...submitted, commander: undefined })).resolves.toMatchObject({
      status: "conflict",
    })
    await expect(
      game.host.mutation(api.games.submitCommanderDamage, first("partner-commander-0002", 10)),
    ).rejects.toMatchObject({ data: { code: "sync_operation_mismatch" } })
  })

  it("rejects a commander slot other than the first or the partner", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    for (const commander of [0, 2])
      await expect(
        game.host.mutation(api.games.submitCommanderDamage, {
          ...commanderArgs(
            game.publicId,
            game.hostPlayerId,
            game.joinerPlayerId,
            `commander-slot-000${commander}`,
            3,
          ),
          commander,
        }),
      ).rejects.toThrow("Commander must be omitted for the first commander or 1 for the partner")
  })
})

describe("Convex replay-safe game completion", () => {
  it("replays the original acknowledgement after a lost response without duplicate effects", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = {
      publicId: game.publicId,
      operationId: "completion-finish-replay-01",
      result: { kind: "win" as const, winnerPlayerIds: [game.hostPlayerId] },
    }
    const first = await game.host.mutation(api.games.finishGameWithOperation, args)
    expect(first).toMatchObject({
      publicId: game.publicId,
      deduplicated: false,
      summaryId: expect.any(String),
      finishedAt: expect.any(Number),
    })
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, args),
    ).resolves.toMatchObject({
      ...first,
      deduplicated: true,
    })
    const state = await t.run(async (ctx) => ({
      summaries: await ctx.db.query("gameSummaries").collect(),
      history: await ctx.db.query("gameHistoryEntries").collect(),
      deckResults: await ctx.db.query("deckGameResults").collect(),
      receipts: await ctx.db.query("gameCompletionReceipts").collect(),
    }))
    expect(state.summaries).toHaveLength(1)
    expect(state.history).toHaveLength(2)
    expect(state.deckResults).toHaveLength(0)
    expect(state.receipts).toHaveLength(1)
  })

  it("rejects the same completion operation ID with a different payload", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = {
      publicId: game.publicId,
      operationId: "completion-mismatch-check1",
      result: { kind: "draw" as const },
    }
    const first = await game.host.mutation(api.games.finishGameWithOperation, args)
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, {
        ...args,
        result: { kind: "win", winnerPlayerIds: [game.hostPlayerId] },
      }),
    ).rejects.toThrow("reused with different data")
    await expect(
      game.host.mutation(api.games.abandonGameWithOperation, {
        publicId: game.publicId,
        operationId: args.operationId,
      }),
    ).rejects.toThrow("reused with different data")
    await game.host.mutation(api.games.createLobby, {
      publicId: "mismatch-second-game-01",
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      inviteToken: "m".repeat(43),
      manualCodeCandidates: ["MIS234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
    })
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, {
        publicId: "mismatch-second-game-01",
        operationId: args.operationId,
        result: { kind: "draw" as const },
      }),
    ).rejects.toThrow("reused with different data")
    expect(first).toMatchObject({ deduplicated: false })
  })

  it("returns the authoritative summary for a competing finish or abandon operation", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const abandoned = await game.host.mutation(api.games.abandonGameWithOperation, {
      publicId: game.publicId,
      operationId: "completion-abandon-winner1",
    })
    expect(abandoned).toMatchObject({ deduplicated: false, summaryId: expect.any(String) })
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-compete-finish01",
        result: { kind: "win", winnerPlayerIds: [game.hostPlayerId] },
      }),
    ).resolves.toMatchObject({
      summaryId: abandoned.summaryId,
      finishedAt: abandoned.finishedAt,
      deduplicated: false,
      superseded: true,
    })
    await expect(
      game.host.mutation(api.games.finishGame, { publicId: game.publicId }),
    ).rejects.toThrow("Only an active game")
  })

  it("keeps completion host-only and leaves the game untouched for non-hosts", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await expect(
      game.joiner.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-nonhost-finish1",
      }),
    ).rejects.toThrow("Host permission")
    await expect(
      game.joiner.mutation(api.games.abandonGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-nonhost-aband1",
      }),
    ).rejects.toThrow("Host permission")
    await expect(
      t.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-nonhost-aband2",
      }),
    ).rejects.toThrow("Authentication required")
    const summaryCount = await t.run((ctx) => ctx.db.query("gameSummaries").collect())
    expect(summaryCount).toHaveLength(0)
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-nonhost-after1",
      }),
    ).resolves.toMatchObject({ deduplicated: false })
  })

  it("preserves legacy endpoint behavior alongside the receipt-bound operations", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const legacy = await game.host.mutation(api.games.finishGame, { publicId: game.publicId })
    await expect(
      game.host.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: "completion-after-legacy-1",
      }),
    ).resolves.toMatchObject({
      summaryId: legacy.summaryId,
      finishedAt: legacy.finishedAt,
      superseded: true,
    })
    await expect(
      game.host.mutation(api.games.finishGame, { publicId: game.publicId }),
    ).rejects.toThrow("Only an active game")
  })

  it("abandons a lobby once, replays identically, and requires an active game to finish", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const args = { publicId: created.publicId, operationId: "completion-lobby-abandon-1" }
    const first = await host.mutation(api.games.abandonGameWithOperation, args)
    await expect(host.mutation(api.games.abandonGameWithOperation, args)).resolves.toMatchObject({
      ...first,
      deduplicated: true,
    })
    await expect(
      host.mutation(api.games.finishGameWithOperation, {
        publicId: created.publicId,
        operationId: "completion-lobby-finish-1",
      }),
    ).resolves.toMatchObject({
      summaryId: first.summaryId,
      finishedAt: first.finishedAt,
      superseded: true,
    })
  })

  it("deletes completion receipts during bounded account-deletion cleanup", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.finishGameWithOperation, {
      publicId: game.publicId,
      operationId: "completion-deletion-cleanup1",
    })
    const { user, request } = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "host-subject"))
        .unique()
      const requestId = await ctx.db.insert("accountDeletionRequests", {
        clerkUserId: user!.clerkUserId,
        userId: user!._id,
        status: "processing",
        attempts: 0,
        requestedAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      })
      return { user: user!, request: await ctx.db.get(requestId) }
    })
    expect(user).toBeDefined()
    expect(request).toBeDefined()
    for (let pass = 0; pass < 5; pass += 1) {
      await t.mutation(internal.accountDeletion.processUserLinkedData, { requestId: request!._id })
    }
    const remaining = await t.run((ctx) => ctx.db.query("gameCompletionReceipts").collect())
    expect(remaining).toHaveLength(0)
  })
})

describe("hosted player appearances", () => {
  it("assigns distinct colors and shapes when every joiner requests the host's appearance", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { playerCount: 6 })
    for (let seat = 2; seat <= 6; seat += 1) {
      const joiner = await signedIn(t, `appearance-joiner-${seat}`, `Joiner ${seat}`)
      await joiner.mutation(api.games.claimSeat, {
        token,
        displayName: `Joiner ${seat}`,
        color: "#7c3aed",
        shape: "circle",
      })
    }
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(new Set(projection.players.map(({ color }) => color.toUpperCase())).size).toBe(6)
    expect(new Set(projection.players.map(({ shape }) => shape)).size).toBe(6)
  })

  it("accepts a join without an appearance preference", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "appearance-default-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner" })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.players[1]).toMatchObject({ color: "#41476E", shape: "triangle" })
  })

  it("rejects color or shape collisions through both appearance write paths", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "appearance-editor", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    const [first, second] = projection.players
    for (const requested of [
      { color: first.color.toLowerCase(), shape: "star" },
      { color: "#117B9C", shape: first.shape },
    ]) {
      await expect(
        joiner.mutation(api.games.setMyAppearance, {
          publicId: created.publicId,
          seat: 2,
          ...requested,
        }),
      ).rejects.toThrow("color or shape")
    }
    await expect(
      joiner.mutation(api.games.updateMySeat, {
        publicId: created.publicId,
        seat: 2,
        displayName: "Joiner",
        color: first.color.toLowerCase(),
      }),
    ).rejects.toThrow("color or shape")
    await expect(
      joiner.mutation(api.games.setMyAppearance, {
        publicId: created.publicId,
        seat: 2,
        color: "#117B9C",
        shape: "shield",
      }),
    ).rejects.toThrow("available player shape")
    expect(
      (await host.query(api.games.lobbyProjection, { publicId: created.publicId })).players[1],
    ).toMatchObject({ color: second.color, shape: second.shape })
    await expect(
      joiner.mutation(api.games.setMyAppearance, {
        publicId: created.publicId,
        seat: 2,
        color: "#117b9c",
        shape: "star",
      }),
    ).resolves.toEqual({ color: "#117B9C", shape: "star" })
  })

  it("repairs legacy duplicate appearances in seat order before starting", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "appearance-legacy-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await t.run(async (ctx) => {
      const game = (await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", created.publicId))
        .unique())!
      const players = await ctx.db
        .query("gamePlayers")
        .withIndex("by_game", (q) => q.eq("gameId", game._id))
        .take(7)
      await ctx.db.patch(players[1]._id, {
        color: players[0].color.toLowerCase(),
        shape: players[0].shape,
      })
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(projection.players[0]).toMatchObject({
      color: "#7C3AED",
      shape: "heart",
      currentLife: 40,
    })
    expect(projection.players[1].color).not.toBe(projection.players[0].color)
    expect(projection.players[1].shape).not.toBe(projection.players[0].shape)
  })

  it("allows legacy lobby renames and color changes despite unchanged duplicate shapes", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "legacy-rename-joiner", "Joiner")
    const claim = await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner" })
    if (!claim) throw new Error("Expected the lobby claim to succeed")
    const { seat } = claim
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    const [first, second] = projection.players
    await t.run((ctx) =>
      ctx.db.patch(second.playerId, { color: first.color.toLowerCase(), shape: first.shape }),
    )

    await joiner.mutation(api.games.updateMySeat, {
      publicId: created.publicId,
      seat,
      displayName: "Renamed",
      color: first.color,
    })
    await joiner.mutation(api.games.updateMySeat, {
      publicId: created.publicId,
      seat,
      displayName: "Renamed",
      color: "#117b9c",
    })
    expect(await t.run((ctx) => ctx.db.get(second.playerId))).toMatchObject({
      displayName: "Renamed",
      color: "#117B9C",
      shape: first.shape,
    })
    await expect(
      joiner.mutation(api.games.updateMySeat, {
        publicId: created.publicId,
        seat,
        displayName: "Renamed",
        color: first.color,
      }),
    ).rejects.toThrow("color or shape")
  })
})

describe("Pro marks in hosted lobbies", () => {
  async function grant(t: ConvexTestHarness, clerkUserId: string, feature: string) {
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId,
      feature,
      enabled: true,
      source: "test",
    })
  }

  it("lets a Pro player wear a Pro mark beside a free one that installed clients still draw", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "pro-mark-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner" })
    const appearance = { publicId: created.publicId, seat: 2, color: "#117B9C", shape: "star" }

    await expect(
      joiner.mutation(api.games.setMyAppearance, { ...appearance, proShape: "crown" }),
    ).rejects.toThrow(
      expect.objectContaining({ data: expect.objectContaining({ code: "pro_required" }) }),
    )

    await grant(t, "pro-mark-joiner", "pro_decks_limit")
    await grant(t, "pro-mark-joiner", "foil")
    await expect(
      joiner.mutation(api.games.setMyAppearance, { ...appearance, proShape: "octagon" }),
    ).rejects.toThrow("available player shape")
    await joiner.mutation(api.games.setMyAppearance, { ...appearance, proShape: "crown" })
    const seat = async () =>
      (await host.query(api.games.lobbyProjection, { publicId: created.publicId })).players[1]
    expect(await seat()).toMatchObject({ shape: "star", proShape: "crown", foil: true })

    await joiner.mutation(api.games.setMyAppearance, appearance)
    expect(await seat()).toMatchObject({ shape: "star", proShape: "crown" })

    await joiner.mutation(api.games.setMyAppearance, { ...appearance, proShape: null })
    expect(await seat()).not.toHaveProperty("proShape")
    expect(await seat()).not.toHaveProperty("foil")
  })

  it("keeps each Pro mark to one seat", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const joiner = await signedIn(t, "pro-mark-rival", "Rival")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Rival" })
    await grant(t, "host-subject", "pro_decks_limit")
    await grant(t, "pro-mark-rival", "pro_decks_limit")
    const [first] = (await host.query(api.games.lobbyProjection, { publicId: created.publicId }))
      .players
    await host.mutation(api.games.setMyAppearance, {
      publicId: created.publicId,
      seat: 1,
      color: first.color,
      shape: first.shape!,
      proShape: "eye",
    })
    await expect(
      joiner.mutation(api.games.setMyAppearance, {
        publicId: created.publicId,
        seat: 2,
        color: "#117B9C",
        shape: "star",
        proShape: "eye",
      }),
    ).rejects.toThrow("color or shape")
  })
})

describe("connected rematch", () => {
  const rematch = {
    publicId: "rematch-public-game-123",
    inviteToken: "r".repeat(43),
    manualCodeCandidates: ["REM234"],
  }
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("seats the same table in a new game when the host finishes with a rematch", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(
      api.games.changeLife,
      lifeArgs(game.publicId, game.hostPlayerId, "operation-before-rematch", -5),
    )

    await expect(
      game.host.mutation(api.games.finishGame, {
        publicId: game.publicId,
        result: { kind: "win", winnerPlayerIds: [game.hostPlayerId] },
        rematch,
      }),
    ).resolves.toMatchObject({ rematchPublicId: rematch.publicId })

    const finished = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(finished).toMatchObject({ status: "finished", rematchPublicId: rematch.publicId })
    const next = await game.joiner.query(api.games.lobbyProjection, {
      publicId: rematch.publicId,
    })
    expect(next).toMatchObject({ status: "active", isHost: false, startingLife: 40 })
    expect(
      next.players.map(({ seat, displayName, color, currentLife }) => ({
        seat,
        displayName,
        color,
        currentLife,
      })),
    ).toEqual(
      finished.players.map(({ seat, displayName, color }) => ({
        seat,
        displayName,
        color,
        currentLife: 40,
      })),
    )
    expect(next.invitation).toBeNull()
    const history = await game.joiner.query(api.games.connectedHistory, {
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(history.page.map(({ publicId }) => publicId)).toEqual([game.publicId])
  })

  it("opens every board, and the rematch's, on the host's layout", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { layout: "tabletop" })
    const joiner = await signedIn(t, "active-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    const projection = await joiner.query(api.games.lobbyProjection, {
      publicId: created.publicId,
    })
    expect(projection.layout).toBe("tabletop")

    await host.mutation(api.games.finishGame, {
      publicId: created.publicId,
      result: { kind: "win", winnerPlayerIds: [projection.players[0].playerId] },
      rematch,
    })

    expect(
      (await joiner.query(api.games.lobbyProjection, { publicId: rematch.publicId })).layout,
    ).toBe("tabletop")
  })

  it("finishes without a rematch when players at the table have blocked each other", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await t.run(async (ctx) => {
      const players = await ctx.db.query("gamePlayers").collect()
      await ctx.db.insert("userBlocks", {
        blockerUserId: players[1].userId!,
        blockedUserId: players[0].userId!,
        createdAt: Date.now(),
      })
    })

    const result = await game.host.mutation(api.games.finishGame, {
      publicId: game.publicId,
      rematch,
    })
    expect(result.rematchPublicId).toBeUndefined()
    await expect(
      game.host.query(api.games.lobbyProjection, { publicId: game.publicId }),
    ).resolves.toMatchObject({ status: "finished" })
  })

  it("discards an untouched rematch without history when the host starts another game", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.finishGame, { publicId: game.publicId, rematch })

    await game.host.mutation(api.games.createLobby, {
      publicId: "after-rematch-game-12345",
      playerCount: 2,
      startingLife: 20,
      ruleset: "standard",
      inviteToken: "a".repeat(43),
      manualCodeCandidates: ["AFT234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
    })
    await expect(
      game.joiner.query(api.games.lobbyProjection, { publicId: rematch.publicId }),
    ).resolves.toMatchObject({ status: "abandoned" })
    const finished = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(finished.rematchPublicId).toBeUndefined()
    const history = await game.joiner.query(api.games.connectedHistory, {
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(history.page.map(({ publicId }) => publicId)).toEqual([game.publicId])
    const active = await game.joiner.query(api.games.activeConnectedGames, {
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(active.page).toEqual([])
  })

  it("keeps a rematch once anyone has played in it", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.finishGame, { publicId: game.publicId, rematch })
    const next = await game.host.query(api.games.lobbyProjection, { publicId: rematch.publicId })
    await game.host.mutation(
      api.games.changeLife,
      lifeArgs(rematch.publicId, next.players[0].playerId, "operation-in-rematch-01", -1),
    )

    await t.finishAllScheduledFunctions(() => jest.runAllTimers())
    await expect(
      game.host.query(api.games.lobbyProjection, { publicId: rematch.publicId }),
    ).resolves.toMatchObject({ status: "active" })
  })
})

describe("Convex game write rate limits", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("lets a fast burst through, then rate-limits only new changes from the player who keeps going", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    for (let index = 0; index < 60; index += 1)
      await game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, `burst-operation-${index}`.padEnd(16, "0"), -1),
      )
    await expect(
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "burst-operation-over", -1),
      ),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
    await expect(
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "burst-operation-0".padEnd(16, "0"), -1),
      ),
    ).resolves.toMatchObject({ deduplicated: true })
    await expect(
      game.joiner.mutation(
        api.games.changeLife,
        lifeArgs(
          game.publicId,
          game.joinerPlayerId,
          "joiner-operation-0001",
          -1,
          "device-join-0001",
        ),
      ),
    ).resolves.toBeDefined()
  })

  it("rate-limits a new change before checking that the game is still active", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    for (let index = 0; index < 60; index += 1)
      await game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, `ended-burst-operation-${index}`, -1),
      )
    await game.host.mutation(api.games.finishGame, { publicId: game.publicId })
    await expect(
      game.host.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "ended-burst-over", -1),
      ),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
  })

  it("syncs a custom counter to current clients and leaves it out for older ones", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "custom-counter-op-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      action: {
        kind: "customCounter.changed",
        playerId: game.hostPlayerId,
        name: "Speed",
        delta: 2,
      },
    })
    const seat = async (tableVersion?: number) =>
      (
        await game.joiner.query(api.games.lobbyProjection, {
          publicId: game.publicId,
          ...(tableVersion === undefined ? {} : { tableVersion }),
        })
      ).table?.players[game.hostPlayerId]
    expect(await seat(TABLE_VERSION)).toEqual({ customCounters: [{ name: "Speed", value: 2 }] })
    expect(await seat(3)).toEqual({})
  })

  it("syncs a player's coin flips and dice rolls to other seats and hides them from older table versions", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "seat-roll-op-000001",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      action: {
        kind: "roll.recorded",
        playerId: game.hostPlayerId,
        roll: { tool: "coin", value: "Heads" },
      },
    })
    await game.host.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "seat-roll-op-000002",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_100,
      action: {
        kind: "roll.recorded",
        playerId: game.hostPlayerId,
        roll: { tool: "coin", value: "Tails" },
      },
    })
    const seat = async (tableVersion?: number) =>
      (
        await game.joiner.query(api.games.lobbyProjection, {
          publicId: game.publicId,
          ...(tableVersion === undefined ? {} : { tableVersion }),
        })
      ).table?.players[game.hostPlayerId]
    expect(await seat(TABLE_VERSION)).toEqual({
      roll: { tool: "coin", value: "Tails" },
      rollHistory: [
        { tool: "coin", value: "Tails" },
        { tool: "coin", value: "Heads" },
      ],
    })
    expect(await seat(6)).toEqual({})

    await game.host.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "seat-roll-op-000003",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_200,
      action: { kind: "roll.cleared", playerId: game.hostPlayerId },
    })
    expect(await seat(TABLE_VERSION)).toEqual({
      rollHistory: [
        { tool: "coin", value: "Tails" },
        { tool: "coin", value: "Heads" },
      ],
    })
  })

  it("stores a padded counter name as the name it shows, never the padding", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await game.host.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "custom-counter-padded-01",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      action: {
        kind: "customCounter.changed",
        playerId: game.hostPlayerId,
        name: `Rad${" ".repeat(100_000)}`,
        delta: 1,
      },
    })
    const stored = await t.run((ctx) =>
      ctx.db
        .query("gameEvents")
        .filter((q) => q.eq(q.field("operationId"), "custom-counter-padded-01"))
        .unique(),
    )
    expect(stored?.actionIdentity).toContain('"name":"Rad"')
    expect(stored?.actionIdentity?.length).toBeLessThan(200)
    const { page } = await game.host.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(
      page.find(({ operationId }) => operationId === "custom-counter-padded-01")?.action,
    ).toEqual({ kind: "customCounter.changed", playerId: game.hostPlayerId, name: "Rad", delta: 1 })
  })

  it("keeps a counter a player names in a game with no system", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, { system: "none", ruleset: "none", startingLife: 20 })
    await game.joiner.mutation(api.games.tableAction, {
      publicId: game.publicId,
      operationId: "custom-counter-none-0001",
      deviceId: "device-joiner-0001",
      clientCreatedAt: 1_700_000_000_000,
      action: {
        kind: "customCounter.changed",
        playerId: game.joinerPlayerId,
        name: "Rad",
        delta: 3,
      },
    })
    const projection = await game.host.query(api.games.lobbyProjection, {
      publicId: game.publicId,
      tableVersion: TABLE_VERSION,
    })
    expect(projection.table?.players[game.joinerPlayerId]).toEqual({
      customCounters: [{ name: "Rad", value: 3 }],
    })
  })

  it("rate-limits table actions the same way and still acknowledges a replay", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const poison = (operationId: string) =>
      game.host.mutation(api.games.tableAction, {
        publicId: game.publicId,
        operationId,
        deviceId: "device-host-0001",
        clientCreatedAt: 1_700_000_000_000,
        action: {
          kind: "counter.changed",
          playerId: game.hostPlayerId,
          counterId: "poison",
          delta: 1,
        },
      })
    for (let index = 0; index < 60; index += 1) await poison(`table-burst-op-${index}`)
    await expect(poison("table-burst-op-over")).rejects.toMatchObject({
      data: { code: "rate_limited" },
    })
    await expect(poison("table-burst-op-0")).resolves.toMatchObject({
      deduplicated: true,
    })
  })

  it("rate-limits a host who keeps recreating lobbies", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "lobby-spammer", "Host")
    const create = (index: number) =>
      host.mutation(api.games.createLobby, {
        publicId: `spam-public-id-${index}`.padEnd(16, "0"),
        playerCount: 2,
        startingLife: 20,
        ruleset: "none",
        system: "none",
        inviteToken: `${index}`.padEnd(43, "t"),
        manualCodeCandidates: [`SPAM2${index}`],
        hostDisplayName: "Host",
        hostColor: "#7C3AED",
      })
    for (let index = 0; index < 5; index += 1) {
      const created = await create(index)
      await host.mutation(api.games.abandonGame, { publicId: created.publicId })
    }
    await expect(create(5)).rejects.toMatchObject({ data: { code: "rate_limited" } })
  })
})

describe("connected table actions", () => {
  async function pokemonGame(t: ConvexTestHarness) {
    const host = await signedIn(t, "table-host", "Host")
    const created = await host.mutation(api.games.createLobby, {
      publicId: "pokemon-table-game-123",
      playerCount: 2,
      startingLife: 6,
      ruleset: "standard",
      system: "pokemon",
      format: "standard",
      inviteToken: token,
      manualCodeCandidates: ["PKM234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-host-0001",
    })
    const joiner = await signedIn(t, "table-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    const projection = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    return {
      host,
      joiner,
      publicId: created.publicId,
      hostPlayerId: projection.players[0].playerId,
      joinerPlayerId: projection.players[1].playerId,
    }
  }

  it("replays a lost acknowledgement once and reports it through the operation status", async () => {
    const t = makeConvexTest()
    const game = await pokemonGame(t)
    const args = tableArgs(game.publicId, "table-operation-0001", {
      kind: "pokemon.placed",
      playerId: game.hostPlayerId,
      pokemonId: "pidgey-00001",
      slot: "bench",
      card: { name: "Pidgey", hp: 60, prizes: 1 },
    })
    await game.host.mutation(api.games.tableAction, args)
    await expect(game.host.mutation(api.games.tableAction, args)).resolves.toMatchObject({
      deduplicated: true,
    })
    const changed = [
      { ...args.action, slot: "active" as const },
      { ...args.action, card: { ...args.action.card, hp: 70 } },
      { ...args.action, card: { ...args.action.card, prizes: 2 } },
    ]
    for (const action of changed) {
      await expect(
        game.host.mutation(api.games.tableAction, { ...args, action }),
      ).rejects.toMatchObject({ data: { code: "sync_operation_mismatch" } })
    }

    const status = (action: TableAction) =>
      game.host.query(api.games.lobbyProjection, {
        publicId: game.publicId,
        operation: {
          kind: "table.action",
          operationId: args.operationId,
          action,
          deviceId: args.deviceId,
          clientCreatedAt: args.clientCreatedAt,
        },
      })
    const projection = await status({
      card: { prizes: 1, hp: 60, name: "Pidgey" },
      slot: "bench",
      pokemonId: "pidgey-00001",
      playerId: game.hostPlayerId,
      kind: "pokemon.placed",
    })
    expect(projection.operationStatus).toEqual({
      status: "acknowledged",
      operationId: args.operationId,
      projectionEventSequence: 1,
    })
    expect(projection.table?.players[game.hostPlayerId].pokemon?.bench).toHaveLength(1)
    await expect(status(changed[1])).resolves.toMatchObject({
      operationStatus: { status: "conflict" },
    })
  })

  it("matches a retry by the action as sent when the name gate hid the stored name", async () => {
    const t = makeConvexTest()
    const game = await pokemonGame(t)
    const args = tableArgs(game.publicId, "table-operation-0001", {
      kind: "pokemon.placed",
      playerId: game.hostPlayerId,
      pokemonId: "gated-000001",
      slot: "bench",
      card: { name: "Sh1T", hp: 60, prizes: 1 },
    })
    await game.host.mutation(api.games.tableAction, args)
    await expect(game.host.mutation(api.games.tableAction, args)).resolves.toMatchObject({
      deduplicated: true,
    })
    const { publicId, ...operation } = args
    const projection = await game.host.query(api.games.lobbyProjection, {
      publicId,
      operation: { kind: "table.action", ...operation },
    })
    expect(projection.table?.players[game.hostPlayerId].pokemon?.bench[0]?.name).toBeUndefined()
    expect(projection.operationStatus).toMatchObject({ status: "acknowledged" })
  })

  it("knocks out on damage that is lethal against the stored damage, even when each device saw a safe total", async () => {
    const t = makeConvexTest()
    const game = await pokemonGame(t)
    const send = (operationId: string, action: TableAction) =>
      game.host.mutation(api.games.tableAction, tableArgs(game.publicId, operationId, action))
    await send("table-operation-0001", {
      kind: "pokemon.placed",
      playerId: game.hostPlayerId,
      pokemonId: "pikachu-0001",
      slot: "active",
      card: { name: "Pikachu", hp: 100, prizes: 1 },
    })
    await send("table-operation-0002", {
      kind: "pokemon.damaged",
      playerId: game.hostPlayerId,
      pokemonId: "pikachu-0001",
      delta: 70,
    })
    const hit = {
      kind: "pokemon.damaged" as const,
      playerId: game.hostPlayerId,
      pokemonId: "pikachu-0001",
      delta: 20,
      takerPlayerId: game.joinerPlayerId,
    }
    await send("table-operation-0003", hit)
    await send("table-operation-0004", hit)

    const projection = await game.host.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.players[1].currentLife).toBe(5)
    expect(projection.table?.players[game.hostPlayerId].pokemon).toMatchObject({
      bench: [],
      lastKnockout: {
        operationId: "table-operation-0004",
        pokemon: { damage: 90 },
        prizesTaken: 1,
      },
    })
  })

  it("hides conditions from clients that predate them, and a lethal Checkup takes prizes", async () => {
    const t = makeConvexTest()
    const game = await pokemonGame(t)
    const send = (operationId: string, action: TableAction) =>
      game.host.mutation(api.games.tableAction, tableArgs(game.publicId, operationId, action))
    const pokemonId = "pikachu-0001"
    await send("table-operation-0001", {
      kind: "pokemon.placed",
      playerId: game.hostPlayerId,
      pokemonId,
      slot: "active",
      card: { name: "Pikachu", hp: 60, prizes: 1 },
    })
    for (const [index, condition] of (["poisoned", "burned"] as const).entries())
      await send(`table-operation-000${index + 2}`, {
        kind: "pokemon.conditionChanged",
        playerId: game.hostPlayerId,
        pokemonId,
        condition,
        on: true,
      })
    await send("table-operation-0004", {
      kind: "pokemon.checkedUp",
      playerId: game.hostPlayerId,
      pokemonId,
      coin: "tails",
    })

    const board = async (tableVersion?: number) =>
      (
        await game.joiner.query(api.games.lobbyProjection, {
          publicId: game.publicId,
          ...(tableVersion === undefined ? {} : { tableVersion }),
        })
      ).table?.players[game.hostPlayerId].pokemon
    expect(await board(TABLE_VERSION)).toMatchObject({
      active: { damage: 30, poisoned: true, burned: true },
    })
    // why: installed clients reject a table with fields they do not know, so they get it without conditions.
    expect((await board())?.active).toEqual({
      id: pokemonId,
      name: "Pikachu",
      hp: 60,
      prizes: 1,
      damage: 30,
    })

    await send("table-operation-0005", {
      kind: "pokemon.checkedUp",
      playerId: game.hostPlayerId,
      pokemonId,
      takerPlayerId: game.joinerPlayerId,
    })
    const projection = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.players[1].currentLife).toBe(5)
    expect(projection.table?.players[game.hostPlayerId].pokemon?.lastKnockout).toMatchObject({
      operationId: "table-operation-0005",
      pokemon: { damage: 30 },
      prizesTaken: 1,
    })
    expect(
      projection.table?.players[game.hostPlayerId].pokemon?.lastKnockout?.pokemon,
    ).not.toHaveProperty("burned")
  })

  it("hides Asleep from clients that predate it, and their writes keep it", async () => {
    const t = makeConvexTest()
    const game = await pokemonGame(t)
    const send = (operationId: string, action: TableAction) =>
      game.host.mutation(api.games.tableAction, tableArgs(game.publicId, operationId, action))
    const pokemonId = "pikachu-0001"
    const set = (condition: "asleep" | "poisoned"): TableAction => ({
      kind: "pokemon.conditionChanged",
      playerId: game.hostPlayerId,
      pokemonId,
      condition,
      on: true,
    })
    await send("table-operation-0001", {
      kind: "pokemon.placed",
      playerId: game.hostPlayerId,
      pokemonId,
      slot: "active",
      card: { name: "Pikachu", hp: 60, prizes: 1 },
    })
    await send("table-operation-0002", set("asleep"))
    const active = async (tableVersion: number) =>
      (
        await game.joiner.query(api.games.lobbyProjection, {
          publicId: game.publicId,
          tableVersion,
        })
      ).table?.players[game.hostPlayerId].pokemon?.active
    expect(await active(5)).not.toHaveProperty("asleep")

    await send("table-operation-0003", set("poisoned"))
    await send("table-operation-0004", {
      kind: "pokemon.checkedUp",
      playerId: game.hostPlayerId,
      pokemonId,
    })
    const pikachu = {
      id: pokemonId,
      name: "Pikachu",
      hp: 60,
      prizes: 1,
      damage: 10,
      poisoned: true,
    }
    expect(await active(5)).toEqual(pikachu)
    expect(await active(TABLE_VERSION)).toEqual({ ...pikachu, asleep: true })
  })

  it("keeps a local team game's variant and teams when it is connected", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "publish-team-host", "Host")
    const base = {
      operationId: "publish-team-operation",
      publicId: "publish-team-game-12345",
      system: "mtg",
      format: "standard",
      ruleset: "standard",
      startingLife: 30,
      inviteToken: token,
      manualCodeCandidates: ["TEM234"],
      hostLocalId: "local-a",
      players: ["a", "b", "c", "d"].map((letter, index) => ({
        localId: `local-${letter}`,
        seat: index + 1,
        displayName: `Player ${letter}`,
        color: "#7C3AED",
        currentLife: index % 2 === 0 ? 27 : 30,
      })),
      variant: "twoHeadedGiant" as const,
    }
    await expect(host.mutation(api.games.publishLocalGame, base)).rejects.toThrow("team game")
    const table = {
      designations: {},
      players: {},
      turnGroups: [
        ["local-a", "local-c"],
        ["local-b", "local-d"],
      ],
    }
    const { publicId, players } = await host.mutation(api.games.publishLocalGame, {
      ...base,
      table,
    })
    await host.mutation(
      api.games.changeLife,
      lifeArgs(publicId, players[0].playerId, "operation-team-life-1", -2),
    )
    const board = await host.query(api.games.lobbyProjection, {
      publicId,
      tableVersion: TABLE_VERSION,
    })
    expect(board.variant).toBe("twoHeadedGiant")
    expect(board.players.map(({ currentLife }) => currentLife)).toEqual([25, 30, 25, 30])

    const rematch = {
      publicId: "publish-team-rematch-123",
      inviteToken: "m".repeat(43),
      manualCodeCandidates: ["TRM234"],
    }
    await host.mutation(api.games.finishGame, { publicId, rematch })
    const next = await host.query(api.games.lobbyProjection, {
      publicId: rematch.publicId,
      tableVersion: TABLE_VERSION,
    })
    const seatOf = new Map(next.players.map(({ playerId, seat }) => [playerId as string, seat]))
    expect(next.table?.turnGroups?.map((group) => group.map((id) => seatOf.get(id)))).toEqual([
      [1, 3],
      [2, 4],
    ])
  })

  it("carries a local game's table into the connected game under the new seat ids", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "publish-host", "Host")
    const charizard = { id: "charizard-01", name: "Charizard ex", hp: 330, prizes: 2, damage: 0 }
    const base = {
      operationId: "publish-table-operation",
      publicId: "publish-table-game-1234",
      system: "pokemon",
      format: "standard",
      ruleset: "standard",
      startingLife: 6,
      inviteToken: token,
      manualCodeCandidates: ["TBL234"],
      hostLocalId: "local-a",
      players: [
        {
          localId: "local-a",
          seat: 1,
          displayName: "Ada",
          color: "#7C3AED",
          currentLife: 6,
        },
        {
          localId: "local-b",
          seat: 2,
          displayName: "Grace",
          color: "#2563EB",
          currentLife: 4,
        },
      ],
    }
    const table = {
      designations: {},
      players: {
        "local-a": {
          pokemon: {
            bench: [],
            lastKnockout: {
              operationId: "local-knockout-00001",
              pokemon: charizard,
              slot: "active" as const,
              takerPlayerId: "local-b",
              prizesTaken: 2,
            },
          },
        },
      },
    }
    await expect(
      host.mutation(api.games.publishLocalGame, {
        ...base,
        table: { ...table, designations: { monarch: "local-a" } },
      }),
    ).rejects.toThrow("Table state does not fit this game")

    const published = await host.mutation(api.games.publishLocalGame, { ...base, table })
    const [hostSeat, opponentSeat] = published.players.map(({ playerId }) => playerId)
    await host.mutation(api.games.tableAction, {
      publicId: published.publicId,
      operationId: "table-operation-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: 1,
      action: {
        kind: "pokemon.knockoutUndone",
        playerId: hostSeat,
        knockoutOperationId: "local-knockout-00001",
      },
    })
    const projection = await host.query(api.games.lobbyProjection, {
      publicId: published.publicId,
    })
    expect(projection.players.find(({ playerId }) => playerId === opponentSeat)?.currentLife).toBe(
      6,
    )
    expect(projection.table?.players[hostSeat].pokemon).toEqual({ active: charizard, bench: [] })
  })

  it("lets only a seat's owner act for it and keeps a designation on one seat", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    await expect(
      game.joiner.mutation(
        api.games.tableAction,
        tableArgs(game.publicId, "table-operation-0001", {
          kind: "counter.changed",
          playerId: game.hostPlayerId,
          counterId: "poison",
          delta: 1,
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })

    await game.host.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "table-operation-0002", {
        kind: "designation.taken",
        playerId: game.hostPlayerId,
        designationId: "monarch",
      }),
    )
    await game.joiner.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "table-operation-0003", {
        kind: "designation.taken",
        playerId: game.joinerPlayerId,
        designationId: "monarch",
      }),
    )
    await game.joiner.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "table-operation-0004", {
        kind: "counter.changed",
        playerId: game.joinerPlayerId,
        counterId: "commanderTax",
        delta: 2,
      }),
    )
    const projection = await game.host.query(api.games.lobbyProjection, {
      publicId: game.publicId,
    })
    expect(projection.table).toEqual({
      designations: { monarch: game.joinerPlayerId },
      players: {
        [game.hostPlayerId]: {},
        [game.joinerPlayerId]: { counters: { commanderTax: 2 } },
      },
    })
    const events = await game.host.query(api.games.connectedEvents, {
      publicId: game.publicId,
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(events.page.map((event) => event.kind)).toEqual([
      "counter.changed",
      "designation.taken",
      "designation.taken",
    ])
  })
})

describe("Treachery", () => {
  const publicId = "treachery-game-id-123456"
  const variants = ["treachery"]
  const hostDevice = "device-host-0001"

  async function treacheryLobby(t: ConvexTestHarness, playerCount = 4) {
    const host = await signedIn(t, "host-subject", "Host")
    await host.mutation(api.games.createLobby, {
      publicId,
      playerCount,
      startingLife: 40,
      ruleset: "commander",
      variant: "treachery",
      inviteToken: token,
      manualCodeCandidates: ["ABC234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: hostDevice,
    })
    return host
  }

  async function treacheryGame(t: ConvexTestHarness) {
    const host = await treacheryLobby(t)
    const seats = [{ client: host, deviceId: hostDevice }]
    for (const [index, color] of ["#2563EB", "#16A34A", "#DC2626"].entries()) {
      const client = await signedIn(t, `player-${index}`, `Player ${index}`)
      const deviceId = `device-player-${index}`
      await client.mutation(api.games.claimSeat, {
        token,
        displayName: `Player ${index}`,
        color,
        deviceId,
        variants,
      })
      seats.push({ client, deviceId })
    }
    await host.mutation(api.games.startGame, { publicId })
    return seats
  }

  it("keeps clients that cannot play Treachery, or have no device, out of its lobbies", async () => {
    const t = makeConvexTest()
    await treacheryLobby(t)
    const joiner = await signedIn(t, "joiner", "Joiner")
    const join = { token, displayName: "Joiner", color: "#2563EB" }
    const updateRequired = { data: { code: "update_required" } }

    await expect(joiner.mutation(api.games.claimableSeats, { token })).rejects.toMatchObject(
      updateRequired,
    )
    await expect(joiner.mutation(api.games.claimSeat, join)).rejects.toMatchObject(updateRequired)
    await expect(joiner.mutation(api.games.claimSeat, { ...join, variants })).rejects.toThrow(
      "need a device",
    )
    await expect(
      joiner.mutation(api.games.claimSeat, { ...join, variants, deviceId: "device-joiner-1" }),
    ).resolves.toMatchObject({ seat: 2 })
  })

  it("plays only Magic with 4–6 seats on a device", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "host-subject", "Host")
    const create = {
      publicId,
      playerCount: 4,
      startingLife: 40,
      ruleset: "commander",
      variant: "treachery" as const,
      inviteToken: token,
      manualCodeCandidates: ["ABC234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: hostDevice,
    }
    const { deviceId: _, ...withoutDevice } = create

    await expect(
      host.mutation(api.games.createLobby, { ...create, playerCount: 3 }),
    ).rejects.toThrow("4–6 seats")
    await expect(
      host.mutation(api.games.createLobby, { ...create, system: "ygo", ruleset: "standard" }),
    ).rejects.toThrow("This game doesn't offer that variant")
    await expect(host.mutation(api.games.createLobby, withoutDevice)).rejects.toThrow(
      "need a device",
    )
    await host.mutation(api.games.createLobby, create)
    await expect(
      host.mutation(api.games.updateLobbySettings, { publicId, playerCount: 3 }),
    ).rejects.toMatchObject({ data: { code: "invalid_player_count" } })
  })

  it("shows each device only its own role and the ones revealed", async () => {
    const t = makeConvexTest()
    const seats = await treacheryGame(t)
    const view = async ({ client, deviceId }: (typeof seats)[number]) =>
      (await client.query(api.games.lobbyProjection, { publicId, deviceId })).players
    const truth = (await t.run((ctx) => ctx.db.query("gamePlayers").collect())).sort(
      (left, right) => left.seat - right.seat,
    )

    expect(truth.map((player) => player.role).sort()).toEqual([
      "assassin",
      "assassin",
      "leader",
      "traitor",
    ])
    for (const [index, seat] of seats.entries()) {
      expect((await view(seat)).map((player) => player.role)).toEqual(
        truth.map((player, other) =>
          other === index || player.role === "leader" ? player.role : undefined,
        ),
      )
    }
    const withoutDevice = await seats[1].client.query(api.games.lobbyProjection, { publicId })
    expect(withoutDevice.players.map((player) => player.role)).toEqual(
      truth.map((player) => (player.role === "leader" ? player.role : undefined)),
    )

    const revealer = truth.findIndex((player) => player.role !== "leader")
    await expect(
      seats[revealer].client.mutation(api.games.revealMyRole, {
        publicId,
        deviceId: seats[revealer].deviceId,
      }),
    ).resolves.toEqual({ role: truth[revealer].role })
    const watcher = seats[(revealer + 1) % seats.length]
    expect((await view(watcher))[revealer]).toMatchObject({
      role: truth[revealer].role,
      roleRevealed: true,
    })

    await seats[0].client.mutation(api.games.finishGame, { publicId })
    expect((await view(watcher)).map((player) => player.role)).toEqual(
      truth.map((player) => player.role),
    )
    const hidden = truth.findIndex(
      (player, index) => player.role !== "leader" && index !== revealer,
    )
    await expect(
      seats[hidden].client.mutation(api.games.revealMyRole, {
        publicId,
        deviceId: seats[hidden].deviceId,
      }),
    ).rejects.toMatchObject({ data: { code: "game_not_active" } })
  })

  it("keeps a role on the device whose seat it is, even for one account", async () => {
    const t = makeConvexTest()
    const host = await treacheryLobby(t)
    const tabletDevice = "device-host-0002"
    await host.mutation(api.games.claimSeat, {
      token,
      displayName: "Host tablet",
      color: "#2563EB",
      deviceId: tabletDevice,
      variants,
    })
    for (const [index, color] of ["#16A34A", "#DC2626"].entries()) {
      const player = await signedIn(t, `player-${index}`, `Player ${index}`)
      await player.mutation(api.games.claimSeat, {
        token,
        displayName: `P${index}`,
        color,
        deviceId: `device-player-${index}`,
        variants,
      })
    }
    await host.mutation(api.games.startGame, { publicId })
    const seats = await t.run((ctx) => ctx.db.query("gamePlayers").collect())
    const phone = seats.find((seat) => seat.deviceId === hostDevice)!
    const tablet = seats.find((seat) => seat.deviceId === tabletDevice)!
    const hiddenOn = async (deviceId: string) =>
      (await host.query(api.games.lobbyProjection, { publicId, deviceId })).players
        .filter((player) => player.role !== undefined && player.roleRevealed !== true)
        .map((player) => player.playerId)
    const hidden = (seat: typeof phone) => (seat.role === "leader" ? [] : [seat._id])

    expect(await hiddenOn(hostDevice)).toEqual(hidden(phone))
    expect(await hiddenOn(tabletDevice)).toEqual(hidden(tablet))
    await expect(
      host.mutation(api.games.revealMyRole, { publicId, deviceId: tabletDevice }),
    ).resolves.toEqual({ role: tablet.role })
  })

  it("tells only the host who won, once the rules decide it", async () => {
    const t = makeConvexTest()
    const [host, guest] = await treacheryGame(t)
    const outcome = async ({ client, deviceId }: typeof host) =>
      (await client.query(api.games.lobbyProjection, { publicId, deviceId })).treacheryOutcome
    const players = await t.run((ctx) => ctx.db.query("gamePlayers").collect())
    const leader = players.find((player) => player.role === "leader")!

    expect(await outcome(host)).toBeUndefined()
    await t.run((ctx) => ctx.db.patch(leader._id, { currentLife: 0 }))
    expect(await outcome(host)).toEqual({
      kind: "win",
      winnerPlayerIds: players
        .filter((player) => player.role === "assassin")
        .map((player) => player._id),
    })
    expect(await outcome(guest)).toBeUndefined()
  })

  it("counts a leader knocked out by commander damage toward the outcome", async () => {
    const t = makeConvexTest()
    const [host] = await treacheryGame(t)
    const players = await t.run((ctx) => ctx.db.query("gamePlayers").collect())
    const leader = players.find((player) => player.role === "leader")!
    const attacker = players.find((player) => player !== leader)!

    await t.run((ctx) =>
      ctx.db.insert("gameCommanderDamage", {
        gameId: leader.gameId,
        fromPlayerId: attacker._id,
        toPlayerId: leader._id,
        total: 21,
        updatedAt: Date.now(),
      }),
    )
    expect(
      (await host.client.query(api.games.lobbyProjection, { publicId, deviceId: host.deviceId }))
        .treacheryOutcome,
    ).toEqual({
      kind: "win",
      winnerPlayerIds: players
        .filter((player) => player.role === "assassin")
        .map((player) => player._id),
    })
  })

  it("deals fresh roles for a rematch", async () => {
    const t = makeConvexTest()
    const [{ client: host }] = await treacheryGame(t)
    const rematchPublicId = "treachery-rematch-123456"

    await host.mutation(api.games.finishGame, {
      publicId,
      rematch: {
        publicId: rematchPublicId,
        inviteToken: "r".repeat(43),
        manualCodeCandidates: ["REM234"],
      },
    })
    await expect(
      host.query(api.games.lobbyProjection, { publicId: rematchPublicId }),
    ).resolves.toMatchObject({ status: "active", variant: "treachery" })
    const roles = await t.run(async (ctx) => {
      const game = await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", rematchPublicId))
        .unique()
      const players = await ctx.db
        .query("gamePlayers")
        .withIndex("by_game", (q) => q.eq("gameId", game!._id))
        .collect()
      return players.map((player) => [player.role, player.roleRevealed === true])
    })
    expect(roles.sort()).toEqual([
      ["assassin", false],
      ["assassin", false],
      ["leader", true],
      ["traitor", false],
    ])
  })
})

describe("player-facing connected errors", () => {
  const rejectsWith = (call: Promise<unknown>, code: string, message: string) =>
    expect(call).rejects.toMatchObject({ data: { code, message } })

  it("codes lobby, join and lifecycle errors so production clients can read them", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t)
    const { publicId } = created
    const stranger = await signedIn(t, "coded-stranger", "Stranger")

    await rejectsWith(
      stranger.query(api.games.lobbyProjection, { publicId }),
      "forbidden",
      "Game unavailable",
    )
    await rejectsWith(
      stranger.query(api.games.lobbyProjection, { publicId: "missing-game-id-123456" }),
      "forbidden",
      "Game unavailable",
    )
    await rejectsWith(
      host.mutation(api.games.startGame, { publicId: "missing-game-id-123456" }),
      "game_not_found",
      "Game not found",
    )
    await rejectsWith(
      stranger.mutation(api.games.leaveMyGame, { publicId }),
      "game_membership_required",
      "Game membership required",
    )
    await rejectsWith(
      host.mutation(api.games.startGame, { publicId }),
      "seats_unclaimed",
      "All configured seats must be claimed before starting",
    )
    await rejectsWith(
      host.mutation(api.games.leaveMyGame, { publicId }),
      "host_cannot_leave",
      "Hosts must finish or abandon an unfinished game instead of leaving it",
    )
    await rejectsWith(
      host.mutation(api.games.createLobby, {
        publicId: "second-public-game-123456",
        playerCount: 2,
        startingLife: 20,
        ruleset: "standard",
        inviteToken: "s".repeat(43),
        manualCodeCandidates: ["NEW234"],
        hostDisplayName: "Host",
        hostColor: "#7C3AED",
        deviceId: "device-host-0001",
      }),
      "already_hosting",
      "You already host a lobby or active game; resume it before hosting another",
    )

    const joiner = await signedIn(t, "coded-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await rejectsWith(
      stranger.mutation(api.games.claimSeat, { token, displayName: "Late", color: "#112233" }),
      "game_full",
      "Lobby is full",
    )
    const [hostSeat] = (await host.query(api.games.lobbyProjection, { publicId })).players
    const appearance = { publicId, seat: 2, color: hostSeat.color, shape: "star" }
    await rejectsWith(
      joiner.mutation(api.games.setMyAppearance, appearance),
      "appearance_taken",
      "Another player already claimed that color or shape",
    )

    await host.mutation(api.games.startGame, { publicId })
    await rejectsWith(
      joiner.mutation(api.games.setMyAppearance, { ...appearance, color: "#117B9C" }),
      "game_not_lobby",
      "Appearance can only change in a lobby",
    )
    await host.mutation(api.games.finishGame, { publicId })
    await rejectsWith(
      host.mutation(api.games.finishGame, { publicId }),
      "game_not_active",
      "Only an active game can be finished",
    )
    await rejectsWith(
      host.mutation(api.games.abandonGame, { publicId }),
      "game_ended",
      "Only a lobby or active game can be abandoned",
    )
  })

  it("reaches v0.2.0 clients as a game-gone error with a translatable code", async () => {
    const t = makeConvexTest()
    const stranger = await signedIn(t, "compat-stranger", "Stranger")
    const thrown = await stranger
      .query(api.games.lobbyProjection, { publicId: "missing-game-id-123456" })
      .catch((cause: unknown) => cause)
    if (!(thrown instanceof ConvexError)) throw new Error("expected a ConvexError")
    const previewWireResponse = {
      status: "error",
      errorMessage: `[Request ID: 0] Server Error\nUncaught ConvexError: ${thrown.message}`,
      errorData: thrown.data,
    }
    const client = new ConvexHttpClient("https://example.convex.cloud", {
      fetch: async () => new Response(JSON.stringify(previewWireResponse), { status: 560 }),
    })
    const received = await client
      .query(api.games.lobbyProjection, { publicId: "missing-game-id-123456" })
      .catch((cause: unknown) => cause)

    const isGameUnavailableErrorAtV020 = (cause: unknown) =>
      cause instanceof Error && cause.message.includes("Game unavailable")
    expect(isGameUnavailableErrorAtV020(received)).toBe(true)
    expect(received).toBeInstanceOf(ConvexError)
    expect(received).toMatchObject({ data: { code: "forbidden", message: "Game unavailable" } })
  })
})

describe("tap-to-paint timing", () => {
  it("shows other devices when the latest change was tapped, but not the device that tapped it", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = lifeArgs(game.publicId, game.hostPlayerId, "operation-tap-00001", -2)
    await game.host.mutation(api.games.changeLife, { ...args, tappedAt: 1_700_000_000_040 })

    const joiner = await game.joiner.query(api.games.lobbyProjection, {
      publicId: game.publicId,
      deviceId: "device-joiner-001",
    })
    expect(joiner.lastChange).toEqual({ tappedAt: 1_700_000_000_040, crossSeat: false })
    const host = await game.host.query(api.games.lobbyProjection, {
      publicId: game.publicId,
      deviceId: "device-host-0001",
    })
    expect(host.lastChange).toBeUndefined()
  })

  it("applies a change whose tap time is unusable, with nothing to time", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t)
    const args = lifeArgs(game.publicId, game.hostPlayerId, "operation-tap-00002", -2)
    await game.host.mutation(api.games.changeLife, { ...args, tappedAt: -5 })

    const joiner = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(joiner.players[0].currentLife).toBe(38)
    expect(joiner.lastChange).toBeUndefined()
  })
})

describe("games where anyone edits any seat", () => {
  const everyone = { host: true, joiner: true }

  it("lets any seated player change another seat's life, counters and commander damage", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, everyone)
    await game.joiner.mutation(
      api.games.changeLife,
      lifeArgs(game.publicId, game.hostPlayerId, "operation-anyone-001", -3, "device-joiner-001"),
    )
    await game.joiner.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "table-anyone-000001", {
        kind: "counter.changed",
        playerId: game.hostPlayerId,
        counterId: "poison",
        delta: 1,
      }),
    )
    await expect(
      game.host.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(
          game.publicId,
          game.joinerPlayerId,
          game.hostPlayerId,
          "claim-anyone-0001",
          4,
        ),
      ),
    ).resolves.toMatchObject({ status: "confirmed" })

    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.lifeEditing).toBe("anyone")
    expect(projection.players[0].currentLife).toBe(33)
    expect(projection.table?.players[game.hostPlayerId]).toEqual({ counters: { poison: 1 } })
  })

  it("lands commander damage at once, with no claim left for the defender to confirm", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, everyone)
    const args = commanderArgs(
      game.publicId,
      game.hostPlayerId,
      game.joinerPlayerId,
      "claim-direct-00001",
      6,
    )
    await game.host.mutation(api.games.submitCommanderDamage, args)
    await expect(game.host.mutation(api.games.submitCommanderDamage, args)).resolves.toMatchObject({
      status: "confirmed",
      deduplicated: true,
    })

    const defender = await game.joiner.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(defender.players[1].currentLife).toBe(34)
    expect(defender.commanderDamage).toMatchObject({
      totals: [{ fromPlayerId: game.hostPlayerId, toPlayerId: game.joinerPlayerId, total: 6 }],
      pendingClaims: [],
    })
  })

  it("still turns away accounts without a seat", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, everyone)
    const stranger = await signedIn(t, "anyone-stranger", "Stranger")
    await expect(
      stranger.mutation(
        api.games.tableAction,
        tableArgs(game.publicId, "table-anyone-000002", {
          kind: "counter.changed",
          playerId: game.hostPlayerId,
          counterId: "poison",
          delta: 1,
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })
    await expect(
      stranger.mutation(
        api.games.submitCommanderDamage,
        commanderArgs(
          game.publicId,
          game.joinerPlayerId,
          game.hostPlayerId,
          "claim-stranger-01",
          2,
        ),
      ),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })
  })

  it("stops a player who left the game from editing other seats", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, everyone)
    await game.joiner.mutation(api.games.leaveMyGame, { publicId: game.publicId })
    await expect(
      game.joiner.mutation(
        api.games.tableAction,
        tableArgs(game.publicId, "table-leaver-000001", {
          kind: "counter.changed",
          playerId: game.hostPlayerId,
          counterId: "poison",
          delta: 1,
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })
  })

  it("plays owner-only when any seat's app is too old, and says whose", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, { host: true, joiner: false })
    await expect(
      game.joiner.mutation(
        api.games.changeLife,
        lifeArgs(game.publicId, game.hostPlayerId, "operation-owner-0001", -1, "device-joiner-001"),
      ),
    ).rejects.toMatchObject({ data: { code: "seat_owner_required" } })
    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.lifeEditing).toBeUndefined()
    expect(projection.players.map((player) => player.editsAnySeat)).toEqual([true, undefined])
  })

  it("opens up once a player who updated comes back to the lobby", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { editsAnySeat: true })
    const joiner = await signedIn(t, "updated-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, { token, displayName: "Joiner", color: "#2563EB" })
    await joiner.mutation(api.games.noteAnySeatSupport, { publicId: created.publicId })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    await expect(
      host.query(api.games.lobbyProjection, { publicId: created.publicId }),
    ).resolves.toMatchObject({ lifeEditing: "anyone" })
  })

  it("ignores a support report once the game has started", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, { host: true, joiner: false })
    await game.joiner.mutation(api.games.noteAnySeatSupport, { publicId: game.publicId })
    const projection = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(projection.lifeEditing).toBeUndefined()
    expect(projection.players[1].editsAnySeat).toBeUndefined()
  })

  it("keeps editing any seat for a rematch", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, undefined, everyone)
    await game.host.mutation(api.games.finishGame, {
      publicId: game.publicId,
      rematch: {
        publicId: "anyone-rematch-123456",
        inviteToken: "r".repeat(43),
        manualCodeCandidates: ["REM234"],
      },
    })
    await expect(
      game.host.query(api.games.lobbyProjection, { publicId: "anyone-rematch-123456" }),
    ).resolves.toMatchObject({ status: "active", lifeEditing: "anyone" })
  })
})

describe("finished game recap", () => {
  it("keeps the commander damage that took a seat out when the rest draw", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, { system: "mtg", ruleset: "commander", startingLife: 40 })
    await game.host.mutation(api.games.submitCommanderDamage, {
      publicId: game.publicId,
      operationId: "commander-hit-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      fromPlayerId: game.hostPlayerId,
      toPlayerId: game.joinerPlayerId,
      delta: 21,
    })
    await game.host.mutation(api.games.finishGame, {
      publicId: game.publicId,
      result: { kind: "draw" },
    })
    const summary = await game.host.query(api.games.connectedSummary, {
      publicId: game.publicId,
    })
    expect(summary?.recap?.outs).toEqual([
      { seat: 1, cause: "commanderDamage", from: 0, total: 21 },
    ])
  })

  it("stores each seat's life over the game, with the turn and commander behind each change, even when the turn is handed on", async () => {
    const t = makeConvexTest()
    const game = await activeGame(t, { system: "mtg", ruleset: "commander", startingLife: 40 })
    const joinerLife = (operationId: string, delta: number) =>
      lifeArgs(game.publicId, game.joinerPlayerId, operationId, delta, "device-joiner-001")
    await game.host.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "operation-turn-0001", {
        kind: "turn.set",
        playerId: game.hostPlayerId,
        toPlayerId: game.hostPlayerId,
      }),
    )
    await game.host.mutation(
      api.games.changeLife,
      lifeArgs(game.publicId, game.hostPlayerId, "operation-life-0001", -3),
    )
    await game.host.mutation(
      api.games.tableAction,
      tableArgs(game.publicId, "operation-turn-0002", {
        kind: "turn.passed",
        playerId: game.hostPlayerId,
        toPlayerId: game.joinerPlayerId,
      }),
    )
    await game.joiner.mutation(api.games.changeLife, joinerLife("operation-life-0002", -9))
    await game.joiner.mutation(api.games.changeLife, {
      ...joinerLife("operation-life-0003", 9),
      undoOf: "operation-life-0002",
    })
    await game.host.mutation(api.games.submitCommanderDamage, {
      publicId: game.publicId,
      operationId: "commander-hit-0001",
      deviceId: "device-host-0001",
      clientCreatedAt: 1_700_000_000_000,
      fromPlayerId: game.hostPlayerId,
      toPlayerId: game.joinerPlayerId,
      delta: 21,
    })
    await game.joiner.mutation(api.games.tableAction, {
      ...tableArgs(game.publicId, "operation-turn-0003", {
        kind: "turn.set",
        playerId: game.joinerPlayerId,
        toPlayerId: game.hostPlayerId,
      }),
      deviceId: "device-joiner-001",
    })
    await game.host.mutation(api.games.finishGame, {
      publicId: game.publicId,
      result: { kind: "win", winnerPlayerIds: [game.hostPlayerId] },
    })
    const summary = await game.host.query(api.games.connectedSummary, {
      publicId: game.publicId,
    })
    expect(summary?.recap).toEqual({
      lives: [
        [40, 40],
        [37, 40],
        [37, 19],
      ],
      steps: [
        { seat: 0, turn: 1 },
        { seat: 1, turn: 2, from: 0 },
      ],
      finishTurn: 2,
      outs: [{ seat: 1, cause: "commanderDamage", from: 0, total: 21 }],
    })
  })

  it("syncs a seat's Partners switch to every player, respects seat ownership and active status, and keeps it for a rematch", async () => {
    const t = makeConvexTest()
    const { host: lobbyHost, created: openLobby } = await lobby(t)
    await expect(
      lobbyHost.mutation(api.games.setSeatPartners, {
        publicId: openLobby.publicId,
        seat: 1,
        partners: true,
        deviceId: "device-host-0001",
      }),
    ).rejects.toThrow("Game is not active")

    const gameT = makeConvexTest()
    const game = await activeGame(gameT)
    const stranger = await signedIn(gameT, "stranger-partners", "Stranger")

    await expect(
      stranger.mutation(api.games.setSeatPartners, {
        publicId: game.publicId,
        seat: 1,
        partners: true,
        deviceId: "device-stranger-0001",
      }),
    ).rejects.toThrow("Game membership required")

    await expect(
      game.joiner.mutation(api.games.setSeatPartners, {
        publicId: game.publicId,
        seat: 1,
        partners: true,
        deviceId: "device-joiner-0001",
      }),
    ).rejects.toThrow("Seat-owner permission required")

    await expect(
      game.host.mutation(api.games.setSeatPartners, {
        publicId: game.publicId,
        seat: 1,
        partners: true,
        deviceId: "device-other-0001",
      }),
    ).rejects.toThrow("Seat-owner permission required")

    await game.joiner.mutation(api.games.setSeatPartners, {
      publicId: game.publicId,
      seat: 2,
      partners: true,
      deviceId: "device-joiner-0001",
    })
    const hostView = await game.host.query(api.games.lobbyProjection, { publicId: game.publicId })
    expect(hostView.players.map(({ partners }) => !!partners)).toEqual([false, true])

    await game.host.mutation(api.games.finishGame, {
      publicId: game.publicId,
      result: { kind: "win", winnerPlayerIds: [game.hostPlayerId] },
      rematch: {
        publicId: "rematch-partners-0001",
        inviteToken: "r".repeat(43),
        manualCodeCandidates: ["REM234"],
      },
    })
    await expect(
      game.joiner.mutation(api.games.setSeatPartners, {
        publicId: game.publicId,
        seat: 2,
        partners: false,
        deviceId: "device-joiner-0001",
      }),
    ).rejects.toThrow("Game is not active")

    const rematchView = await game.host.query(api.games.lobbyProjection, {
      publicId: "rematch-partners-0001",
    })
    expect(rematchView.players.map(({ partners }) => !!partners)).toEqual([false, true])

    await game.joiner.mutation(api.games.setSeatPartners, {
      publicId: "rematch-partners-0001",
      seat: 2,
      partners: false,
      deviceId: "device-joiner-0001",
    })
    const cleared = await game.host.query(api.games.lobbyProjection, {
      publicId: "rematch-partners-0001",
    })
    expect(cleared.players[1].partners).toBeUndefined()
  })

  it("lets any member toggle Partners when anyone may edit seats, and rejects non-commander games", async () => {
    const t = makeConvexTest()
    const anySeatGame = await activeGame(t, undefined, { host: true, joiner: true })
    await anySeatGame.joiner.mutation(api.games.setSeatPartners, {
      publicId: anySeatGame.publicId,
      seat: 1,
      partners: true,
      deviceId: "device-joiner-0001",
    })
    const projection = await anySeatGame.host.query(api.games.lobbyProjection, {
      publicId: anySeatGame.publicId,
    })
    expect(projection.players[0].partners).toBe(true)

    const standard = await activeGame(
      makeConvexTest(),
      { system: "mtg", ruleset: "standard", startingLife: 20 },
      { host: true, joiner: true },
    )
    await expect(
      standard.host.mutation(api.games.setSeatPartners, {
        publicId: standard.publicId,
        seat: 1,
        partners: true,
        deviceId: "device-host-0001",
      }),
    ).rejects.toThrow("Partners are only available in non-team commander games")
  })

  it("projects deckPartners for every viewer when a seat's deck names two attacking commanders, skips Backgrounds and unresolved types, and clears when switching shared decks", async () => {
    const t = makeConvexTest()
    const { host, created } = await lobby(t, { playerCount: 3 })
    const joiner = await signedIn(t, "partner-joiner", "Joiner")
    const third = await signedIn(t, "partner-third", "Third")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
    })
    await third.mutation(api.games.claimSeat, {
      token,
      displayName: "Third",
      color: "#059669",
    })
    const {
      partnerVersionId,
      backgroundVersionId,
      unresolvedVersionId,
      sharedPartner,
      sharedSingle,
    } = await t.run(async (ctx) => {
      const hostUser = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "host-subject"))
        .unique()
      const joinerUser = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "partner-joiner"))
        .unique()
      const thirdUser = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "partner-third"))
        .unique()
      for (const ref of [
        {
          scryfallId: "tymna-no-type",
          oracleId: "tymna-oracle",
          name: "Tymna the Weaver",
        },
        {
          scryfallId: "tymna-1",
          oracleId: "tymna-oracle",
          name: "Tymna the Weaver",
          typeLine: "Legendary Creature — Human Cleric",
        },
        {
          scryfallId: "kraum-1",
          oracleId: "kraum-oracle",
          name: "Kraum, Ludevic's Opus",
          typeLine: "Legendary Creature — Zombie Horror",
        },
        {
          scryfallId: "wilson-1",
          oracleId: "wilson-oracle",
          name: "Wilson, Refined Grizzly",
          typeLine: "Legendary Creature — Bear Warrior",
        },
        {
          scryfallId: "bg-1",
          oracleId: "bg-oracle-1",
          name: "Raised by Giants",
          typeLine: "Legendary Enchantment — Background",
        },
      ]) {
        await ctx.db.insert("cardReferences", { ...ref, updatedAt: 1 })
      }
      const makeVersion = async (
        ownerUserId: Id<"users">,
        deckKey: string,
        commanders: { name: string; scryfallId?: string }[],
      ) => {
        const deckId = await ctx.db.insert("decks", {
          ownerUserId,
          deckKey,
          name: deckKey,
          game: "mtg",
          format: "commander",
          createdAt: 1,
          updatedAt: 1,
        })
        const versionId = await ctx.db.insert("deckVersions", {
          deckId,
          versionNumber: 1,
          fingerprint: `v1:${"a".repeat(64)}`,
          createdAt: 1,
        })
        for (const card of commanders)
          await ctx.db.insert("deckCards", {
            deckVersionId: versionId,
            game: "mtg",
            section: "commander",
            board: "commander",
            name: card.name,
            ...(card.scryfallId ? { scryfallId: card.scryfallId } : {}),
            quantity: 1,
          })
        return { deckId, versionId }
      }
      const partner = await makeVersion(hostUser!._id, "partner-deck", [
        { name: "Tymna the Weaver", scryfallId: "tymna-no-type" },
        { name: "Kraum, Ludevic's Opus", scryfallId: "kraum-1" },
      ])
      const single = await makeVersion(hostUser!._id, "single-deck", [
        { name: "Wilson, Refined Grizzly", scryfallId: "wilson-1" },
      ])
      const background = await makeVersion(joinerUser!._id, "bg-deck", [
        { name: "Wilson, Refined Grizzly", scryfallId: "wilson-1" },
        { name: "Raised by Giants", scryfallId: "missing-printing-id" },
      ])
      const unresolved = await makeVersion(thirdUser!._id, "unresolved-deck", [
        { name: "Unknown Partner One", scryfallId: "unknown-1" },
        { name: "Unknown Partner Two", scryfallId: "unknown-2" },
      ])
      const shareToken1 = "p".repeat(43)
      const shareToken2 = "s".repeat(43)
      await ctx.db.insert("deckShares", {
        deckId: partner.deckId,
        token: shareToken1,
        createdAt: 1,
      })
      await ctx.db.insert("deckShares", {
        deckId: single.deckId,
        token: shareToken2,
        createdAt: 1,
      })
      return {
        partnerVersionId: partner.versionId,
        backgroundVersionId: background.versionId,
        unresolvedVersionId: unresolved.versionId,
        sharedPartner: shareToken1,
        sharedSingle: shareToken2,
      }
    })
    const partnerShare = await joiner.query(api.decks.shared, { token: sharedPartner })
    const singleShare = await joiner.query(api.decks.shared, { token: sharedSingle })
    await joiner.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 2,
      shareToken: sharedPartner,
      deckFingerprint: partnerShare!.fingerprint,
    })
    await joiner.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 2,
      shareToken: sharedSingle,
      deckFingerprint: singleShare!.fingerprint,
    })
    expect(
      (await host.query(api.games.lobbyProjection, { publicId: created.publicId })).players[1]
        .deckPartners,
    ).toBeUndefined()

    await host.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 1,
      deckVersionId: partnerVersionId,
    })
    await joiner.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 2,
      deckVersionId: backgroundVersionId,
    })
    await third.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 3,
      deckVersionId: unresolvedVersionId,
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })

    const joinerView = await joiner.query(api.games.lobbyProjection, {
      publicId: created.publicId,
    })
    expect(joinerView.players.map(({ deckPartners }) => !!deckPartners)).toEqual([
      true,
      false,
      false,
    ])
  })

  it("hides deckPartners in Two-Headed Giant and restores it for owned and shared decks when leaving 2HG", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "host-subject", "Host")
    const created = await host.mutation(api.games.createLobby, {
      publicId: "deck-partners-2hg-0001",
      playerCount: 4,
      startingLife: 60,
      ruleset: "commander",
      system: "mtg",
      format: "commander",
      variant: "twoHeadedGiant",
      inviteToken: token,
      manualCodeCandidates: ["DPH234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-host-2hg",
    })
    const joiner = await signedIn(t, "partner-2hg-joiner", "Joiner")
    await joiner.mutation(api.games.claimSeat, {
      token,
      displayName: "Joiner",
      color: "#2563EB",
      variants: ["twoHeadedGiant"],
    })
    for (const [index, color] of ["#16A34A", "#DC2626"].entries()) {
      const player = await signedIn(t, `partner-2hg-extra-${index}`, `Extra ${index}`)
      await player.mutation(api.games.claimSeat, {
        token,
        displayName: `Extra ${index}`,
        color,
        variants: ["twoHeadedGiant"],
      })
    }
    const { partnerVersionId, sharedPartner } = await t.run(async (ctx) => {
      const hostUser = (await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "host-subject"))
        .unique())!
      await ctx.db.insert("cardReferences", {
        scryfallId: "tymna-2hg",
        oracleId: "tymna-2hg-oracle",
        name: "Tymna the Weaver",
        typeLine: "Legendary Creature — Human Cleric",
        updatedAt: 1,
      })
      await ctx.db.insert("cardReferences", {
        scryfallId: "kraum-2hg",
        oracleId: "kraum-2hg-oracle",
        name: "Kraum, Ludevic's Opus",
        typeLine: "Legendary Creature — Zombie Horror",
        updatedAt: 1,
      })
      const deckId = await ctx.db.insert("decks", {
        ownerUserId: hostUser._id,
        deckKey: "partner-2hg-deck",
        name: "Tymna Kraum",
        game: "mtg",
        format: "commander",
        createdAt: 1,
        updatedAt: 1,
      })
      const versionId = await ctx.db.insert("deckVersions", {
        deckId,
        versionNumber: 1,
        fingerprint: `v1:${"b".repeat(64)}`,
        createdAt: 1,
      })
      for (const card of [
        { name: "Tymna the Weaver", scryfallId: "tymna-2hg" },
        { name: "Kraum, Ludevic's Opus", scryfallId: "kraum-2hg" },
      ]) {
        await ctx.db.insert("deckCards", {
          deckVersionId: versionId,
          section: "commander",
          board: "commander",
          name: card.name,
          scryfallId: card.scryfallId,
          quantity: 1,
        })
      }
      const shareToken = "q".repeat(43)
      await ctx.db.insert("deckShares", {
        deckId,
        token: shareToken,
        createdAt: 1,
      })
      return { partnerVersionId: versionId, sharedPartner: shareToken }
    })
    const share = await joiner.query(api.decks.shared, { token: sharedPartner })
    await host.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 1,
      deckVersionId: partnerVersionId,
    })
    await joiner.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 2,
      shareToken: sharedPartner,
      deckFingerprint: share!.fingerprint,
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })

    const in2hg = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(in2hg.players.map(({ deckPartners }) => !!deckPartners)).toEqual([
      false,
      false,
      false,
      false,
    ])

    await host.mutation(api.games.updateGameSetup, {
      publicId: created.publicId,
      setup: { variant: null, startingLife: 40 },
    })
    const inFfa = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(inFfa.players.map(({ deckPartners }) => !!deckPartners)).toEqual([
      true,
      true,
      false,
      false,
    ])

    await host.mutation(api.games.updateGameSetup, {
      publicId: created.publicId,
      setup: { variant: "twoHeadedGiant", startingLife: 60 },
    })
    const backIn2hg = await host.query(api.games.lobbyProjection, { publicId: created.publicId })
    expect(backIn2hg.players.map(({ deckPartners }) => !!deckPartners)).toEqual([
      false,
      false,
      false,
      false,
    ])

    const rematch = await host.mutation(api.games.abandonGame, {
      publicId: created.publicId,
      rematch: {
        publicId: "deck-partners-2hg-rematch",
        inviteToken: "r".repeat(43),
        manualCodeCandidates: ["DPR234"],
        setup: { variant: null, startingLife: 40 },
      },
    })
    const rematchView = await host.query(api.games.lobbyProjection, {
      publicId: rematch.rematchPublicId!,
    })
    expect(rematchView.players.map(({ deckPartners }) => !!deckPartners)).toEqual([
      true,
      true,
      false,
      false,
    ])
  })
})
