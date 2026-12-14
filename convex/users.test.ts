import { makeConvexTest, type ConvexTestHarness } from "../test/convexTest"
import { api, internal } from "./_generated/api"

function clerkUsernames(usernames: Record<string, string | null>) {
  return jest.spyOn(global, "fetch").mockImplementation(async (input) => {
    const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
    return new Response(JSON.stringify({ id: clerkUserId, username: usernames[clerkUserId] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  })
}

async function settle(t: ConvexTestHarness) {
  await t.finishAllScheduledFunctions(() => jest.runAllTimers())
}

async function storedUser(t: ConvexTestHarness, clerkUserId: string) {
  return await t.run((ctx) =>
    ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", clerkUserId))
      .unique(),
  )
}

describe("users.syncCurrent usernames", () => {
  const previousClerkSecret = process.env.CLERK_SECRET_KEY

  beforeAll(() => {
    process.env.CLERK_SECRET_KEY = "sk_test_username_sync"
  })
  afterAll(() => {
    if (previousClerkSecret === undefined) delete process.env.CLERK_SECRET_KEY
    else process.env.CLERK_SECRET_KEY = previousClerkSecret
  })
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it("stores the Clerk username for the caller, not the one the client sent", async () => {
    const t = makeConvexTest()
    const fetchSpy = clerkUsernames({ owner: "real_owner", impostor: "impostor_handle" })
    const owner = t.withIdentity({ subject: "owner" })
    await owner.mutation(api.users.syncCurrent, { displayName: "Owner", username: "real_owner" })
    await settle(t)
    expect(await storedUser(t, "owner")).toMatchObject({ username: "real_owner" })
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.clerk.com/v1/users/owner",
      expect.objectContaining({ headers: { Authorization: "Bearer sk_test_username_sync" } }),
    )

    const impostor = t.withIdentity({ subject: "impostor" })
    for (const username of ["real_owner", "unclaimed_celebrity"]) {
      await impostor.mutation(api.users.syncCurrent, { displayName: "Impostor", username })
      await settle(t)
      expect(await storedUser(t, "impostor")).toMatchObject({ username: "impostor_handle" })
    }
    expect(await storedUser(t, "owner")).toMatchObject({ username: "real_owner" })
  })

  it("rejects an unauthenticated sync", async () => {
    const t = makeConvexTest()
    await expect(
      t.mutation(api.users.syncCurrent, { displayName: "Nobody", username: "real_owner" }),
    ).rejects.toThrow("Authentication required")
  })

  it("keeps a filter hold when Clerk clears the username", async () => {
    const t = makeConvexTest()
    const usernames: Record<string, string | null> = { rude: "sh1t-lord" }
    clerkUsernames(usernames)
    const rude = t.withIdentity({ subject: "rude" })
    await rude.mutation(api.users.syncCurrent, { displayName: "Rude", username: "sh1t-lord" })
    await settle(t)

    usernames.rude = null
    await rude.mutation(api.users.syncCurrent, { displayName: "Rude", username: "" })
    await settle(t)
    const rudeUser = await storedUser(t, "rude")
    expect(rudeUser?.username).toBeUndefined()
    expect(rudeUser?.moderationHold).toMatchObject({ reason: "filter" })
  })

  it("keeps a filter hold placed by reports when the same name syncs again", async () => {
    const t = makeConvexTest()
    clerkUsernames({ reported: "fine_name" })
    const reported = t.withIdentity({ subject: "reported" })
    await reported.mutation(api.users.syncCurrent, { displayName: "R", username: "fine_name" })
    await settle(t)
    const user = await storedUser(t, "reported")
    await t.run((ctx) =>
      ctx.db.patch(user!._id, {
        moderationHold: {
          placeholderUsername: "player_held",
          heldUsername: "fine_name",
          reason: "filter",
          createdAt: Date.now(),
        },
      }),
    )

    await reported.mutation(api.users.syncCurrent, { displayName: "R", username: "other_name" })
    await settle(t)
    expect((await storedUser(t, "reported"))?.moderationHold).toMatchObject({ reason: "filter" })
  })

  it("drops a Clerk refresh that a newer change overtook", async () => {
    const t = makeConvexTest()
    clerkUsernames({ renamer: "new_handle" })
    const renamer = t.withIdentity({ subject: "renamer" })
    await renamer.mutation(api.users.syncCurrent, { displayName: "R", username: "new_handle" })
    await settle(t)
    const { updatedAt } = (await storedUser(t, "renamer"))!

    await t.mutation(internal.users.applyClerkUsername, {
      clerkUserId: "renamer",
      username: "old_handle",
      fetchStartedAt: updatedAt - 1,
    })
    expect(await storedUser(t, "renamer")).toMatchObject({ username: "new_handle" })
  })

  it("skips Clerk when the client's username already matches, and caps refreshes", async () => {
    const t = makeConvexTest()
    const fetchSpy = clerkUsernames({ steady: "steady_handle" })
    const steady = t.withIdentity({ subject: "steady" })
    await steady.mutation(api.users.syncCurrent, { displayName: "S", username: "steady_handle" })
    await settle(t)
    await steady.mutation(api.users.syncCurrent, { displayName: "S", username: "steady_handle" })
    await steady.mutation(api.users.syncCurrent, { displayName: "S" })
    await settle(t)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    for (let index = 0; index < 5; index += 1)
      await steady.mutation(api.users.syncCurrent, {
        displayName: "S",
        username: `spoof_${index}`,
      })
    await settle(t)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(await storedUser(t, "steady")).toMatchObject({ username: "steady_handle" })
  })

  it("shows the synced username on a connected board", async () => {
    const t = makeConvexTest()
    clerkUsernames({ host: "host_handle", joiner: "joiner_cool" })
    const host = t.withIdentity({ subject: "host" })
    await host.mutation(api.users.syncCurrent, { displayName: "Host" })
    const created = await host.mutation(api.games.createLobby, {
      publicId: "username-lobby-123456",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      inviteToken: "t".repeat(43),
      manualCodeCandidates: ["USR234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: "device-host-0001",
    })
    const joiner = t.withIdentity({ subject: "joiner" })
    await joiner.mutation(api.users.syncCurrent, { displayName: "Joiner", username: "joiner_cool" })
    await settle(t)
    await joiner.mutation(api.games.claimSeat, {
      manualCode: "USR234",
      displayName: "Joiner",
      color: "#2563EB",
    })
    const projection = await host.query(api.games.lobbyProjection, {
      publicId: created.publicId,
      deviceId: "device-host-0001",
    })
    expect(projection.players.map((player) => player.displayName)).toEqual([
      "Player 1",
      "joiner_cool",
    ])
  })
})

describe("users.syncCurrent profile", () => {
  const avatarUrl = "https://img.clerk.com/avatar.png"

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(1_000)
  })
  afterEach(() => jest.useRealTimers())

  it("accepts only HTTPS avatar URLs", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "avatar-user" })
    await expect(
      actor.mutation(api.users.syncCurrent, {
        displayName: "Avatar",
        avatarUrl: "http://images.example.test/avatar.png",
      }),
    ).rejects.toThrow("HTTPS")
    await expect(
      actor.mutation(api.users.syncCurrent, {
        displayName: "Avatar",
        avatarUrl: "https://images.example.test/avatar.png",
      }),
    ).resolves.toBeDefined()
  })

  it("leaves an unchanged profile unwritten and still applies stored Pro", async () => {
    const t = makeConvexTest()
    const player = t.withIdentity({ subject: "steady" })
    await player.mutation(api.users.syncCurrent, { displayName: "Steady", avatarUrl })
    const before = await storedUser(t, "steady")
    await t.run((ctx) =>
      ctx.db.insert("revenueCatCustomerStates", {
        appUserId: "steady",
        enabled: true,
        environment: "PRODUCTION",
        observedAt: 500,
        updatedAt: 500,
      }),
    )

    jest.setSystemTime(2_000)
    await player.mutation(api.users.syncCurrent, { displayName: "Steady", avatarUrl })
    expect(await storedUser(t, "steady")).toEqual(before)
    const entitlements = await t.run((ctx) =>
      ctx.db
        .query("userEntitlements")
        .withIndex("by_user", (q) => q.eq("userId", before!._id))
        .collect(),
    )
    expect(entitlements).toContainEqual(
      expect.objectContaining({ feature: "unlimited_decks", enabled: true }),
    )
  })

  it("writes a changed name or avatar", async () => {
    const t = makeConvexTest()
    const player = t.withIdentity({ subject: "changer" })
    await player.mutation(api.users.syncCurrent, { displayName: "Before", avatarUrl })

    jest.setSystemTime(2_000)
    await player.mutation(api.users.syncCurrent, { displayName: "After", avatarUrl })
    expect(await storedUser(t, "changer")).toMatchObject({ displayName: "After", updatedAt: 2_000 })

    jest.setSystemTime(3_000)
    await player.mutation(api.users.syncCurrent, { displayName: "After" })
    const user = await storedUser(t, "changer")
    expect(user?.avatarUrl).toBeUndefined()
    expect(user?.updatedAt).toBe(3_000)
  })

  it("rejects an unchanged sync while account deletion is in progress", async () => {
    const t = makeConvexTest()
    const player = t.withIdentity({ subject: "leaving" })
    await player.mutation(api.users.syncCurrent, { displayName: "Leaving" })
    await t.run((ctx) =>
      ctx.db.insert("accountDeletionRequests", {
        clerkUserId: "leaving",
        status: "processing",
        attempts: 0,
        requestedAt: 1_000,
        updatedAt: 1_000,
      }),
    )
    await expect(
      player.mutation(api.users.syncCurrent, { displayName: "Leaving" }),
    ).rejects.toThrow("Account deletion is in progress")
  })
})

describe("users.ensureUsername and users.setUsername", () => {
  const previousClerkSecret = process.env.CLERK_SECRET_KEY

  beforeAll(() => {
    process.env.CLERK_SECRET_KEY = "sk_test_username_actions"
  })
  afterAll(() => {
    if (previousClerkSecret === undefined) delete process.env.CLERK_SECRET_KEY
    else process.env.CLERK_SECRET_KEY = previousClerkSecret
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("auto-assigns a clean username, retries collisions, and persists it in Convex", async () => {
    const t = makeConvexTest()
    const clerkStore: Record<string, string | null> = { oauth_user: null }
    let patchCalls = 0
    jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
      if (init?.method === "PATCH") {
        patchCalls += 1
        const body = JSON.parse(String(init.body)) as { username: string }
        if (patchCalls === 1) {
          return new Response(
            JSON.stringify({ errors: [{ code: "form_identifier_exists", message: "taken" }] }),
            { status: 422, headers: { "Content-Type": "application/json" } },
          )
        }
        clerkStore[clerkUserId] = body.username
        return new Response(JSON.stringify({ id: clerkUserId, username: body.username }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ id: clerkUserId, username: clerkStore[clerkUserId] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    const actor = t.withIdentity({ subject: "oauth_user" })
    const result = await actor.action(api.users.ensureUsername, {})
    expect(result.status).toBe("assigned")
    if (result.status === "assigned") {
      expect(result.username).toMatch(/^[a-z]+-[a-z]+-\d{2}$/)
      const saved = await storedUser(t, "oauth_user")
      expect(saved?.username).toBe(result.username)
      expect(saved?.usernameWriteLock).toBeUndefined()
    }
    expect(patchCalls).toBe(2)

    const second = await actor.action(api.users.ensureUsername, {})
    expect(second).toEqual(result)
    expect(patchCalls).toBe(2)
  })

  it("never overwrites an existing Clerk username when ensureUsername runs", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") throw new Error("PATCH should not be called")
      const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
      return new Response(JSON.stringify({ id: clerkUserId, username: "already-chosen" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    const actor = t.withIdentity({ subject: "existing_clerk" })
    const result = await actor.action(api.users.ensureUsername, {})
    expect(result).toEqual({ status: "assigned", username: "already-chosen" })
    expect(await storedUser(t, "existing_clerk")).toMatchObject({ username: "already-chosen" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("serializes concurrent auto-assign and manual save across two clients so manual always wins", async () => {
    const t = makeConvexTest()
    const writeOrder: string[] = []
    let releaseAutoPatch!: () => void
    const autoPatchStarted = new Promise<void>((resolve) => {
      jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as { username: string }
          writeOrder.push(body.username)
          if (writeOrder.length === 1) {
            resolve()
            await new Promise<void>((done) => {
              releaseAutoPatch = done
            })
          }
          return new Response(JSON.stringify({ id: clerkUserId, username: body.username }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        }
        return new Response(JSON.stringify({ id: clerkUserId, username: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      })
    })

    const clientA = t.withIdentity({ subject: "two_device_user" })
    const clientB = t.withIdentity({ subject: "two_device_user" })
    const autoPromise = clientA.action(api.users.ensureUsername, {})
    await autoPatchStarted
    const manualPromise = clientB.action(api.users.setUsername, { username: "chosen-by-b" })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(writeOrder).toHaveLength(1)

    releaseAutoPatch()
    const [autoResult, manualResult] = await Promise.all([autoPromise, manualPromise])
    expect(autoResult.status).toBe("assigned")
    expect(manualResult).toEqual({ status: "saved", username: "chosen-by-b" })
    expect(writeOrder).toHaveLength(2)
    expect(writeOrder[1]).toBe("chosen-by-b")
    expect(await storedUser(t, "two_device_user")).toMatchObject({ username: "chosen-by-b" })
  })

  it("rejects moderated, taken, disabled, and unauthenticated username actions", async () => {
    const t = makeConvexTest()
    await expect(t.action(api.users.ensureUsername, {})).rejects.toThrow("Authentication required")
    await expect(t.action(api.users.setUsername, { username: "valid-name" })).rejects.toThrow(
      "Authentication required",
    )

    const actor = t.withIdentity({ subject: "checked_user" })
    await expect(actor.action(api.users.setUsername, { username: "sh1t-lord" })).resolves.toEqual({
      status: "not_allowed",
    })

    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ errors: [{ code: "form_identifier_exists", message: "taken" }] }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        ),
      )
    await expect(
      actor.action(api.users.setUsername, { username: "taken-handle" }),
    ).resolves.toEqual({ status: "taken" })

    jest.spyOn(global, "fetch").mockImplementation(async (_input, init) => {
      if (init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            errors: [{ code: "form_param_unknown", message: "username is not a valid parameter" }],
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        )
      }
      return new Response(JSON.stringify({ id: "checked_user", username: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })
    await expect(actor.action(api.users.ensureUsername, {})).resolves.toEqual({
      status: "disabled",
    })
  })

  it("rejects mismatched expectedClerkUserId before touching Clerk", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch")
    const accountB = t.withIdentity({ subject: "account_b" })

    await expect(
      accountB.action(api.users.ensureUsername, { expectedClerkUserId: "account_a" }),
    ).resolves.toEqual({ status: "wrong_account" })
    await expect(
      accountB.action(api.users.setUsername, {
        username: "account-a-name",
        expectedClerkUserId: "account_a",
      }),
    ).resolves.toEqual({ status: "wrong_account" })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("ignores delayed older webhooks after setUsername commits a newer rename", async () => {
    const t = makeConvexTest()
    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "webhook_user", username: "chosen-handle", updated_at: 2_000 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
    const actor = t.withIdentity({ subject: "webhook_user" })
    await expect(
      actor.action(api.users.setUsername, {
        username: "chosen-handle",
        expectedClerkUserId: "webhook_user",
      }),
    ).resolves.toEqual({ status: "saved", username: "chosen-handle" })

    await t.mutation(internal.users.syncFromClerk, {
      clerkUserId: "webhook_user",
      displayName: "auto-otter-01",
      username: "auto-otter-01",
      clerkUpdatedAt: 1_000,
    })
    expect(await storedUser(t, "webhook_user")).toMatchObject({ username: "chosen-handle" })
  })

  it("releases the lease without applying a Clerk response older than the stored Clerk timestamp", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.users.syncFromClerk, {
      clerkUserId: "newer_webhook_user",
      displayName: "newer-handle",
      username: "newer-handle",
      clerkUpdatedAt: 5_000,
    })
    const started = await t.mutation(internal.users.beginUsernameWrite, {
      clerkUserId: "newer_webhook_user",
      kind: "manual",
      token: "older-patch-token",
      ttlMs: 10_000,
    })
    expect(started.status).toBe("acquired")

    await expect(
      t.mutation(internal.users.finishUsernameWrite, {
        clerkUserId: "newer_webhook_user",
        token: "older-patch-token",
        username: "older-handle",
        clerkUpdatedAt: 4_000,
      }),
    ).resolves.toBe(false)
    const saved = await storedUser(t, "newer_webhook_user")
    expect(saved?.username).toBe("newer-handle")
    expect(saved?.clerkUpdatedAt).toBe(5_000)
    expect(saved?.usernameWriteLock).toBeUndefined()

    const sameStarted = await t.mutation(internal.users.beginUsernameWrite, {
      clerkUserId: "newer_webhook_user",
      kind: "manual",
      token: "same-handle-token",
      ttlMs: 10_000,
    })
    expect(sameStarted.status).toBe("acquired")
    await expect(
      t.mutation(internal.users.finishUsernameWrite, {
        clerkUserId: "newer_webhook_user",
        token: "same-handle-token",
        username: "newer-handle",
        clerkUpdatedAt: 4_500,
      }),
    ).resolves.toBe(true)
    const afterSame = await storedUser(t, "newer_webhook_user")
    expect(afterSame?.username).toBe("newer-handle")
    expect(afterSame?.clerkUpdatedAt).toBe(5_000)
    expect(afterSame?.usernameWriteLock).toBeUndefined()
  })

  it("reconciles a reused handle when Convex still lists the former holder", async () => {
    jest.useFakeTimers()
    try {
      const t = makeConvexTest()
      await t.mutation(internal.users.syncFromClerk, {
        clerkUserId: "former_holder",
        displayName: "shared-handle",
        username: "shared-handle",
      })
      const clerkProfiles: Record<string, string> = {
        former_holder: "renamed-holder",
        new_claimant: "shared-handle",
      }
      jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as { username: string }
          clerkProfiles[clerkUserId] = body.username
          return new Response(
            JSON.stringify({ id: clerkUserId, username: body.username, updated_at: 2_000 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )
        }
        return new Response(
          JSON.stringify({
            id: clerkUserId,
            username: clerkProfiles[clerkUserId] ?? null,
            updated_at: 2_000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      })

      const claimant = t.withIdentity({ subject: "new_claimant" })
      await expect(
        claimant.action(api.users.setUsername, {
          username: "shared-handle",
          expectedClerkUserId: "new_claimant",
        }),
      ).resolves.toEqual({ status: "saved", username: "shared-handle" })

      await settle(t)
      expect(await storedUser(t, "former_holder")).toMatchObject({ username: "renamed-holder" })
      expect(await storedUser(t, "new_claimant")).toMatchObject({ username: "shared-handle" })
    } finally {
      jest.clearAllTimers()
      jest.useRealTimers()
    }
  })

  it("retries former-holder refresh after a transient 503 and reconciles chained conflicts", async () => {
    jest.useFakeTimers()
    try {
      const t = makeConvexTest()
      await t.mutation(internal.users.syncFromClerk, {
        clerkUserId: "user_a",
        displayName: "handle-a",
        username: "handle-a",
        clerkUpdatedAt: 1_000,
      })
      await t.mutation(internal.users.syncFromClerk, {
        clerkUserId: "user_c",
        displayName: "handle-b",
        username: "handle-b",
        clerkUpdatedAt: 1_000,
      })

      const clerkProfiles: Record<string, string> = {
        user_a: "handle-b",
        user_b: "handle-a",
        user_c: "handle-c",
      }
      let userAGets = 0
      let userBGets = 0
      let userCGets = 0
      jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as { username: string }
          clerkProfiles[clerkUserId] = body.username
          return new Response(
            JSON.stringify({ id: clerkUserId, username: body.username, updated_at: 3_000 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )
        }
        if (clerkUserId === "user_a" && userAGets === 0) {
          userAGets += 1
          return new Response("service unavailable", { status: 503 })
        }
        if (clerkUserId === "user_b" && userBGets === 0) {
          userBGets += 1
          return new Response("service unavailable", { status: 503 })
        }
        if (clerkUserId === "user_c" && userCGets === 0) {
          userCGets += 1
          return new Response("{truncated", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        }
        userAGets += clerkUserId === "user_a" ? 1 : 0
        userBGets += clerkUserId === "user_b" ? 1 : 0
        userCGets += clerkUserId === "user_c" ? 1 : 0
        return new Response(
          JSON.stringify({
            id: clerkUserId,
            username: clerkProfiles[clerkUserId] ?? null,
            updated_at: 3_000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      })

      const actorB = t.withIdentity({ subject: "user_b" })
      await expect(
        actorB.action(api.users.setUsername, {
          username: "handle-a",
          expectedClerkUserId: "user_b",
        }),
      ).resolves.toEqual({ status: "saved", username: "handle-a" })

      await settle(t)
      expect(await storedUser(t, "user_c")).toMatchObject({ username: "handle-c" })
      expect(await storedUser(t, "user_a")).toMatchObject({ username: "handle-b" })
      expect(await storedUser(t, "user_b")).toMatchObject({ username: "handle-a" })
    } finally {
      jest.clearAllTimers()
      jest.useRealTimers()
    }
  })

  it("applies a newer Clerk timestamp even if a display-name sync updated updatedAt mid-fetch", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.users.syncFromClerk, {
      clerkUserId: "display_sync_user",
      displayName: "Old Name",
      username: "old-handle",
      clerkUpdatedAt: 1_000,
    })
    const fetchStartedAt = Date.now()
    const actor = t.withIdentity({ subject: "display_sync_user" })
    await actor.mutation(api.users.syncCurrent, { displayName: "New Display Name" })
    const afterDisplaySync = await storedUser(t, "display_sync_user")
    expect(afterDisplaySync!.updatedAt).toBeGreaterThanOrEqual(fetchStartedAt)

    await t.mutation(internal.users.applyClerkUsername, {
      clerkUserId: "display_sync_user",
      username: "new-handle",
      fetchStartedAt: fetchStartedAt - 1,
      clerkUpdatedAt: 2_000,
    })
    expect(await storedUser(t, "display_sync_user")).toMatchObject({
      username: "new-handle",
      clerkUpdatedAt: 2_000,
    })
  })

  it("re-checks Clerk before collision retries so a handle chosen during a collision is preserved", async () => {
    const t = makeConvexTest()
    let clerkUsername: string | null = null
    let patchCalls = 0
    jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const clerkUserId = decodeURIComponent(String(input).split("/").pop() ?? "")
      if (init?.method === "PATCH") {
        patchCalls += 1
        clerkUsername = "chosen-during-collision"
        return new Response(
          JSON.stringify({ errors: [{ code: "form_identifier_exists", message: "taken" }] }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify({ id: clerkUserId, username: clerkUsername, updated_at: 3_000 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    const actor = t.withIdentity({ subject: "retry_recheck_user" })
    await expect(
      actor.action(api.users.ensureUsername, { expectedClerkUserId: "retry_recheck_user" }),
    ).resolves.toEqual({ status: "assigned", username: "chosen-during-collision" })
    expect(patchCalls).toBe(1)
    expect(await storedUser(t, "retry_recheck_user")).toMatchObject({
      username: "chosen-during-collision",
    })
  })

  it("refuses to commit a username when the lease token expired or was replaced", async () => {
    const t = makeConvexTest()
    const started = await t.mutation(internal.users.beginUsernameWrite, {
      clerkUserId: "expired_lease_user",
      kind: "auto",
      token: "old-token",
      ttlMs: 1_000,
    })
    expect(started.status).toBe("acquired")
    const user = await storedUser(t, "expired_lease_user")
    await t.run((ctx) =>
      ctx.db.patch(user!._id, {
        usernameWriteLock: { token: "old-token", expiresAt: Date.now() - 1 },
      }),
    )
    await expect(
      t.mutation(internal.users.finishUsernameWrite, {
        clerkUserId: "expired_lease_user",
        token: "old-token",
        username: "stale-auto-01",
      }),
    ).resolves.toBe(false)
    expect((await storedUser(t, "expired_lease_user"))?.username).toBeUndefined()

    await t.run((ctx) =>
      ctx.db.patch(user!._id, {
        usernameWriteLock: { token: "newer-token", expiresAt: Date.now() + 10_000 },
      }),
    )
    await expect(
      t.mutation(internal.users.finishUsernameWrite, {
        clerkUserId: "expired_lease_user",
        token: "old-token",
        username: "stale-auto-02",
      }),
    ).resolves.toBe(false)
    const afterReplacement = await storedUser(t, "expired_lease_user")
    expect(afterReplacement?.username).toBeUndefined()
    expect(afterReplacement?.usernameWriteLock?.token).toBe("newer-token")
  })

  it("returns unavailable when CLERK_SECRET_KEY is not configured", async () => {
    const saved = process.env.CLERK_SECRET_KEY
    delete process.env.CLERK_SECRET_KEY
    try {
      const t = makeConvexTest()
      const actor = t.withIdentity({ subject: "local_dev_user" })
      await expect(actor.action(api.users.ensureUsername, {})).resolves.toEqual({
        status: "unavailable",
      })
      await expect(
        actor.action(api.users.setUsername, { username: "local-handle" }),
      ).resolves.toEqual({ status: "unavailable" })
    } finally {
      process.env.CLERK_SECRET_KEY = saved
    }
  })
})
