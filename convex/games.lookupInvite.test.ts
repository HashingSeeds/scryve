import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { gameRateLimiter } from "./lib/gameRateLimits"
import { INVITE_LIFETIME_MS } from "./lib/policy"

const TOKEN = "t".repeat(43)

async function createTestLobby(
  t: ReturnType<typeof makeConvexTest>,
  options: {
    hostSubject?: string
    playerCount?: number
    system?: string
    ruleset?: string
    startingLife?: number
    variant?: "treachery" | "archenemy"
    manualCodeCandidates?: string[]
    inviteToken?: string
    publicId?: string
  } = {},
) {
  const host = await signedIn(t, options.hostSubject ?? "host-subject", "Host")
  return await host.mutation(api.games.createLobby, {
    publicId: options.publicId ?? "public-game-id-123456",
    playerCount: options.playerCount ?? 4,
    startingLife: options.startingLife ?? 40,
    ruleset: options.ruleset ?? "commander",
    ...(options.system ? { system: options.system } : {}),
    ...(options.variant ? { variant: options.variant } : {}),
    inviteToken: options.inviteToken ?? TOKEN,
    manualCodeCandidates: options.manualCodeCandidates ?? ["ABC234", "DEF567"],
    hostDisplayName: "SecretHostName",
    hostColor: "#7C3AED",
    deviceId: "device-host-0001",
    maxSeats: 6,
  })
}

describe("pre-auth invite lookup (games.lookupInvite)", () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it("returns only non-PII format and player count for a live manual code without authentication", async () => {
    const t = makeConvexTest()
    await createTestLobby(t, { playerCount: 4, ruleset: "commander" })

    const result = await t.mutation(api.games.lookupInvite, {
      manualCode: "abc-234",
      deviceId: "device-guest-0001",
      systems: ["mtg", "ygo", "pokemon", "lorcana", "fab", "riftbound"],
      maxSeats: 6,
    })

    expect(result).toEqual({
      found: true,
      system: "mtg",
      format: "commander",
      playerCount: 4,
    })
    expect(Object.keys(result).sort()).toEqual(["format", "found", "playerCount", "system"])
    expect(JSON.stringify(result)).not.toContain("SecretHostName")
    expect(JSON.stringify(result)).not.toContain("public-game-id")
  })

  it("supports token lookup, omitted deviceId, and systemless games", async () => {
    const t = makeConvexTest()
    await createTestLobby(t, {
      playerCount: 3,
      system: "none",
      ruleset: "custom",
      startingLife: 20,
    })

    await expect(
      t.mutation(api.games.lookupInvite, {
        token: TOKEN,
        maxSeats: 6,
      }),
    ).resolves.toEqual({
      found: true,
      system: "none",
      format: "custom",
      playerCount: 3,
    })
  })

  it("returns found: false for missing, malformed, revoked, abandoned, finished, and expired invites", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()
    const created = await createTestLobby(t, { playerCount: 2 })

    await expect(
      t.mutation(api.games.lookupInvite, {
        deviceId: "device-guest-0001",
      }),
    ).resolves.toEqual({ found: false })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "BAD!",
        deviceId: "device-guest-0001",
      }),
    ).resolves.toEqual({ found: false })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ZZZ999",
        deviceId: "device-guest-0001",
      }),
    ).resolves.toEqual({ found: false })

    const host = await signedIn(t, "host-subject", "Host")
    await host.mutation(api.games.revokeInvite, { publicId: created.publicId })
    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABC234",
        deviceId: "device-guest-0001",
      }),
    ).resolves.toEqual({ found: false })

    const host2 = await signedIn(t, "host-finished", "Host")
    const guest2 = await signedIn(t, "guest-finished", "Guest")
    const finished = await createTestLobby(t, {
      hostSubject: "host-finished",
      publicId: "public-finished-123456",
      playerCount: 2,
      inviteToken: "f".repeat(43),
      manualCodeCandidates: ["FIN234"],
    })
    await guest2.mutation(api.games.claimSeat, {
      manualCode: "FIN234",
      displayName: "Guest",
      color: "#2563EB",
      deviceId: "device-guest-fin1",
      maxSeats: 6,
    })
    await host2.mutation(api.games.startGame, { publicId: finished.publicId })
    await host2.mutation(api.games.finishGame, { publicId: finished.publicId })
    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "FIN234",
        deviceId: "device-guest-0002",
      }),
    ).resolves.toEqual({ found: false })

    const host3 = await signedIn(t, "host-abandoned", "Host")
    const abandoned = await createTestLobby(t, {
      hostSubject: "host-abandoned",
      publicId: "public-abandoned-123456",
      playerCount: 2,
      inviteToken: "a".repeat(43),
      manualCodeCandidates: ["ABN234"],
    })
    await host3.mutation(api.games.abandonGame, { publicId: abandoned.publicId })
    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABN234",
        deviceId: "device-guest-0002",
      }),
    ).resolves.toEqual({ found: false })

    await createTestLobby(t, {
      hostSubject: "host-expired",
      publicId: "public-expired-123456",
      playerCount: 2,
      inviteToken: "e".repeat(43),
      manualCodeCandidates: ["EXP234"],
    })
    jest.advanceTimersByTime(INVITE_LIFETIME_MS + 1000)
    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "EXP234",
        deviceId: "device-guest-0002",
      }),
    ).resolves.toEqual({ found: false })
  })

  it("caps repeated missed manual code guesses across devices", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()

    await t.run(async (ctx) => {
      await gameRateLimiter.limit(ctx, "joinCodeMiss", { key: "games", count: 119 })
    })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ZZZ999",
        deviceId: "device-miss-0001",
      }),
    ).resolves.toEqual({ found: false })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ZZZ999",
        deviceId: "device-miss-0002",
      }),
    ).rejects.toMatchObject({ data: { code: "too_many_join_attempts" } })
  })

  it("returns updateRequired for incompatible seats, systems, or variants while committing rate-limit tokens", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()
    await createTestLobby(t, {
      hostSubject: "host-seats",
      publicId: "public-seats-123456",
      playerCount: 6,
      ruleset: "commander",
      inviteToken: "s".repeat(43),
      manualCodeCandidates: ["SET234"],
    })
    await createTestLobby(t, {
      hostSubject: "host-treach",
      publicId: "public-treach-123456",
      playerCount: 4,
      ruleset: "commander",
      variant: "treachery",
      inviteToken: "v".repeat(43),
      manualCodeCandidates: ["VAR234"],
    })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "SET234",
        deviceId: "device-compat-0001",
        systems: ["mtg"],
        maxSeats: 4,
      }),
    ).resolves.toEqual({
      found: false,
      updateRequired: true,
      message: expect.any(String),
    })

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "SET234",
        deviceId: "device-compat-0001",
        systems: ["ygo"],
        maxSeats: 6,
      }),
    ).resolves.toEqual({
      found: false,
      updateRequired: true,
      message: expect.any(String),
    })

    for (let i = 0; i < 8; i += 1) {
      await expect(
        t.mutation(api.games.lookupInvite, {
          manualCode: "VAR234",
          deviceId: "device-compat-0001",
          systems: ["mtg"],
          variants: [],
          maxSeats: 6,
        }),
      ).resolves.toEqual({
        found: false,
        updateRequired: true,
        message: expect.any(String),
      })
    }

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "VAR234",
        deviceId: "device-compat-0001",
        systems: ["mtg"],
        variants: [],
        maxSeats: 6,
      }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
  })

  it("enforces per-device and shared global guest lookup rate limits", async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    const t = makeConvexTest()
    await createTestLobby(t)

    for (let i = 0; i < 10; i += 1) {
      await expect(
        t.mutation(api.games.lookupInvite, {
          manualCode: "ABC234",
          deviceId: "device-burst-0001",
          maxSeats: 6,
        }),
      ).resolves.toMatchObject({ found: true })
    }

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABC234",
        deviceId: "device-burst-0001",
        maxSeats: 6,
      }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })

    for (let i = 0; i < 20; i += 1) {
      await expect(
        t.mutation(api.games.lookupInvite, {
          manualCode: "ABC234",
          deviceId: `device-spoof-${String(i).padStart(4, "0")}`,
          maxSeats: 6,
        }),
      ).resolves.toMatchObject({ found: true })
    }

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABC234",
        deviceId: "device-spoof-9999",
        maxSeats: 6,
      }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
  })

  it("rejects empty or malformed device ids", async () => {
    const t = makeConvexTest()
    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABC234",
        deviceId: "",
      }),
    ).rejects.toThrow("Invalid device identifier")

    await expect(
      t.mutation(api.games.lookupInvite, {
        manualCode: "ABC234",
        deviceId: "bad device id with spaces!",
      }),
    ).rejects.toThrow("Invalid device identifier")
  })
})
