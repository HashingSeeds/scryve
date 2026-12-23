import { makeConvexTest, type ConvexTestHarness } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import {
  ACCOUNT_DELETION_IMPORT_RECEIPT_BATCH_SIZE,
  ACCOUNT_DELETION_PULL_LIST_BATCH_SIZE,
} from "./lib/pullLists"

const inviteToken = "d".repeat(43)
const STALLED_MS = 16 * 60 * 1000

async function scheduledClerkDeletions(t: ConvexTestHarness) {
  const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
  return scheduled.filter(
    (job) => job.name.includes("deleteClerkIdentity") && job.state.kind === "pending",
  )
}

async function requestIdentityDeletion(t: ConvexTestHarness, clerkUserId: string) {
  return await t
    .withIdentity({ subject: clerkUserId })
    .mutation(api.accountDeletion.requestCurrentAccountDeletion, { confirmation: "DELETE" })
}

describe("account deletion", () => {
  const previousClerkSecret = process.env.CLERK_SECRET_KEY

  beforeAll(() => {
    process.env.CLERK_SECRET_KEY = "sk_test_account_deletion"
  })
  afterAll(() => {
    if (previousClerkSecret === undefined) delete process.env.CLERK_SECRET_KEY
    else process.env.CLERK_SECRET_KEY = previousClerkSecret
  })
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it("unlinks one account while preserving anonymized history for the other player", async () => {
    const t = makeConvexTest()
    const host = t.withIdentity({ subject: "deleting-host" })
    const otherPlayer = t.withIdentity({ subject: "remaining-player" })
    await host.mutation(api.users.syncCurrent, {
      displayName: "Alice",
      avatarUrl: "https://images.example.test/alice.png",
    })
    await otherPlayer.mutation(api.users.syncCurrent, { displayName: "Bob" })
    await host.mutation(api.games.createLobby, {
      publicId: "deletion-game-123456",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      inviteToken,
      manualCodeCandidates: ["DEL234"],
      hostDisplayName: "Alice",
      hostColor: "#7C3AED",
      deviceId: "device-alice-001",
    })
    await otherPlayer.mutation(api.games.claimSeat, {
      token: inviteToken,
      displayName: "Bob",
      color: "#2563EB",
      deviceId: "device-bob-0001",
    })
    await host.mutation(api.games.startGame, { publicId: "deletion-game-123456" })
    const projection = await host.query(api.games.lobbyProjection, {
      publicId: "deletion-game-123456",
      deviceId: "device-alice-001",
    })
    const alice = projection.players.find((player) => player.controlledByMe)!
    await host.mutation(api.games.changeLife, {
      publicId: "deletion-game-123456",
      playerId: alice.playerId,
      operationId: "deletion-operation-0001",
      delta: -5,
      deviceId: "device-alice-001",
      clientCreatedAt: 1_700_000_000_000,
    })
    await host.mutation(api.games.finishGame, { publicId: "deletion-game-123456" })

    const request = await host.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    await t.mutation(internal.accountDeletion.processMemberships, {
      requestId: request.requestId,
    })
    await t.mutation(internal.accountDeletion.processMemberships, {
      requestId: request.requestId,
    })
    await t.mutation(internal.accountDeletion.processEvents, { requestId: request.requestId })
    await t.mutation(internal.accountDeletion.processEvents, { requestId: request.requestId })
    await t.mutation(internal.accountDeletion.finalizeAppData, { requestId: request.requestId })

    const databaseState = await t.run(async (ctx) => ({
      users: await ctx.db.query("users").collect(),
      game: await ctx.db
        .query("games")
        .withIndex("by_public_id", (q) => q.eq("publicId", "deletion-game-123456"))
        .unique(),
      players: await ctx.db.query("gamePlayers").collect(),
      events: await ctx.db.query("gameEvents").collect(),
      summary: await ctx.db
        .query("gameSummaries")
        .withIndex("by_public_id", (q) => q.eq("publicId", "deletion-game-123456"))
        .unique(),
    }))
    expect(databaseState.users.map((user) => user.displayName)).toEqual(["Bob"])
    expect(databaseState.game?.hostUserId).toBeUndefined()
    const deletedPlayer = databaseState.players.find((player) => player.seat === 1)!
    const remainingPlayer = databaseState.players.find((player) => player.seat === 2)!
    expect(deletedPlayer).toMatchObject({
      displayName: "Deleted player",
      resumable: false,
    })
    expect(deletedPlayer.userId).toBeUndefined()
    expect(deletedPlayer.avatarUrl).toBeUndefined()
    expect(deletedPlayer.deviceId).toBeUndefined()
    expect(deletedPlayer.deletedAt).toEqual(expect.any(Number))
    expect(remainingPlayer.userId).toBeDefined()
    expect(databaseState.events[0]).toMatchObject({ playerId: deletedPlayer._id, delta: -5 })
    expect(databaseState.events[0].actorUserId).toBeUndefined()
    expect(databaseState.events[0].deviceId).toBeUndefined()
    expect(databaseState.summary?.players).toEqual([
      expect.objectContaining({
        playerId: deletedPlayer._id,
        displayName: "Deleted player",
        deletedAt: expect.any(Number),
        finalLife: 35,
      }),
      expect.objectContaining({
        playerId: remainingPlayer._id,
        displayName: "Player 2",
        finalLife: 40,
      }),
    ])

    const history = await otherPlayer.query(api.games.connectedHistory, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(history.page).toHaveLength(1)
    expect(history.page[0].players[0]).toMatchObject({ displayName: "Deleted player" })
    const summary = await otherPlayer.query(api.games.connectedSummary, {
      publicId: "deletion-game-123456",
    })
    expect(summary?.players[0]).toMatchObject({ displayName: "Deleted player" })
    await expect(
      host.query(api.games.connectedHistory, {
        paginationOpts: { cursor: null, numItems: 10 },
      }),
    ).rejects.toThrow("Account deletion is in progress")
  })

  it("anonymizes moderation-linked data in bounded, retryable phases", async () => {
    const t = makeConvexTest()
    const host = t.withIdentity({ subject: "moderation-deleting-host" })
    const now = 1_700_000_000_000
    const dismissedEvidence = {
      note: "private note",
      matchedTerms: ["term"],
      resolutionNote: "not substantiated",
      autoAction: "held_on_filter" as const,
      gameId: undefined,
    }
    const fixture = await t.run(async (ctx) => {
      const deletingUserId = await ctx.db.insert("users", {
        clerkUserId: "moderation-deleting-host",
        displayName: "Deleting player",
        username: "deleting-player",
        createdAt: now,
        updatedAt: now,
      })
      const remainingUserId = await ctx.db.insert("users", {
        clerkUserId: "moderation-remaining-player",
        displayName: "Remaining player",
        username: "remaining-player",
        createdAt: now,
        updatedAt: now,
      })
      const gameId = await ctx.db.insert("games", {
        publicId: "moderation-deletion-game",
        hostUserId: deletingUserId,
        mode: "connected",
        status: "active",
        playerCount: 2,
        startingLife: 40,
        ruleset: "commander",
        game: "mtg",
        system: "mtg",
        format: "commander",
        createdAt: now,
        updatedAt: now,
      })
      const deletingPlayerId = await ctx.db.insert("gamePlayers", {
        gameId,
        seat: 1,
        userId: deletingUserId,
        deviceId: "device-delete-01",
        displayName: "Deleting player",
        color: "#7C3AED",
        currentLife: 40,
        joinedAt: now,
      })
      const remainingPlayerId = await ctx.db.insert("gamePlayers", {
        gameId,
        seat: 2,
        userId: remainingUserId,
        deviceId: "device-remain-01",
        displayName: "Remaining player",
        color: "#2563EB",
        currentLife: 40,
        joinedAt: now,
      })
      for (let index = 0; index < 50; index += 1) {
        await ctx.db.insert("moderationReports", {
          reporterUserId: deletingUserId,
          reportedUserId: remainingUserId,
          reportedUsername: "remaining-player",
          reason: "other",
          status: "open",
          createdAt: now,
        })
      }
      const reporterReportId = await ctx.db.insert("moderationReports", {
        reporterUserId: deletingUserId,
        reportedUserId: remainingUserId,
        reportedUsername: "remaining-player",
        reason: "harassment",
        note: "keep this open evidence",
        status: "open",
        createdAt: now,
      })
      const dismissedReportId = await ctx.db.insert("moderationReports", {
        reporterUserId: remainingUserId,
        reportedUserId: deletingUserId,
        reportedUsername: "deleting-player",
        reason: "other",
        ...dismissedEvidence,
        status: "dismissed",
        resolvedAt: now + 1,
        createdAt: now,
      })
      const openTargetReportId = await ctx.db.insert("moderationReports", {
        reporterUserId: remainingUserId,
        reportedUserId: deletingUserId,
        reportedUsername: "deleting-player",
        reason: "harassment",
        note: "open evidence",
        status: "open",
        createdAt: now,
      })
      const upheldReportId = await ctx.db.insert("moderationReports", {
        reporterUserId: remainingUserId,
        reportedUserId: deletingUserId,
        reportedUsername: "deleting-player",
        reason: "impersonation",
        note: "bounded upheld evidence",
        matchedTerms: ["identity"],
        resolutionNote: "confirmed",
        status: "upheld",
        resolvedAt: now + 2,
        createdAt: now,
      })
      await ctx.db.insert("userBlocks", {
        blockerUserId: deletingUserId,
        blockedUserId: remainingUserId,
        createdAt: now,
      })
      await ctx.db.insert("userBlocks", {
        blockerUserId: remainingUserId,
        blockedUserId: deletingUserId,
        createdAt: now,
      })
      const actorClaimId = await ctx.db.insert("gameCommanderClaims", {
        gameId,
        operationId: "claim-actor-deletion",
        fromPlayerId: deletingPlayerId,
        toPlayerId: remainingPlayerId,
        delta: 3,
        status: "confirmed",
        actorUserId: deletingUserId,
        deviceId: "device-delete-01",
        clientCreatedAt: now,
        createdAt: now,
        resolvedAt: now + 3,
        resolvedByUserId: remainingUserId,
      })
      const resolverClaimId = await ctx.db.insert("gameCommanderClaims", {
        gameId,
        operationId: "claim-resolver-deletion",
        fromPlayerId: remainingPlayerId,
        toPlayerId: deletingPlayerId,
        delta: 4,
        status: "declined",
        actorUserId: remainingUserId,
        deviceId: "device-remain-01",
        clientCreatedAt: now,
        createdAt: now,
        resolvedAt: now + 4,
        resolvedByUserId: deletingUserId,
      })
      return {
        deletingUserId,
        remainingUserId,
        reporterReportId,
        dismissedReportId,
        upheldReportId,
        openTargetReportId,
        actorClaimId,
        resolverClaimId,
      }
    })

    const request = await host.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    await t.mutation(internal.accountDeletion.processModerationData, {
      requestId: request.requestId,
    })
    const remainingReporterLinks = await t.run(async (ctx) =>
      ctx.db
        .query("moderationReports")
        .withIndex("by_reporter_and_reported", (q) =>
          q.eq("reporterUserId", fixture.deletingUserId),
        )
        .take(51),
    )
    expect(remainingReporterLinks).toHaveLength(1)
    for (let phase = 0; phase < 7; phase += 1)
      await t.mutation(internal.accountDeletion.processModerationData, {
        requestId: request.requestId,
      })

    const beforeRetry = await t.run(async (ctx) => ({
      reports: await ctx.db.query("moderationReports").take(60),
      blocks: await ctx.db.query("userBlocks").take(10),
      claims: await ctx.db.query("gameCommanderClaims").take(10),
    }))
    await t.mutation(internal.accountDeletion.processModerationData, {
      requestId: request.requestId,
    })
    const afterRetry = await t.run(async (ctx) => ({
      reports: await ctx.db.query("moderationReports").take(60),
      blocks: await ctx.db.query("userBlocks").take(10),
      claims: await ctx.db.query("gameCommanderClaims").take(10),
    }))
    expect(afterRetry).toEqual(beforeRetry)

    const reports = [...beforeRetry.reports].sort((a, b) => a._id.localeCompare(b._id))
    const reporterReport = reports.find((report) => report._id === fixture.reporterReportId)!
    const dismissedReport = reports.find((report) => report._id === fixture.dismissedReportId)!
    const upheldReport = reports.find((report) => report._id === fixture.upheldReportId)!
    expect(reporterReport).toMatchObject({
      reportedUserId: fixture.remainingUserId,
      note: "keep this open evidence",
    })
    expect(reporterReport.reporterUserId).toBeUndefined()
    expect(dismissedReport).toMatchObject({
      reporterUserId: fixture.remainingUserId,
      reportedUsername: "(deleted account)",
      status: "dismissed",
      retentionExpiresAt: now + 1 + 90 * 24 * 60 * 60 * 1000,
    })
    expect(dismissedReport.reportedUserId).toBeUndefined()
    expect(dismissedReport.note).toBeUndefined()
    expect(dismissedReport.matchedTerms).toBeUndefined()
    expect(dismissedReport.resolutionNote).toBeUndefined()
    expect(dismissedReport.gameId).toBeUndefined()
    expect(dismissedReport.autoAction).toBeUndefined()
    const openTargetReport = reports.find((report) => report._id === fixture.openTargetReportId)!
    expect(openTargetReport).toMatchObject({
      reportedUsername: "(deleted account)",
      status: "open",
      note: "open evidence",
    })
    expect(openTargetReport.reportedUserId).toBeUndefined()
    expect(openTargetReport.retentionExpiresAt).toBeUndefined()
    expect(upheldReport).toMatchObject({
      reporterUserId: fixture.remainingUserId,
      reportedUsername: "(deleted account)",
      status: "upheld",
      retentionExpiresAt: now + 2 + 365 * 24 * 60 * 60 * 1000,
      note: "bounded upheld evidence",
      matchedTerms: ["identity"],
      resolutionNote: "confirmed",
    })
    expect(upheldReport.reportedUserId).toBeUndefined()
    expect(beforeRetry.blocks).toHaveLength(0)

    const actorClaim = beforeRetry.claims.find((claim) => claim._id === fixture.actorClaimId)!
    const resolverClaim = beforeRetry.claims.find((claim) => claim._id === fixture.resolverClaimId)!
    expect(actorClaim.actorUserId).toBeUndefined()
    expect(actorClaim.deviceId).toBeUndefined()
    expect(actorClaim.resolvedByUserId).toBe(fixture.remainingUserId)
    expect(resolverClaim.actorUserId).toBe(fixture.remainingUserId)
    expect(resolverClaim.deviceId).toBe("device-remain-01")
    expect(resolverClaim.resolvedByUserId).toBeUndefined()
  })

  it("deletes sync receipts in resumable owner-scoped batches before deleting decks", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "sync-deletion-owner" })
    const other = t.withIdentity({ subject: "sync-deletion-other" })
    await owner.mutation(api.users.syncCurrent, { displayName: "Sync Owner" })
    await other.mutation(api.users.syncCurrent, { displayName: "Other Owner" })
    const operation = {
      id: "11111111-1111-4111-8111-111111111111",
      operationId: "22222222-2222-4222-8222-222222222222",
      expectedRevision: 0,
      name: "Offline deck",
      format: "commander",
      game: "mtg",
      note: "Private note",
      deleted: false,
    }
    const saved = await owner.mutation(api.decks.syncWrite, operation)
    const otherSaved = await other.mutation(api.decks.syncWrite, operation)
    if ("status" in saved || "status" in otherSaved)
      throw new Error("expected successful sync write")
    await t.run(async (ctx) => {
      const deck = await ctx.db.get(saved.deckId)
      for (let index = 0; index < 50; index++)
        await ctx.db.insert("deckSyncReceipts", {
          ownerUserId: deck!.ownerUserId,
          operationId: `older-operation-${index}`,
          requestKey: "older accepted metadata",
          result: saved,
        })
    })
    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    const receiptCount = () =>
      t.run(async (ctx) => (await ctx.db.query("deckSyncReceipts").collect()).length)
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    expect(await receiptCount()).toBe(2)
    expect(await t.run((ctx) => ctx.db.get(saved.deckId))).not.toBeNull()
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    expect(await receiptCount()).toBe(1)
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    expect(await t.run((ctx) => ctx.db.get(saved.deckId))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(otherSaved.deckId))).not.toBeNull()
    await expect(other.mutation(api.decks.syncWrite, operation)).resolves.toEqual(otherSaved)
    await expect(owner.mutation(api.decks.syncWrite, operation)).rejects.toThrow(
      "Account deletion is in progress",
    )
  })

  it("deletes only the owner's synced collection and its head", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "collection-deletion-owner" })
    const other = t.withIdentity({ subject: "collection-deletion-other" })
    const ownerId = await owner.mutation(api.users.syncCurrent, { displayName: "Owner" })
    const otherId = await other.mutation(api.users.syncCurrent, { displayName: "Other" })
    await t.run(async (ctx) => {
      for (const ownerUserId of [ownerId, otherId]) {
        await ctx.db.insert("syncHeads", { ownerUserId, revision: 1, liveRecords: 1 })
        await ctx.db.insert("syncRecords", {
          type: "binder",
          id: "binder-1",
          kind: "binder",
          name: "Binder",
          createdAt: 1,
          updatedAt: 1,
          ownerUserId,
          revision: 1,
        })
      }
    })
    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    const owners = (table: "syncHeads" | "syncRecords") =>
      t.run(async (ctx) => (await ctx.db.query(table).collect()).map((row) => row.ownerUserId))
    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await owners("syncRecords")).toEqual([otherId])
    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await owners("syncHeads")).toEqual([otherId])
  })

  it("deletes the suggestions a player sent and the ones on their decks", async () => {
    const t = makeConvexTest()
    const [owner, other, bystander] = await Promise.all(
      ["suggest-delete-owner", "suggest-delete-other", "suggest-delete-bystander"].map(
        async (subject) => {
          const actor = t.withIdentity({ subject })
          await actor.mutation(api.users.syncCurrent, { displayName: subject })
          return actor
        },
      ),
    )
    const card = {
      oracleId: "11111111-1111-1111-1111-111111111111",
      scryfallId: "22222222-2222-2222-2222-222222222222",
      name: "Sol Ring",
      quantity: 1,
      section: "main",
      board: "main" as const,
    }
    const shareDeck = async (actor: typeof owner) => {
      const deckId = await actor.mutation(api.decks.importResolved, {
        name: "Deck",
        format: "commander",
        cards: [card],
      })
      return (await actor.mutation(api.decks.share, { deckId, mode: "suggest" })).token
    }
    const ownerToken = await shareDeck(owner)
    const otherToken = await shareDeck(other)
    await other.mutation(api.deckSuggestions.submit, {
      token: ownerToken,
      fingerprint: (await other.query(api.decks.shared, { token: ownerToken }))!.fingerprint,
      cards: [card],
    })
    await owner.mutation(api.deckSuggestions.submit, {
      token: otherToken,
      fingerprint: (await owner.query(api.decks.shared, { token: otherToken }))!.fingerprint,
      cards: [card],
    })
    await bystander.mutation(api.deckSuggestions.submit, {
      token: otherToken,
      fingerprint: (await bystander.query(api.decks.shared, { token: otherToken }))!.fingerprint,
      cards: [card],
    })
    const bystanderId = await t.run(
      async (ctx) => (await ctx.db.query("deckSuggestions").collect()).at(-1)!.fromUserId,
    )

    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    for (let step = 0; step < 6; step++) {
      await t.mutation(internal.accountDeletion.processUserLinkedData, {
        requestId: request.requestId,
      })
      await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    }

    const left = await t.run((ctx) => ctx.db.query("deckSuggestions").collect())
    expect(left.map((row) => row.fromUserId)).toEqual([bystanderId])
  })

  it("deletes version sync receipts before the metadata receipts they mirror", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "version-receipt-deletion-owner" })
    await owner.mutation(api.users.syncCurrent, { displayName: "Version Receipt Owner" })
    const saved = await owner.mutation(api.decks.syncWrite, {
      id: "11111111-1111-4111-8111-111111111111",
      operationId: "22222222-2222-4222-8222-222222222222",
      expectedRevision: 0,
      name: "Offline deck",
      format: "commander",
      game: "mtg",
      note: "",
      deleted: false,
    })
    if ("status" in saved) throw new Error("expected successful sync write")
    const deckId = saved.deckId
    const versionId = await owner.mutation(api.decks.saveVersion, {
      deckId,
      cards: [],
    })
    await owner.mutation(api.decks.syncVersionWrite, {
      deckId,
      versionId,
      operationId: "33333333-3333-4333-8333-333333333333",
      expectedRevision: 1,
      cards: [],
    })
    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    expect(
      await t.run(async (ctx) => (await ctx.db.query("deckVersionSyncReceipts").collect()).length),
    ).toBe(1)
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    expect(
      await t.run(async (ctx) => (await ctx.db.query("deckVersionSyncReceipts").collect()).length),
    ).toBe(0)
    expect(await t.run((ctx) => ctx.db.get(deckId))).not.toBeNull()
    await t.mutation(internal.accountDeletion.processDecks, { requestId: request.requestId })
    expect(
      await t.run(async (ctx) => (await ctx.db.query("deckSyncReceipts").collect()).length),
    ).toBe(0)
    expect(await t.run((ctx) => ctx.db.get(deckId))).not.toBeNull()
  })

  it("accepts deletion for a Clerk identity that has no Scryve projection", async () => {
    const t = makeConvexTest()
    const clerkUserId = "clerk-only-user"
    const actor = t.withIdentity({ subject: clerkUserId })
    await t.run((ctx) =>
      ctx.db.insert("revenueCatCustomerStates", {
        appUserId: clerkUserId,
        enabled: true,
        environment: "PRODUCTION",
        observedAt: 1,
        updatedAt: 1,
      }),
    )
    const result = await actor.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    expect(result.status).toBe("identity_pending")
    expect(result.receiptToken).toMatch(/^[0-9a-f]{64}$/)
    await expect(
      actor.query(api.accountDeletion.currentAccountDeletion, {}),
    ).resolves.toMatchObject({
      status: "identity_pending",
      receiptToken: result.receiptToken,
    })
    await t.mutation(internal.accountDeletion.complete, { requestId: result.requestId })

    expect(await t.run((ctx) => ctx.db.query("revenueCatCustomerStates").collect())).toEqual([])
    await expect(
      t.query(api.accountDeletion.deletionReceipt, { receiptToken: result.receiptToken }),
    ).resolves.toMatchObject({ status: "completed" })
  })

  it("ignores delayed profile webhooks during and after deletion, including retries", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "delayed-webhook-owner" })
    const profile = {
      clerkUserId: "delayed-webhook-owner",
      username: "original-player",
      displayName: "Original player",
    }
    const userId = await t.mutation(internal.users.syncFromClerk, profile)
    const request = await actor.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    const delayedProfile = { ...profile, displayName: "Delayed profile" }
    expect(await t.mutation(internal.users.syncFromClerk, delayedProfile)).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(userId!))).toMatchObject({
      displayName: "Original player",
    })

    await t.mutation(internal.accountDeletion.finalizeAppData, { requestId: request.requestId })
    expect(await t.mutation(internal.users.syncFromClerk, delayedProfile)).toBeNull()
    await t.mutation(internal.accountDeletion.complete, { requestId: request.requestId })
    await t.mutation(internal.accountDeletion.complete, { requestId: request.requestId })
    expect(await t.mutation(internal.users.syncFromClerk, delayedProfile)).toBeNull()
    await expect(
      actor.mutation(api.users.syncCurrent, { displayName: "Unexpired session" }),
    ).rejects.toThrow("Account deletion is in progress")
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toEqual([])
    expect(
      await t.query(api.accountDeletion.deletionReceipt, {
        receiptToken: request.receiptToken,
      }),
    ).toMatchObject({ status: "completed" })

    expect(
      await t.mutation(internal.users.syncFromClerk, {
        ...profile,
        clerkUserId: "replacement-account",
      }),
    ).not.toBeNull()
  })

  it.each([false, true])("recreates a suppression receipt (dangling ID: %s)", async (dangling) => {
    const t = makeConvexTest()
    const clerkUserId = "legacy-deleted-account"
    const actor = t.withIdentity({ subject: clerkUserId })
    const receiptId = dangling
      ? await t.run(async (ctx) => {
          const id = await ctx.db.insert("accountDeletionReceipts", {
            token: "removed-receipt",
            status: "identity_pending",
            requestedAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          })
          await ctx.db.delete(id)
          return id
        })
      : undefined
    const requestId = await t.run((ctx) =>
      ctx.db.insert("accountDeletionRequests", {
        clerkUserId,
        receiptId,
        status: "identity_pending",
        attempts: 0,
        requestedAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      }),
    )

    await t.mutation(internal.accountDeletion.complete, { requestId })
    const receipts = await t.run((ctx) => ctx.db.query("accountDeletionReceipts").collect())
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({
      status: "completed",
      deletedIdentityHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      requestedAt: 1_700_000_000_000,
    })
    expect(await t.run((ctx) => ctx.db.get(requestId))).toBeNull()
    expect(
      await t.mutation(internal.users.syncFromClerk, {
        clerkUserId,
        username: "legacy-player",
        displayName: "Legacy player",
      }),
    ).toBeNull()
    await expect(
      actor.mutation(api.users.syncCurrent, { displayName: "Unexpired session" }),
    ).rejects.toThrow("Account deletion is in progress")
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toEqual([])
  })

  it("keeps a completion receipt without raw identifiers readable after identity removal", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "receipt-owner" })
    const request = await actor.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })

    expect(
      await t.query(api.accountDeletion.deletionReceipt, {
        receiptToken: "0".repeat(64),
      }),
    ).toBeNull()
    await t.mutation(internal.accountDeletion.complete, { requestId: request.requestId })

    const receipt = await t.query(api.accountDeletion.deletionReceipt, {
      receiptToken: request.receiptToken,
    })
    expect(receipt).toMatchObject({ status: "completed", canRetry: false })
    expect(receipt).not.toHaveProperty("clerkUserId")
    expect(receipt).not.toHaveProperty("lastError")
    expect(await t.run((ctx) => ctx.db.get(request.requestId))).toBeNull()

    const storedReceipt = await t.run((ctx) =>
      ctx.db
        .query("accountDeletionReceipts")
        .withIndex("by_token", (q) => q.eq("token", request.receiptToken))
        .unique(),
    )
    expect(storedReceipt).not.toHaveProperty("clerkUserId")
    expect(storedReceipt).not.toHaveProperty("requestId")
  })

  it("publishes a safe failure receipt without the provider error", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "failed-receipt-owner" })
    const request = await actor.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    for (let attempt = 0; attempt < 8; attempt += 1)
      await t.mutation(internal.accountDeletion.recordIdentityFailure, {
        requestId: request.requestId,
        message: "Clerk response included private diagnostics",
      })

    const receipt = await t.query(api.accountDeletion.deletionReceipt, {
      receiptToken: request.receiptToken,
    })
    expect(receipt).toMatchObject({ status: "failed", canRetry: true })
    expect(receipt).not.toHaveProperty("lastError")
    expect(JSON.stringify(receipt)).not.toContain("Clerk")
  })

  it("gives up on a hung Clerk call and schedules a retry", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    const timeoutSpy = jest.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(10))
    jest
      .spyOn(global, "fetch")
      .mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
          ),
      )
    try {
      const t = makeConvexTest()
      const { requestId } = await requestIdentityDeletion(t, "hung-clerk-user")
      await t.action(internal.accountDeletionActions.deleteClerkIdentity, { requestId })

      expect(timeoutSpy).toHaveBeenCalledWith(10_000)
      expect(await t.run((ctx) => ctx.db.get(requestId))).toMatchObject({
        status: "identity_pending",
        attempts: 1,
      })
      expect((await scheduledClerkDeletions(t)).some((job) => job.scheduledTime > Date.now())).toBe(
        true,
      )
    } finally {
      jest.restoreAllMocks()
    }
  })

  it("completes when Clerk already deleted the identity", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 404 }))
    try {
      const t = makeConvexTest()
      const { requestId, receiptToken } = await requestIdentityDeletion(t, "already-gone-user")
      await t.action(internal.accountDeletionActions.deleteClerkIdentity, { requestId })

      expect(await t.run((ctx) => ctx.db.get(requestId))).toBeNull()
      await expect(
        t.query(api.accountDeletion.deletionReceipt, { receiptToken }),
      ).resolves.toMatchObject({ status: "completed" })
    } finally {
      jest.restoreAllMocks()
    }
  })

  it("restarts a stalled Clerk step when asked again, but not a fresh one", async () => {
    const t = makeConvexTest()
    const { requestId } = await requestIdentityDeletion(t, "stalled-identity-user")
    await requestIdentityDeletion(t, "stalled-identity-user")
    expect(await scheduledClerkDeletions(t)).toHaveLength(1)

    await t.run((ctx) =>
      ctx.db.patch(requestId, { attempts: 3, updatedAt: Date.now() - STALLED_MS }),
    )
    const restarted = await requestIdentityDeletion(t, "stalled-identity-user")

    expect(restarted.status).toBe("identity_pending")
    expect(await scheduledClerkDeletions(t)).toHaveLength(2)
    expect(await t.run((ctx) => ctx.db.get(requestId))).toMatchObject({
      attempts: 0,
      updatedAt: Date.now(),
    })
  })

  it("sweeps stalled Clerk steps and leaves fresh and failed requests alone", async () => {
    const t = makeConvexTest()
    const stalled = await requestIdentityDeletion(t, "swept-stalled-user")
    const fresh = await requestIdentityDeletion(t, "swept-fresh-user")
    const failed = await requestIdentityDeletion(t, "swept-failed-user")
    await t.run(async (ctx) => {
      await ctx.db.patch(stalled.requestId, { updatedAt: Date.now() - STALLED_MS })
      await ctx.db.patch(failed.requestId, {
        status: "failed",
        updatedAt: Date.now() - STALLED_MS,
      })
    })

    await t.mutation(internal.accountDeletion.restartStalledIdentityDeletions, {})

    const scheduled = await scheduledClerkDeletions(t)
    expect(scheduled.filter((job) => job.args[0].requestId === stalled.requestId)).toHaveLength(2)
    expect(scheduled.filter((job) => job.args[0].requestId === fresh.requestId)).toHaveLength(1)
    expect(scheduled.filter((job) => job.args[0].requestId === failed.requestId)).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.get(failed.requestId))).toMatchObject({ status: "failed" })
  })

  it("deletes only the owner's pull lists during account deletion", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "pull-list-deletion-owner" })
    const other = t.withIdentity({ subject: "pull-list-deletion-other" })
    await owner.mutation(api.users.syncCurrent, { displayName: "Owner" })
    await other.mutation(api.users.syncCurrent, { displayName: "Other" })

    const item = { id: "row-1", name: "Sol Ring", quantity: 1 }
    const ownerList = await owner.mutation(api.pullLists.create, {
      title: "Owner pull list",
      game: "mtg",
      items: [item],
    })
    const otherList = await other.mutation(api.pullLists.create, {
      title: "Other pull list",
      game: "mtg",
      items: [item],
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token: ownerList.token,
      mode: "match",
      itemId: "row-1",
      copy: { id: "owner-copy-1", name: "Sol Ring", finish: "foil" },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token: otherList.token,
      mode: "match",
      itemId: "row-1",
      copy: { id: "other-copy-1", name: "Sol Ring", finish: "foil" },
    })

    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })

    expect(await t.query(api.pullLists.resolveSharedLink, { token: ownerList.token })).toEqual({
      kind: "unavailable",
    })
    expect(
      await t.query(api.pullLists.resolveSharedLink, { token: otherList.token }),
    ).toMatchObject({
      kind: "pullList",
      pullList: {
        title: "Other pull list",
        items: [
          expect.objectContaining({
            copySummary: [expect.objectContaining({ count: 1, finish: "foil" })],
          }),
        ],
      },
    })
    expect(
      await t.run(async (ctx) => {
        const remaining = await ctx.db.query("pullListCopies").collect()
        return remaining.map((row) => row.copyId)
      }),
    ).toEqual(["other-copy-1"])
  })

  it("deletes owner pull lists in bounded batches", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "pull-list-batch-owner" })
    const other = t.withIdentity({ subject: "pull-list-batch-other" })
    const ownerId = await owner.mutation(api.users.syncCurrent, { displayName: "Batch Owner" })
    const otherId = await other.mutation(api.users.syncCurrent, { displayName: "Batch Other" })
    const totalOwnerLists = ACCOUNT_DELETION_PULL_LIST_BATCH_SIZE + 5

    await t.run(async (ctx) => {
      for (let index = 0; index < totalOwnerLists; index += 1) {
        await ctx.db.insert("pullLists", {
          ownerUserId: ownerId,
          token: `${String(index).padStart(3, "0")}${"b".repeat(40)}`,
          title: `Owner list ${index}`,
          game: "mtg",
          items: [{ id: "row-1", name: "Sol Ring", quantity: 1, pulled: 0 }],
          createdAt: index + 1,
          updatedAt: index + 1,
        })
      }
      await ctx.db.insert("pullLists", {
        ownerUserId: otherId,
        token: `999${"c".repeat(40)}`,
        title: "Other list",
        game: "mtg",
        items: [{ id: "row-1", name: "Sol Ring", quantity: 1, pulled: 0 }],
        createdAt: 1,
        updatedAt: 1,
      })
    })

    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    const ownerCount = () =>
      t.run(
        async (ctx) =>
          (
            await ctx.db
              .query("pullLists")
              .withIndex("by_owner", (q) => q.eq("ownerUserId", ownerId))
              .collect()
          ).length,
      )

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await ownerCount()).toBe(5)

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await ownerCount()).toBe(0)
    expect(
      await t.run(
        async (ctx) =>
          (
            await ctx.db
              .query("pullLists")
              .withIndex("by_owner", (q) => q.eq("ownerUserId", otherId))
              .collect()
          ).length,
      ),
    ).toBe(1)
  })

  it("deletes owner pull-list import receipts while preserving other users' receipts", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "pull-import-delete-owner" })
    const other = t.withIdentity({ subject: "pull-import-delete-other" })
    const ownerId = await owner.mutation(api.users.syncCurrent, { displayName: "Import Owner" })
    const otherId = await other.mutation(api.users.syncCurrent, { displayName: "Import Other" })

    const ownerList = await owner.mutation(api.pullLists.create, {
      title: "Owner import list",
      game: "mtg",
      items: [{ id: "row-1", name: "Sol Ring", quantity: 1 }],
    })
    const otherList = await other.mutation(api.pullLists.create, {
      title: "Other import list",
      game: "mtg",
      items: [{ id: "row-1", name: "Sol Ring", quantity: 1 }],
    })
    await t.mutation(api.pullLists.setPulled, {
      token: ownerList.token,
      itemId: "row-1",
      pulled: 1,
    })
    await t.mutation(api.pullLists.setPulled, {
      token: otherList.token,
      itemId: "row-1",
      pulled: 1,
    })
    await owner.mutation(api.pullLists.claimImport, {
      token: ownerList.token,
      operationId: "op-owner-1",
      requests: [{ itemId: "row-1", upToPulled: 1 }],
    })
    await other.mutation(api.pullLists.claimImport, {
      token: otherList.token,
      operationId: "op-other-1",
      requests: [{ itemId: "row-1", upToPulled: 1 }],
    })
    await t.run(async (ctx) => {
      await ctx.db.insert("pullListImportReceiptChunks", {
        ownerUserId: ownerId,
        token: ownerList.token,
        operationId: "op-owner-1",
        chunkIndex: 0,
        granted: [{ itemId: "row-1", quantity: 1 }],
        createdAt: 1,
      })
      await ctx.db.insert("pullListImportReceiptChunks", {
        ownerUserId: otherId,
        token: otherList.token,
        operationId: "op-other-1",
        chunkIndex: 0,
        granted: [{ itemId: "row-1", quantity: 1 }],
        createdAt: 2,
      })
    })

    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })

    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImports")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", ownerId))
          .collect(),
      ),
    ).toHaveLength(0)
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImports")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", otherId))
          .collect(),
      ),
    ).toHaveLength(1)

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImportReceipts")
          .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", ownerId))
          .collect(),
      ),
    ).toHaveLength(0)
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImportReceipts")
          .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", otherId))
          .collect(),
      ),
    ).toHaveLength(1)

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImportReceiptChunks")
          .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", ownerId))
          .collect(),
      ),
    ).toHaveLength(0)
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImportReceiptChunks")
          .withIndex("by_ownerUserId", (q) => q.eq("ownerUserId", otherId))
          .collect(),
      ),
    ).toHaveLength(1)
  })

  it("deletes owner pull-list import receipts in bounded batches", async () => {
    const t = makeConvexTest()
    const owner = t.withIdentity({ subject: "pull-import-batch-owner" })
    const other = t.withIdentity({ subject: "pull-import-batch-other" })
    const ownerId = await owner.mutation(api.users.syncCurrent, { displayName: "Batch Owner" })
    const otherId = await other.mutation(api.users.syncCurrent, { displayName: "Batch Other" })
    const totalReceipts = ACCOUNT_DELETION_IMPORT_RECEIPT_BATCH_SIZE + 3

    await t.run(async (ctx) => {
      for (let index = 0; index < totalReceipts; index += 1) {
        await ctx.db.insert("pullListImports", {
          ownerUserId: ownerId,
          token: `${String(index).padStart(3, "0")}${"e".repeat(40)}`,
          imported: [{ itemId: "row-1", quantity: 1 }],
          recentOps: [],
          updatedAt: index + 1,
        })
      }
      await ctx.db.insert("pullListImports", {
        ownerUserId: otherId,
        token: `999${"f".repeat(40)}`,
        imported: [{ itemId: "row-1", quantity: 1 }],
        recentOps: [],
        updatedAt: 1,
      })
    })

    const request = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    const ownerReceiptCount = () =>
      t.run(
        async (ctx) =>
          (
            await ctx.db
              .query("pullListImports")
              .withIndex("by_owner", (q) => q.eq("ownerUserId", ownerId))
              .collect()
          ).length,
      )

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await ownerReceiptCount()).toBe(3)

    await t.mutation(internal.accountDeletion.processUserLinkedData, {
      requestId: request.requestId,
    })
    expect(await ownerReceiptCount()).toBe(0)
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("pullListImports")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", otherId))
          .collect(),
      ),
    ).toHaveLength(1)
  })

  it("fails before changing data when Clerk deletion is not configured", async () => {
    delete process.env.CLERK_SECRET_KEY
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "configuration-check-user" })
    await actor.mutation(api.users.syncCurrent, { displayName: "Configured later" })
    await expect(
      actor.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
        confirmation: "DELETE",
      }),
    ).rejects.toThrow("temporarily unavailable")
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("accountDeletionRequests").collect())).toHaveLength(0)
    process.env.CLERK_SECRET_KEY = "sk_test_account_deletion"
  })
})
