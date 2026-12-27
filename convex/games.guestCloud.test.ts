import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { gameRateLimiter } from "./lib/gameRateLimits"

const TOKEN_1 = "a".repeat(43)
const TOKEN_2 = "b".repeat(43)
const TOKEN_3 = "c".repeat(43)

function lobbyArgs(overrides: Record<string, unknown> = {}) {
  return {
    publicId: "guest-public-game-0001",
    playerCount: 2,
    startingLife: 40,
    ruleset: "commander",
    system: "mtg",
    format: "commander",
    inviteToken: TOKEN_1,
    manualCodeCandidates: ["GUE111", "GUE222"],
    hostDisplayName: "Alex",
    hostColor: "#B85636",
    deviceId: "device-guest-host-01",
    editsAnySeat: true,
    maxSeats: 6,
    ...overrides,
  }
}

describe("guest Cloud games", () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it("supports end-to-end guest hosting, guest & signed-in joining, life/undo/commander writes, finish, summary, and claimGuestSeat", async () => {
    const t = makeConvexTest()

    const created = await t.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "guest-e2e-game-0001",
        playerCount: 3,
      }),
    )
    expect(created.publicId).toBe("guest-e2e-game-0001")
    expect(typeof created.guestToken).toBe("string")
    const hostToken = created.guestToken!

    const seatsForGuest2 = await t.mutation(api.games.claimableSeats, {
      manualCode: created.manualCode,
      deviceId: "device-guest-two-02",
      systems: ["mtg"],
      maxSeats: 6,
    })
    expect(seatsForGuest2).toEqual({
      publicId: "guest-e2e-game-0001",
      mode: "connected",
      seats: [],
    })
    const guest2Claim = await t.mutation(api.games.claimSeat, {
      manualCode: created.manualCode,
      displayName: "Sam",
      color: "#41476E",
      deviceId: "device-guest-two-02",
      systems: ["mtg"],
      editsAnySeat: true,
      maxSeats: 6,
    })
    expect(guest2Claim).toMatchObject({ publicId: "guest-e2e-game-0001", seat: 2 })
    const guest2Token = guest2Claim!.guestToken!
    expect(typeof guest2Token).toBe("string")

    const guest2Reclaim = await t.mutation(api.games.claimSeat, {
      manualCode: created.manualCode,
      displayName: "Sam",
      deviceId: "device-guest-two-02",
      guestToken: guest2Token,
      systems: ["mtg"],
      maxSeats: 6,
    })
    expect(guest2Reclaim).toEqual({
      publicId: "guest-e2e-game-0001",
      seat: 2,
      guestToken: guest2Token,
    })

    const signedUser = await signedIn(t, "signed-player-3", "Morgan")
    const userClaim = await signedUser.mutation(api.games.claimSeat, {
      manualCode: created.manualCode,
      displayName: "Morgan",
      color: "#39755C",
      deviceId: "device-signed-three",
      systems: ["mtg"],
      editsAnySeat: true,
      maxSeats: 6,
    })
    expect(userClaim).toMatchObject({ publicId: "guest-e2e-game-0001", seat: 3 })
    expect(userClaim!.guestToken).toBeUndefined()

    await expect(
      t.mutation(api.games.startGame, {
        publicId: "guest-e2e-game-0001",
        guestToken: guest2Token,
      }),
    ).rejects.toThrow("Host permission required")

    await t.mutation(api.games.startGame, {
      publicId: "guest-e2e-game-0001",
      guestToken: hostToken,
    })

    const hostView = await t.query(api.games.lobbyProjection, {
      publicId: "guest-e2e-game-0001",
      guestToken: hostToken,
    })
    expect(hostView.status).toBe("active")
    expect(hostView.isHost).toBe(true)
    expect(hostView.players.filter((p) => p.controlledByMe)).toHaveLength(1)
    const seat1 = hostView.players.find((p) => p.seat === 1)!
    const seat2 = hostView.players.find((p) => p.seat === 2)!
    const seat3 = hostView.players.find((p) => p.seat === 3)!
    const now = Date.now()

    await expect(
      t.mutation(api.games.updateGameSetup, {
        publicId: "guest-e2e-game-0001",
        setup: { playerCount: 2 },
        guestToken: hostToken,
      }),
    ).rejects.toThrow("Player count cannot remove a joined player")

    const lifeWrite = await t.mutation(api.games.changeLife, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest-life-0001",
      playerId: seat1.playerId,
      delta: -3,
      deviceId: "device-guest-host-01",
      clientCreatedAt: now,
      guestToken: hostToken,
    })
    expect(lifeWrite.currentLife).toBe(37)

    const guest2View = await t.query(api.games.lobbyProjection, {
      publicId: "guest-e2e-game-0001",
      guestToken: guest2Token,
    })
    expect(guest2View.players.find((p) => p.seat === 1)?.controlledByMe).toBe(false)
    expect(guest2View.players.find((p) => p.seat === 2)?.controlledByMe).toBe(true)

    const cmdWrite = await t.mutation(api.games.submitCommanderDamage, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest2-cmd-0001",
      fromPlayerId: seat2.playerId,
      toPlayerId: seat3.playerId,
      delta: 5,
      deviceId: "device-guest-two-02",
      clientCreatedAt: now + 1,
      guestToken: guest2Token,
    })
    expect(cmdWrite.status).toBe("confirmed")

    const tableWrite = await signedUser.mutation(api.games.tableAction, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-user3-table-0001",
      deviceId: "device-signed-three",
      clientCreatedAt: now + 2,
      action: { kind: "counter.changed", playerId: seat3.playerId, counterId: "poison", delta: 2 },
    })
    expect(tableWrite.deduplicated).toBe(false)

    const guestTableWrite = await t.mutation(api.games.tableAction, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest2-table-0001",
      deviceId: "device-guest-two-02",
      clientCreatedAt: now + 2,
      action: { kind: "counter.changed", playerId: seat2.playerId, counterId: "poison", delta: 1 },
      guestToken: guest2Token,
    })
    expect(guestTableWrite.deduplicated).toBe(false)

    const guestTableRetry = await t.mutation(api.games.tableAction, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest2-table-0001",
      deviceId: "device-guest-two-02",
      clientCreatedAt: now + 2,
      action: { kind: "counter.changed", playerId: seat2.playerId, counterId: "poison", delta: 1 },
      guestToken: guest2Token,
    })
    expect(guestTableRetry.deduplicated).toBe(true)

    const guestTableUndo = await t.mutation(api.games.tableAction, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest2-table-undo-01",
      deviceId: "device-guest-two-02",
      clientCreatedAt: now + 3,
      action: { kind: "counter.changed", playerId: seat2.playerId, counterId: "poison", delta: -1 },
      undoOf: "op-guest2-table-0001",
      guestToken: guest2Token,
    })
    expect(guestTableUndo.deduplicated).toBe(false)

    const undoWrite = await t.mutation(api.games.changeLife, {
      publicId: "guest-e2e-game-0001",
      operationId: "op-guest1-undo-0001",
      playerId: seat1.playerId,
      delta: 3,
      undoOf: "op-guest-life-0001",
      deviceId: "device-guest-host-01",
      clientCreatedAt: now + 3,
      guestToken: hostToken,
    })
    expect(undoWrite.currentLife).toBe(40)

    await t.mutation(api.games.finishGame, {
      publicId: "guest-e2e-game-0001",
      result: { kind: "win", winnerPlayerIds: [seat1.playerId] },
      guestToken: hostToken,
    })

    const finished = await t.query(api.games.lobbyProjection, {
      publicId: "guest-e2e-game-0001",
      guestToken: guest2Token,
    })
    expect(finished.guestResult).toMatchObject({
      playerId: finished.players.find((player) => player.controlledByMe)?.playerId,
      kind: "win",
      winnerPlayerIds: [seat1.playerId],
    })

    const summary = await t.query(api.games.connectedSummary, {
      publicId: "guest-e2e-game-0001",
      guestToken: hostToken,
    })
    expect(summary).not.toBeNull()
    expect(summary?.viewerPlayerIds).toEqual([seat1.playerId])

    const events = await t.query(api.games.connectedEvents, {
      publicId: "guest-e2e-game-0001",
      guestToken: hostToken,
      paginationOpts: { numItems: 20, cursor: null },
    })
    expect(events.page.length).toBeGreaterThanOrEqual(3)

    const claimedUser = await signedIn(t, "new-account-alex", "alex_saved")
    const claimResult = await claimedUser.mutation(api.games.claimGuestSeat, {
      publicId: "guest-e2e-game-0001",
      guestToken: hostToken,
    })
    expect(claimResult).toEqual({ status: "claimed", seat: 1 })

    await expect(
      t.query(api.games.connectedSummary, {
        publicId: "guest-e2e-game-0001",
        guestToken: hostToken,
      }),
    ).rejects.toThrow("Game membership required")

    await expect(
      claimedUser.mutation(api.games.claimGuestSeat, {
        publicId: "guest-e2e-game-0001",
        guestToken: hostToken,
      }),
    ).resolves.toEqual({ status: "already_claimed", seat: 1 })

    const history = await claimedUser.query(api.games.connectedHistory, {
      paginationOpts: { numItems: 10, cursor: null },
    })
    expect(history.page.map((entry) => entry.publicId)).toContain("guest-e2e-game-0001")
  })

  it("carries guest tokens cleanly across guest-hosted rematches and isolates tokens per game", async () => {
    const t = makeConvexTest()
    const created = await t.mutation(
      api.games.createLobby,
      lobbyArgs({ publicId: "guest-rematch-game-01" }),
    )
    const hostToken = created.guestToken!
    const guest2 = await t.mutation(api.games.claimSeat, {
      manualCode: created.manualCode,
      displayName: "Sam",
      deviceId: "device-guest-two-02",
      systems: ["mtg"],
      editsAnySeat: true,
      maxSeats: 6,
    })
    const guest2Token = guest2!.guestToken!

    await t.mutation(api.games.startGame, {
      publicId: "guest-rematch-game-01",
      guestToken: hostToken,
    })
    await t.mutation(api.games.finishGame, {
      publicId: "guest-rematch-game-01",
      guestToken: hostToken,
      rematch: {
        publicId: "guest-rematch-game-02",
        inviteToken: TOKEN_2,
        manualCodeCandidates: ["REM111", "REM222"],
      },
    })

    const rematchHostView = await t.query(api.games.lobbyProjection, {
      publicId: "guest-rematch-game-02",
      guestToken: hostToken,
    })
    expect(rematchHostView.status).toBe("active")
    expect(rematchHostView.isHost).toBe(true)

    const rematchGuestView = await t.query(api.games.lobbyProjection, {
      publicId: "guest-rematch-game-02",
      guestToken: guest2Token,
    })
    expect(rematchGuestView.isHost).toBe(false)
    expect(rematchGuestView.players.filter((p) => p.controlledByMe)).toHaveLength(1)

    const otherGame = await t.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "guest-unrelated-game-03",
        inviteToken: TOKEN_3,
        manualCodeCandidates: ["OTH111", "OTH222"],
        deviceId: "device-other-guest-03",
      }),
    )
    await expect(
      t.query(api.games.lobbyProjection, {
        publicId: "guest-rematch-game-02",
        guestToken: otherGame.guestToken!,
      }),
    ).rejects.toThrow("Game unavailable")
  })

  it("enforces guest display-name filtering, disallows deckRequired for guests, and rejects unauthorized host actions", async () => {
    const t = makeConvexTest()

    await expect(
      t.mutation(
        api.games.createLobby,
        lobbyArgs({ publicId: "guest-bad-name-game-01", hostDisplayName: "fuckhead" }),
      ),
    ).rejects.toThrow("Choose a different display name")

    await expect(
      t.mutation(
        api.games.createLobby,
        lobbyArgs({ publicId: "guest-deck-req-game-01", deckRequired: true }),
      ),
    ).rejects.toThrow("Sign in to require decks")

    const host = await signedIn(t, "signed-deck-host", "DeckHost")
    const deckLobby = await host.mutation(api.games.createLobby, {
      ...lobbyArgs({
        publicId: "signed-deck-req-lobby-01",
        inviteToken: TOKEN_2,
        manualCodeCandidates: ["DCK111", "DCK222"],
        deckRequired: true,
      }),
    })
    await expect(
      t.mutation(api.games.claimableSeats, {
        manualCode: deckLobby.manualCode,
        deviceId: "device-guest-deck-01",
        systems: ["mtg"],
        maxSeats: 6,
      }),
    ).rejects.toThrow("Sign in to join a game that requires decks")
    await expect(
      t.mutation(api.games.claimSeat, {
        manualCode: deckLobby.manualCode,
        displayName: "Alex",
        deviceId: "device-guest-deck-01",
        systems: ["mtg"],
        maxSeats: 6,
      }),
    ).rejects.toThrow("Sign in to join a game that requires decks")

    const created = await t.mutation(
      api.games.createLobby,
      lobbyArgs({ publicId: "guest-authz-game-0001" }),
    )
    await expect(
      t.mutation(api.games.claimSeat, {
        manualCode: created.manualCode,
        displayName: "shitface",
        deviceId: "device-guest-bad-02",
        systems: ["mtg"],
        maxSeats: 6,
      }),
    ).rejects.toThrow("Choose a different display name")

    const joiner = await t.mutation(api.games.claimSeat, {
      manualCode: created.manualCode,
      displayName: "Sam",
      deviceId: "device-guest-good-02",
      systems: ["mtg"],
      maxSeats: 6,
    })
    const joinerToken = joiner!.guestToken!

    await expect(
      t.mutation(api.games.updateMySeat, {
        publicId: "guest-authz-game-0001",
        seat: 2,
        color: "#41476E",
        displayName: "fuckhead",
        guestToken: joinerToken,
      }),
    ).rejects.toThrow("Choose a different display name")

    await expect(
      t.mutation(api.games.updateLobbySettings, {
        publicId: "guest-authz-game-0001",
        playerCount: 3,
        guestToken: joinerToken,
      }),
    ).rejects.toThrow("Host permission required")

    await expect(
      t.mutation(api.games.revokeInvite, {
        publicId: "guest-authz-game-0001",
        guestToken: joinerToken,
      }),
    ).rejects.toThrow("Host permission required")

    await expect(
      t.query(api.games.lobbyProjection, {
        publicId: "guest-authz-game-0001",
        guestToken: "short",
      }),
    ).rejects.toThrow("Game unavailable")
  })

  it("enforces two-tier guest rate limits with guest_rate_limited error code", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()

    for (let index = 0; index < 3; index += 1) {
      const lobby = await t.mutation(
        api.games.createLobby,
        lobbyArgs({
          publicId: `guest-rl-host-game-0${index}`,
          inviteToken: String(index + 1).repeat(43),
          manualCodeCandidates: [`RLH00${index}`, `RLH10${index}`],
          deviceId: "device-rl-host-0001",
        }),
      )
      await t.mutation(api.games.abandonGame, {
        publicId: lobby.publicId,
        guestToken: lobby.guestToken!,
      })
    }

    let hostLimitErr: unknown
    try {
      await t.mutation(
        api.games.createLobby,
        lobbyArgs({
          publicId: "guest-rl-host-blocked-01",
          inviteToken: "9".repeat(43),
          manualCodeCandidates: ["RLH999", "RLH998"],
          deviceId: "device-rl-host-0001",
        }),
      )
    } catch (err) {
      hostLimitErr = err
    }
    expect(hostLimitErr).toBeDefined()
    expect(
      (hostLimitErr as { data?: { code?: string; retryAfterMs?: number } }).data,
    ).toMatchObject({
      code: "guest_rate_limited",
      retryAfterMs: expect.any(Number),
    })

    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i += 1) {
        const res = await gameRateLimiter.limit(ctx, "guestLobbyCreateGlobal")
        if (!res.ok) break
      }
    })
    let globalHostErr: unknown
    try {
      await t.mutation(
        api.games.createLobby,
        lobbyArgs({
          publicId: "guest-rl-global-blocked-01",
          inviteToken: "8".repeat(43),
          manualCodeCandidates: ["GLB111", "GLB222"],
          deviceId: "device-brand-new-99",
        }),
      )
    } catch (err) {
      globalHostErr = err
    }
    expect((globalHostErr as { data?: { code?: string } }).data?.code).toBe("guest_rate_limited")

    const host = await signedIn(t, "rl-claim-host", "Host")
    const targetLobby = await host.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "rl-claim-target-game-01",
        playerCount: 6,
        inviteToken: "7".repeat(43),
        manualCodeCandidates: ["CLM111", "CLM222"],
        deviceId: "device-signed-host-01",
      }),
    )
    for (let index = 0; index < 5; index += 1) {
      const claimed = await t.mutation(api.games.claimSeat, {
        manualCode: targetLobby.manualCode,
        displayName: `Guest ${index + 1}`,
        deviceId: "device-rl-joiner-01",
        systems: ["mtg"],
        maxSeats: 6,
      })
      await t.mutation(api.games.leaveMyGame, {
        publicId: targetLobby.publicId,
        deviceId: "device-rl-joiner-01",
        guestToken: claimed!.guestToken!,
      })
    }

    let claimLimitErr: unknown
    try {
      await t.mutation(api.games.claimSeat, {
        manualCode: targetLobby.manualCode,
        displayName: "Guest 6",
        deviceId: "device-rl-joiner-01",
        systems: ["mtg"],
        maxSeats: 6,
      })
    } catch (err) {
      claimLimitErr = err
    }
    expect(
      (claimLimitErr as { data?: { code?: string; retryAfterMs?: number } }).data,
    ).toMatchObject({
      code: "guest_rate_limited",
      retryAfterMs: expect.any(Number),
    })
  })

  it("requires replaceGuestToken to replace an existing guest-hosted game, rate-limits guest rematches, and blocks conflicting match-seat claims", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()

    const first = await t.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "guest-sec-host-game-01",
        deviceId: "device-guest-sec-01",
        inviteToken: "1".repeat(43),
        manualCodeCandidates: ["SEC001", "SEC002"],
      }),
    )

    await expect(
      t.mutation(
        api.games.createLobby,
        lobbyArgs({
          publicId: "guest-sec-hijack-game-02",
          deviceId: "device-guest-sec-01",
          inviteToken: "2".repeat(43),
          manualCodeCandidates: ["SEC003", "SEC004"],
        }),
      ),
    ).rejects.toThrow("You already host a lobby or active game")

    const replaced = await t.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "guest-sec-replace-game-03",
        deviceId: "device-guest-sec-01",
        inviteToken: "3".repeat(43),
        manualCodeCandidates: ["SEC005", "SEC006"],
        matchBestOf: 3,
        replaceGuestToken: first.guestToken!,
      }),
    )
    const hostToken = replaced.guestToken!

    await t.mutation(api.games.claimSeat, {
      manualCode: replaced.manualCode,
      displayName: "Sam",
      deviceId: "device-guest-sec-02",
      systems: ["mtg"],
      editsAnySeat: true,
      maxSeats: 6,
    })
    await t.mutation(api.games.startGame, {
      publicId: replaced.publicId,
      guestToken: hostToken,
    })

    const g1View = await t.query(api.games.lobbyProjection, {
      publicId: replaced.publicId,
      guestToken: hostToken,
    })
    const g1HostSeat = g1View.players.find((p) => p.seat === 1)!
    await t.mutation(api.games.finishGame, {
      publicId: replaced.publicId,
      result: { kind: "win", winnerPlayerIds: [g1HostSeat.playerId] },
      guestToken: hostToken,
      rematch: {
        publicId: "guest-sec-match-game-02",
        inviteToken: "4".repeat(43),
        manualCodeCandidates: ["MTC001", "MTC002"],
      },
    })

    const userA = await signedIn(t, "match-claim-user-a", "user_a")
    const userB = await signedIn(t, "match-claim-user-b", "user_b")
    await expect(
      userB.mutation(api.games.claimGuestSeat, {
        publicId: "guest-sec-match-game-02",
        guestToken: hostToken,
      }),
    ).rejects.toThrow("Only finished games can be saved to an account")

    const g2View = await t.query(api.games.lobbyProjection, {
      publicId: "guest-sec-match-game-02",
      guestToken: hostToken,
    })
    const g2HostSeat = g2View.players.find((p) => p.seat === 1)!
    await t.mutation(api.games.changeLife, {
      publicId: "guest-sec-match-game-02",
      playerId: g2HostSeat.playerId,
      operationId: "op-guest-sec-active-01",
      delta: -2,
      deviceId: "device-guest-sec-01",
      clientCreatedAt: Date.now(),
      guestToken: hostToken,
    })
    await expect(
      t.mutation(
        api.games.createLobby,
        lobbyArgs({
          publicId: "guest-sec-active-block-04",
          deviceId: "device-guest-sec-01",
          inviteToken: "6".repeat(43),
          manualCodeCandidates: ["SEC007", "SEC008"],
          replaceGuestToken: hostToken,
        }),
      ),
    ).rejects.toThrow("You already host a lobby or active game")

    await t.mutation(api.games.finishGame, {
      publicId: "guest-sec-match-game-02",
      result: { kind: "win", winnerPlayerIds: [g2HostSeat.playerId] },
      guestToken: hostToken,
    })
    await expect(
      userA.mutation(api.games.claimGuestSeat, {
        publicId: replaced.publicId,
        guestToken: hostToken,
      }),
    ).resolves.toEqual({ status: "claimed", seat: 1 })
    await expect(
      userB.mutation(api.games.claimGuestSeat, {
        publicId: "guest-sec-match-game-02",
        guestToken: hostToken,
      }),
    ).rejects.toThrow("This match seat belongs to another account")

    const rematchLobby = await t.mutation(
      api.games.createLobby,
      lobbyArgs({
        publicId: "guest-rematch-rl-game-00",
        deviceId: "device-guest-rematch-rl",
        inviteToken: "5".repeat(43),
        manualCodeCandidates: ["RMR000", "RMR100"],
      }),
    )
    const rlHostToken = rematchLobby.guestToken!
    await t.mutation(api.games.claimSeat, {
      manualCode: rematchLobby.manualCode,
      displayName: "Opponent",
      deviceId: "device-guest-rematch-opp",
      systems: ["mtg"],
      editsAnySeat: true,
      maxSeats: 6,
    })
    await t.mutation(api.games.startGame, {
      publicId: rematchLobby.publicId,
      guestToken: rlHostToken,
    })

    let currentPublicId = rematchLobby.publicId
    for (let i = 1; i <= 6; i += 1) {
      const nextPublicId = `guest-rematch-rl-game-0${i}`
      await t.mutation(api.games.finishGame, {
        publicId: currentPublicId,
        guestToken: rlHostToken,
        rematch: {
          publicId: nextPublicId,
          inviteToken: `${i}z`.repeat(22).slice(0, 43),
          manualCodeCandidates: [`RM${i}111`, `RM${i}222`],
        },
      })
      currentPublicId = nextPublicId
    }

    const throttledFinish = await t.mutation(api.games.finishGame, {
      publicId: currentPublicId,
      guestToken: rlHostToken,
      rematch: {
        publicId: "guest-rematch-rl-blocked",
        inviteToken: "9x".repeat(22).slice(0, 43),
        manualCodeCandidates: ["RM9111", "RM9222"],
      },
    })
    expect(throttledFinish.rematchPublicId).toBeUndefined()
    const finishedLast = await t.query(api.games.lobbyProjection, {
      publicId: currentPublicId,
      guestToken: rlHostToken,
    })
    expect(finishedLast.status).toBe("finished")
    await expect(
      t.query(api.games.lobbyProjection, {
        publicId: "guest-rematch-rl-blocked",
        guestToken: rlHostToken,
      }),
    ).rejects.toThrow("Game unavailable")
  })
})
