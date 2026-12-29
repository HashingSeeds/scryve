import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import {
  limitSyncWrite,
  MAX_SYNC_RECORDS,
  MAX_VENDOR_SYNC_RECORDS,
  type SyncRecord,
} from "./lib/sync"

type EntryRecord = Extract<SyncRecord, { type: "collectionEntry" }>

function entry(id: string, updatedAt: number, overrides: Partial<EntryRecord> = {}): EntryRecord {
  return {
    type: "collectionEntry",
    id,
    game: "mtg",
    cardId: "card-1",
    printingId: "printing-1",
    name: "Lightning Bolt",
    setCode: "lea",
    collectorNumber: "161",
    finish: "nonfoil",
    condition: "near_mint",
    language: "en",
    quantity: 1,
    createdAt: 1,
    updatedAt,
    ...overrides,
  }
}

async function syncClient(
  t: ConvexTestHarness,
  subject: string,
  tier: "free" | "pro" | "vendor" | "store" = "pro",
) {
  const actor = await signedIn(t, subject)
  if (tier !== "free")
    await t.run(async (ctx) => {
      await ctx.db.insert("userEntitlements", {
        userId: actor.userId,
        feature: tier === "pro" ? "pro_decks_limit" : tier,
        enabled: true,
        source: "test",
        updatedAt: Date.now(),
      })
    })
  const expectedOwnerId = subject
  return {
    userId: actor.userId,
    head: () => actor.query(api.sync.head, { expectedOwnerId }),
    pull: (since: number, numItems = 100, cursor: string | null = null) =>
      actor.query(api.sync.changesSince, {
        expectedOwnerId,
        since,
        paginationOpts: { numItems, cursor },
      }),
    push: (records: SyncRecord[], owner = expectedOwnerId) =>
      actor.mutation(api.sync.push, { expectedOwnerId: owner, records }),
  }
}

const invalidBatch = { data: { code: "invalid_sync_batch" } }

describe("sync", () => {
  it("refuses every read and write without Pro", async () => {
    const t = makeConvexTest()
    const free = await syncClient(t, "free-user", "free")
    const proRequired = { data: { code: "pro_required" } }
    await expect(free.head()).rejects.toMatchObject(proRequired)
    await expect(free.pull(0)).rejects.toMatchObject(proRequired)
    await expect(free.push([entry("a", 10)])).rejects.toMatchObject(proRequired)
  })

  it("refuses a batch queued for another account", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "switched")
    await expect(owner.push([entry("a", 10)], "previous-account")).rejects.toMatchObject({
      data: { code: "sync_owner_changed" },
    })
  })

  it("carries an unconfirmed printing to the account's other devices", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "guesser")
    await owner.push([entry("guess", 10, { printingUnconfirmed: true }), entry("known", 10)])
    const { page } = await owner.pull(0)
    expect(page.map((record) => "printingUnconfirmed" in record && record.id)).toEqual([
      "guess",
      false,
    ])
  })

  it("stamps one revision per batch and pages changes after a cursor", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "pager")
    const other = await syncClient(t, "other")
    await other.push([entry("theirs", 10)])

    const binder: SyncRecord = {
      type: "binder",
      id: "binder-1",
      kind: "deck",
      name: "Trade binder",
      createdAt: 1,
      updatedAt: 10,
    }
    await expect(
      owner.push([binder, entry("a", 10, { binderId: "binder-1" }), entry("b", 10)]),
    ).resolves.toEqual({ status: "applied", revision: 1, rejected: [] })
    await owner.push([entry("c", 10)])
    expect(await owner.head()).toBe(2)

    const first = await owner.pull(0, 2)
    expect(first.page.map((record) => [record.id, record.revision])).toEqual([
      ["binder-1", 1],
      ["a", 1],
    ])
    expect(first.page[0]).toEqual({ ...binder, revision: 1 })
    expect(first.isDone).toBe(false)
    const rest = await owner.pull(0, 2, first.continueCursor)
    expect(rest.page.map((record) => record.id)).toEqual(["b", "c"])

    const sinceOne = await owner.pull(1)
    expect(sinceOne.page.map((record) => record.id)).toEqual(["c"])
    expect(sinceOne.isDone).toBe(true)
  })

  it("keeps the newest write and returns the winner for a stale one", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "lww")
    await owner.push([entry("a", 20, { quantity: 2 })])

    await expect(owner.push([entry("a", 10, { quantity: 9 })])).resolves.toEqual({
      status: "applied",
      revision: 1,
      rejected: [{ ...entry("a", 20, { quantity: 2 }), revision: 1 }],
    })
    await expect(owner.push([entry("a", 20, { quantity: 2 })])).resolves.toMatchObject({
      revision: 1,
      rejected: [{ id: "a", revision: 1 }],
    })
    await expect(owner.push([entry("a", 30, { quantity: 3 })])).resolves.toEqual({
      status: "applied",
      revision: 2,
      rejected: [],
    })
    expect((await owner.pull(1)).page).toEqual([
      { ...entry("a", 30, { quantity: 3 }), revision: 2 },
    ])
  })

  it("refuses a batch that repeats a record or holds a non-finite number", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "invalid")
    await expect(owner.push([entry("a", 20), entry("a", 30)])).rejects.toMatchObject(invalidBatch)
    for (const bad of [
      entry("a", Number.NaN),
      entry("a", 10, { createdAt: Number.POSITIVE_INFINITY }),
      entry("a", 10, { deletedAt: Number.NaN }),
      {
        type: "binder",
        id: "b",
        kind: "binder",
        name: "Box",
        createdAt: 1,
        updatedAt: 10,
        archivedAt: Number.POSITIVE_INFINITY,
      } satisfies SyncRecord,
    ])
      await expect(owner.push([bad])).rejects.toMatchObject(invalidBatch)
    await expect(owner.push([entry("a", 10, { deletedAt: 10 })])).resolves.toMatchObject({
      status: "applied",
    })
  })

  it("syncs a deletion as a tombstone and frees its place under the cap", async () => {
    const t = makeConvexTest()
    const owner = await syncClient(t, "tombstones")
    await owner.push([entry("a", 10)])
    await owner.push([entry("a", 20, { deletedAt: 20 })])
    expect((await owner.pull(1)).page).toEqual([
      { ...entry("a", 20, { deletedAt: 20 }), revision: 2 },
    ])

    await t.run(async (ctx) => {
      const head = await ctx.db
        .query("syncHeads")
        .withIndex("by_owner", (q) => q.eq("ownerUserId", owner.userId))
        .unique()
      if (!head) throw new Error("expected a sync head")
      expect(head.liveRecords).toBe(0)
      await ctx.db.patch(head._id, { liveRecords: MAX_SYNC_RECORDS })
    })
    const limitReached = { status: "limit_reached", limit: MAX_SYNC_RECORDS }
    await expect(owner.push([entry("b", 30)])).resolves.toEqual(limitReached)
    await expect(owner.push([entry("a", 30)])).resolves.toEqual(limitReached)
    expect(await owner.head()).toBe(2)
    await expect(owner.push([entry("c", 30, { deletedAt: 30 })])).resolves.toEqual({
      status: "applied",
      revision: 3,
      rejected: [],
    })
  })

  it.each(["vendor", "store"] as const)(
    "raises the live record cap to 500,000 for %s accounts",
    async (tier) => {
      const t = makeConvexTest()
      const commercial = await syncClient(t, `${tier}-shop`, tier)
      await commercial.push([entry("a", 10)])

      await t.run(async (ctx) => {
        const head = await ctx.db
          .query("syncHeads")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", commercial.userId))
          .unique()
        if (!head) throw new Error("expected a sync head")
        await ctx.db.patch(head._id, { liveRecords: MAX_SYNC_RECORDS })
      })

      await expect(commercial.push([entry("b", 20)])).resolves.toEqual({
        status: "applied",
        revision: 2,
        rejected: [],
      })

      await t.run(async (ctx) => {
        const head = await ctx.db
          .query("syncHeads")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", commercial.userId))
          .unique()
        if (!head) throw new Error("expected a sync head")
        await ctx.db.patch(head._id, { liveRecords: MAX_VENDOR_SYNC_RECORDS })
      })

      await expect(commercial.push([entry("c", 30)])).resolves.toEqual({
        status: "limit_reached",
        limit: MAX_VENDOR_SYNC_RECORDS,
      })
      await expect(commercial.push([entry("b", 40, { deletedAt: 40 })])).resolves.toEqual({
        status: "applied",
        revision: 3,
        rejected: [],
      })
    },
  )

  it.each([
    { tier: "pro", hourly: 30_000 },
    { tier: "vendor", hourly: 250_000 },
    { tier: "store", hourly: 250_000 },
  ] as const)("lets $tier upload $hourly records an hour", async ({ tier, hourly }) => {
    const t = makeConvexTest()
    const { userId } = await syncClient(t, tier, tier)
    const upload = (count: number) =>
      t.run(async (ctx) => {
        const user = await ctx.db.get(userId)
        if (!user) throw new Error("expected a user")
        await limitSyncWrite(ctx, user, count)
      })
    await upload(hourly)
    await expect(upload(500)).rejects.toMatchObject({ data: { code: "rate_limited" } })
  })
})
