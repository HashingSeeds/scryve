import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { deletedIdentityHash } from "./lib/auth"
import { readRevenueCatSnapshot } from "./lib/revenueCat"

const webhookAuth = "Bearer webhook-test"
const apiKey = "sk_test_revenuecat"

function subscriberResponse({
  enabled,
  vendor = false,
  store = false,
  observedAt,
  sandbox = false,
  expiresDate,
  gracePeriodExpiresDate = null,
  productIdentifier = "scryve_pro_monthly",
  vendorProductIdentifier = "vendor_monthly",
  storeProductIdentifier = "store_monthly",
  originalAppUserId,
}: {
  enabled: boolean
  vendor?: boolean
  store?: boolean
  observedAt: number
  sandbox?: boolean
  expiresDate?: string
  gracePeriodExpiresDate?: string | null
  productIdentifier?: string
  vendorProductIdentifier?: string
  storeProductIdentifier?: string
  originalAppUserId?: string
}) {
  const effectiveExpires = expiresDate ?? new Date(observedAt + 86_400_000).toISOString()
  const entitlements: Record<string, unknown> = {}
  const subscriptions: Record<string, unknown> = {}
  if (enabled) {
    entitlements["Count Pro"] = {
      expires_date: effectiveExpires,
      grace_period_expires_date: gracePeriodExpiresDate,
      product_identifier: productIdentifier,
    }
    subscriptions[productIdentifier] = { is_sandbox: sandbox }
  }
  if (vendor) {
    entitlements["Scryve Vendor"] = {
      expires_date: effectiveExpires,
      grace_period_expires_date: gracePeriodExpiresDate,
      product_identifier: vendorProductIdentifier,
    }
    subscriptions[vendorProductIdentifier] = { is_sandbox: sandbox }
  }
  if (store) {
    entitlements["Scryve Store"] = {
      expires_date: effectiveExpires,
      grace_period_expires_date: gracePeriodExpiresDate,
      product_identifier: storeProductIdentifier,
    }
    subscriptions[storeProductIdentifier] = { is_sandbox: sandbox }
  }
  return new Response(
    JSON.stringify({
      request_date_ms: observedAt,
      subscriber: {
        original_app_user_id: originalAppUserId,
        entitlements,
        subscriptions,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  )
}

function webhook(event: Record<string, unknown>) {
  return {
    method: "POST",
    headers: { "authorization": webhookAuth, "content-type": "application/json" },
    body: JSON.stringify({ api_version: "1.0", event }),
  }
}

function sendWebhook(t: ConvexTestHarness, event: Record<string, unknown>) {
  return t.fetch("/revenuecat/webhooks", webhook(event))
}

async function entitlements(t: ConvexTestHarness, clerkUserId: string) {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", clerkUserId))
      .unique()
    if (!user) return []
    return await ctx.db
      .query("userEntitlements")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .take(10)
  })
}

describe("RevenueCat entitlement sync", () => {
  beforeEach(() => {
    process.env.REVENUECAT_WEBHOOK_AUTH = webhookAuth
    process.env.REVENUECAT_SECRET_API_KEY = apiKey
    process.env.REVENUECAT_ENVIRONMENT = "PRODUCTION"
  })

  afterEach(() => {
    jest.restoreAllMocks()
    delete process.env.REVENUECAT_WEBHOOK_AUTH
    delete process.env.REVENUECAT_SECRET_API_KEY
    delete process.env.REVENUECAT_ENVIRONMENT
  })

  it("authenticates webhooks and syncs every premium feature for an alias once", async () => {
    const t = makeConvexTest()
    await signedIn(t, "clerk_alias")
    const fetchSpy = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        subscriberResponse({ enabled: true, observedAt: 200, originalAppUserId: "clerk_alias" }),
      )
    const event = {
      id: "event-alias",
      type: "RENEWAL",
      event_timestamp_ms: 190,
      environment: "PRODUCTION",
      app_user_id: "$RCAnonymousID:one",
      original_app_user_id: "$RCAnonymousID:one",
      aliases: [],
    }

    const unauthorized = await t.fetch("/revenuecat/webhooks", {
      method: "POST",
      body: JSON.stringify({ event }),
    })
    expect(unauthorized.status).toBe(401)
    expect((await sendWebhook(t, event)).status).toBe(200)
    expect((await sendWebhook(t, event)).status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(await entitlements(t, "clerk_alias")).toEqual(
      expect.arrayContaining(
        [
          "full_history",
          "pro_decks_limit",
          "unlimited_decks",
          "deck_analytics",
          "deck_versions",
        ].map((feature) =>
          expect.objectContaining({ feature, enabled: true, source: "revenuecat" }),
        ),
      ),
    )
  })

  it("grants nothing to a body alias RevenueCat does not link to the customer", async () => {
    const t = makeConvexTest()
    await signedIn(t, "clerk_payer")
    await signedIn(t, "clerk_freeloader")
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        subscriberResponse({ enabled: true, observedAt: 200, originalAppUserId: "clerk_payer" }),
      )

    const response = await sendWebhook(t, {
      id: "event-forged-alias",
      type: "RENEWAL",
      event_timestamp_ms: 190,
      environment: "PRODUCTION",
      app_user_id: "clerk_payer",
      original_app_user_id: "clerk_payer",
      aliases: ["clerk_freeloader"],
    })

    expect(response.status).toBe(200)
    expect(await entitlements(t, "clerk_payer")).not.toHaveLength(0)
    expect(await entitlements(t, "clerk_freeloader")).toEqual([])
  })

  it("keeps the newest fetched state when webhook delivery is out of order", async () => {
    const t = makeConvexTest()
    await signedIn(t, "clerk_ordered")
    const fetchSpy = jest.spyOn(globalThis, "fetch")
    fetchSpy.mockResolvedValueOnce(subscriberResponse({ enabled: true, observedAt: 200 }))
    fetchSpy.mockResolvedValueOnce(subscriberResponse({ enabled: false, observedAt: 100 }))

    for (const id of ["newer", "older"])
      expect(
        (
          await sendWebhook(t, {
            id,
            type: "RENEWAL",
            event_timestamp_ms: id === "newer" ? 200 : 100,
            environment: "PRODUCTION",
            app_user_id: "clerk_ordered",
            original_app_user_id: "clerk_ordered",
            aliases: [],
          })
        ).status,
      ).toBe(200)

    expect(await entitlements(t, "clerk_ordered")).toEqual(
      expect.arrayContaining([expect.objectContaining({ feature: "full_history", enabled: true })]),
    )
  })

  it("returns a retryable failure without deduping a failed subscriber fetch", async () => {
    const t = makeConvexTest()
    await signedIn(t, "clerk_retry")
    const fetchSpy = jest.spyOn(globalThis, "fetch")
    fetchSpy.mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    fetchSpy.mockResolvedValueOnce(subscriberResponse({ enabled: true, observedAt: 300 }))
    const requestEvent = {
      id: "event-retry",
      type: "INITIAL_PURCHASE",
      event_timestamp_ms: 300,
      environment: "PRODUCTION",
      app_user_id: "clerk_retry",
      original_app_user_id: "clerk_retry",
      aliases: [],
    }

    expect((await sendWebhook(t, requestEvent)).status).toBe(502)
    expect((await sendWebhook(t, requestEvent)).status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(await entitlements(t, "clerk_retry")).toEqual(
      expect.arrayContaining([expect.objectContaining({ feature: "full_history", enabled: true })]),
    )
  })

  it("stores missing-user state and applies it when Clerk creates the user", async () => {
    const t = makeConvexTest()
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(subscriberResponse({ enabled: true, observedAt: 400 }))
    expect(
      (
        await sendWebhook(t, {
          id: "event-before-user",
          type: "INITIAL_PURCHASE",
          event_timestamp_ms: 400,
          environment: "PRODUCTION",
          app_user_id: "clerk_later",
          original_app_user_id: "clerk_later",
          aliases: [],
        })
      ).status,
    ).toBe(200)

    await signedIn(t, "clerk_later")
    expect(await entitlements(t, "clerk_later")).toEqual(
      expect.arrayContaining([expect.objectContaining({ feature: "full_history", enabled: true })]),
    )
  })

  it("does not recreate billing state for a deleted identity", async () => {
    const t = makeConvexTest()
    const clerkUserId = "clerk_deleted"
    await t.run(async (ctx) => {
      await ctx.db.insert("accountDeletionReceipts", {
        deletedIdentityHash: await deletedIdentityHash(clerkUserId),
        token: "deleted-revenuecat-user",
        status: "completed",
        requestedAt: 1,
        updatedAt: 1,
      })
    })
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(subscriberResponse({ enabled: true, observedAt: 450 }))

    expect(
      (
        await sendWebhook(t, {
          id: "event-deleted-user",
          type: "RENEWAL",
          event_timestamp_ms: 450,
          environment: "PRODUCTION",
          app_user_id: clerkUserId,
          original_app_user_id: clerkUserId,
          aliases: [],
        })
      ).status,
    ).toBe(200)
    expect(await t.run((ctx) => ctx.db.query("revenueCatCustomerStates").collect())).toEqual([])
  })

  it.each([
    ["scryve_pro_monthly", "pro_decks_limit"],
    ["foil_yearly", "foil"],
  ])(
    "revokes a transferred-away %s subscription's %s and ignores sandbox events",
    async (productIdentifier, feature) => {
      const t = makeConvexTest()
      await signedIn(t, "clerk_source")
      await signedIn(t, "clerk_destination")
      const fetchSpy = jest
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          subscriberResponse({ enabled: true, observedAt: 500, productIdentifier }),
        )
      const enabled = async (clerkUserId: string) =>
        (await entitlements(t, clerkUserId)).find((row) => row.feature === feature)?.enabled
      await t.withIdentity({ subject: "clerk_source" }).action(api.revenuecat.syncCurrent, {})
      expect(await enabled("clerk_source")).toBe(true)
      expect(
        (
          await sendWebhook(t, {
            id: "event-transfer",
            type: "TRANSFER",
            event_timestamp_ms: 500,
            environment: "PRODUCTION",
            transferred_from: ["clerk_source"],
            transferred_to: ["clerk_destination"],
          })
        ).status,
      ).toBe(200)
      expect(await enabled("clerk_source")).toBe(false)
      expect(await enabled("clerk_destination")).toBe(true)

      expect(
        (
          await sendWebhook(t, {
            id: "event-sandbox",
            type: "RENEWAL",
            event_timestamp_ms: 600,
            environment: "SANDBOX",
            app_user_id: "clerk_destination",
            original_app_user_id: "clerk_destination",
            aliases: [],
          })
        ).status,
      ).toBe(200)
      expect(fetchSpy).toHaveBeenCalledTimes(3)

      expect(
        (
          await sendWebhook(t, {
            id: "event-test",
            type: "TEST",
            event_timestamp_ms: 700,
            environment: "PRODUCTION",
          })
        ).status,
      ).toBe(200)
      expect(fetchSpy).toHaveBeenCalledTimes(3)
    },
  )

  it.each(["scryve_pro_monthly", "foil_yearly"])(
    "maps %s subscription state to the same Pro access",
    async (productIdentifier) => {
      const t = makeConvexTest()
      const actor = await signedIn(t, "clerk_status")
      const fetchSpy = jest.spyOn(globalThis, "fetch")
      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({ enabled: true, observedAt: 700, productIdentifier }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toEqual({
        fullHistory: true,
        proDecksLimit: true,
        unlimitedDecks: true,
        deckAnalytics: true,
        deckVersions: true,
        vendor: false,
        store: false,
      })
      await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
        capacity: { premium: true, limit: 100 },
      })

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({
          enabled: true,
          observedAt: 800,
          expiresDate: new Date(799).toISOString(),
          gracePeriodExpiresDate: new Date(900).toISOString(),
          productIdentifier,
        }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        fullHistory: true,
      })

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({ enabled: true, observedAt: 900, sandbox: true, productIdentifier }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        fullHistory: true,
        proDecksLimit: false,
      })

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({ enabled: false, observedAt: 1_000, productIdentifier }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        fullHistory: true,
        proDecksLimit: false,
      })
    },
  )

  it("requires a matching subscription before granting Pro access", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "clerk_without_subscription")
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        request_date_ms: 700,
        subscriber: {
          entitlements: {
            "Count Pro": { expires_date: null, product_identifier: "unsupported_product" },
          },
          subscriptions: {},
          non_subscriptions: { unsupported_product: [{ is_sandbox: false }] },
        },
      }),
    )

    await expect(actor.action(api.revenuecat.syncCurrent, {})).resolves.toEqual({
      synced: true,
      enabled: false,
    })
    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { premium: false, limit: 2 },
    })
  })

  it("grants foil only to an active Foil subscription", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "clerk_foil")
    const fetchSpy = jest.spyOn(globalThis, "fetch")
    const foil = async () =>
      (await entitlements(t, "clerk_foil")).find(({ feature }) => feature === "foil")?.enabled

    fetchSpy.mockResolvedValueOnce(
      subscriberResponse({ enabled: true, observedAt: 800, productIdentifier: "foil_yearly" }),
    )
    await actor.action(api.revenuecat.syncCurrent, {})
    expect(await foil()).toBe(true)

    fetchSpy.mockResolvedValueOnce(subscriberResponse({ enabled: true, observedAt: 900 }))
    await actor.action(api.revenuecat.syncCurrent, {})
    expect(await foil()).toBe(false)

    fetchSpy.mockResolvedValueOnce(
      subscriberResponse({ enabled: false, observedAt: 1000, productIdentifier: "foil_yearly" }),
    )
    await actor.action(api.revenuecat.syncCurrent, {})
    expect(await foil()).toBe(false)
  })

  it("lets only the authenticated caller refresh their current state", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "clerk_action")
    const fetchSpy = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(subscriberResponse({ enabled: true, observedAt: 700 }))

    await expect(t.action(api.revenuecat.syncCurrent, {})).rejects.toThrow(
      "Authentication required",
    )
    await expect(actor.action(api.revenuecat.syncCurrent, {})).resolves.toEqual({
      synced: true,
      enabled: true,
    })
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      "https://api.revenuecat.com/v1/subscribers/clerk_action",
    )
  })

  it("limits how often one account spends a RevenueCat request", async () => {
    jest.useFakeTimers()
    try {
      const t = makeConvexTest()
      const actor = await signedIn(t, "clerk_busy")
      const fetchSpy = jest
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => subscriberResponse({ enabled: true, observedAt: 700 }))
      for (let sync = 0; sync < 20; sync += 1) await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.action(api.revenuecat.syncCurrent, {})).rejects.toThrow("Try again in")
      expect(fetchSpy).toHaveBeenCalledTimes(20)
    } finally {
      jest.useRealTimers()
    }
  })

  it("reads the next charge only while the subscription will renew", () => {
    const expires = "2027-01-01T00:00:00Z"
    const snapshot = (subscription: Record<string, unknown>) =>
      readRevenueCatSnapshot(
        {
          request_date_ms: 0,
          subscriber: {
            entitlements: {
              "Count Pro": { expires_date: expires, product_identifier: "yearly" },
            },
            subscriptions: { yearly: { is_sandbox: false, ...subscription } },
          },
        },
        "PRODUCTION",
      )?.renewsAt

    expect(snapshot({ unsubscribe_detected_at: null })).toBe(Date.parse(expires))
    expect(snapshot({ unsubscribe_detected_at: "2026-12-01T00:00:00Z" })).toBeUndefined()
    expect(snapshot({ billing_issues_detected_at: "2026-12-01T00:00:00Z" })).toBeUndefined()
    expect(snapshot({ store: "promotional" })).toBeUndefined()

    const proExpires = "2027-01-01T00:00:00Z"
    const storeExpires = "2027-02-01T00:00:00Z"
    expect(
      readRevenueCatSnapshot(
        {
          request_date_ms: 0,
          subscriber: {
            entitlements: {
              "Count Pro": { expires_date: proExpires, product_identifier: "yearly" },
              "Scryve Store": { expires_date: storeExpires, product_identifier: "store_yearly" },
            },
            subscriptions: {
              yearly: { is_sandbox: false, unsubscribe_detected_at: null },
              store_yearly: { is_sandbox: false, unsubscribe_detected_at: null },
            },
          },
        },
        "PRODUCTION",
      ),
    ).toMatchObject({ renewsAt: Date.parse(storeExpires), renewalPlan: "store" })

    expect(
      readRevenueCatSnapshot(
        {
          request_date_ms: 0,
          subscriber: {
            entitlements: {
              "Count Pro": { expires_date: proExpires, product_identifier: "yearly" },
              "Scryve Store": { expires_date: storeExpires, product_identifier: "store_yearly" },
            },
            subscriptions: {
              yearly: { is_sandbox: false, unsubscribe_detected_at: null },
              store_yearly: {
                is_sandbox: false,
                unsubscribe_detected_at: "2026-12-01T00:00:00Z",
              },
            },
          },
        },
        "PRODUCTION",
      ),
    ).toMatchObject({ renewsAt: Date.parse(proExpires), renewalPlan: "pro" })
  })

  it.each([
    ["both Scryve Vendor and Count Pro", true, true, false],
    ["only Scryve Vendor", false, true, false],
    ["all three Store, Vendor, and Count Pro entitlements", true, true, true],
    ["only Scryve Store", false, false, true],
  ])(
    "grants commercial and Count Pro features when %s are active",
    async (_label, includeCountPro, includeVendor, includeStore) => {
      const t = makeConvexTest()
      const clerkId = `clerk_tier_${includeCountPro}_${includeVendor}_${includeStore}`
      const actor = await signedIn(t, clerkId)
      const fetchSpy = jest.spyOn(globalThis, "fetch")
      const featureEnabled = async (feature: string) =>
        (await entitlements(t, clerkId)).find((row) => row.feature === feature)?.enabled

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({
          enabled: includeCountPro,
          vendor: includeVendor,
          store: includeStore,
          observedAt: 700,
          productIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          vendorProductIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          storeProductIdentifier: "store_yearly",
        }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toEqual({
        fullHistory: true,
        proDecksLimit: true,
        unlimitedDecks: true,
        deckAnalytics: true,
        deckVersions: true,
        vendor: true,
        store: includeStore,
      })
      await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
        capacity: { premium: true, limit: 100 },
      })
      expect(await featureEnabled("vendor")).toBe(true)
      expect(await featureEnabled("store")).toBe(includeStore)
      expect(await featureEnabled("foil")).toBe(false)

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({
          enabled: includeCountPro,
          vendor: includeVendor,
          store: includeStore,
          sandbox: true,
          observedAt: 800,
          productIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          vendorProductIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          storeProductIdentifier: "store_yearly",
        }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        proDecksLimit: false,
        vendor: false,
        store: false,
      })

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({
          enabled: includeCountPro,
          vendor: includeVendor,
          store: includeStore,
          observedAt: 900,
          expiresDate: new Date(899).toISOString(),
          gracePeriodExpiresDate: new Date(1000).toISOString(),
          productIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          vendorProductIdentifier: includeStore ? "store_yearly" : "vendor_yearly",
          storeProductIdentifier: "store_yearly",
        }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        proDecksLimit: true,
        vendor: true,
        store: includeStore,
      })

      fetchSpy.mockResolvedValueOnce(
        subscriberResponse({ enabled: false, vendor: false, store: false, observedAt: 1100 }),
      )
      await actor.action(api.revenuecat.syncCurrent, {})
      await expect(actor.query(api.entitlements.current, {})).resolves.toMatchObject({
        proDecksLimit: false,
        deckVersions: false,
        vendor: false,
        store: false,
      })
    },
  )

  it("revokes Vendor and Store access on transfer", async () => {
    const t = makeConvexTest()
    await signedIn(t, "clerk_store_from")
    await signedIn(t, "clerk_store_to")
    jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
      subscriberResponse({
        enabled: true,
        vendor: true,
        store: true,
        observedAt: 500,
        productIdentifier: "store_monthly",
        vendorProductIdentifier: "store_monthly",
        storeProductIdentifier: "store_monthly",
      }),
    )
    const flag = async (clerkUserId: string, feature: string) =>
      (await entitlements(t, clerkUserId)).find((row) => row.feature === feature)?.enabled

    await t.withIdentity({ subject: "clerk_store_from" }).action(api.revenuecat.syncCurrent, {})
    expect(await flag("clerk_store_from", "vendor")).toBe(true)
    expect(await flag("clerk_store_from", "store")).toBe(true)

    const response = await sendWebhook(t, {
      id: "event-store-transfer",
      type: "TRANSFER",
      event_timestamp_ms: 500,
      environment: "PRODUCTION",
      transferred_from: ["clerk_store_from"],
      transferred_to: ["clerk_store_to"],
    })
    expect(response.status).toBe(200)
    expect(await flag("clerk_store_from", "vendor")).toBe(false)
    expect(await flag("clerk_store_from", "store")).toBe(false)
    expect(await flag("clerk_store_to", "vendor")).toBe(true)
    expect(await flag("clerk_store_to", "store")).toBe(true)
  })
})
