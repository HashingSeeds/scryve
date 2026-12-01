import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { MAX_SYNC_RECORDS, type SyncRecord } from "./lib/sync"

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

async function grantPro(t: ConvexTestHarness, userId: Id<"users">) {
  await t.run(async (ctx) => {
    await ctx.db.insert("userEntitlements", {
      userId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
      updatedAt: Date.now(),
    })
  })
}

async function proUser(t: ConvexTestHarness, subject: string) {
  const actor = await signedIn(t, subject)
  await grantPro(t, actor.userId)
  return actor
}

const firstPage = { numItems: 100, cursor: null }

describe("sync", () => {
  it("refuses every read and write without Pro", async () => {
    const t = makeConvexTest()
    const free = await signedIn(t, "free-user")
    const proRequired = { data: { code: "pro_required" } }
    await expect(free.query(api.sync.head, {})).rejects.toMatchObject(proRequired)
    await expect(
      free.query(api.sync.changesSince, { since: 0, paginationOpts: firstPage }),
    ).rejects.toMatchObject(proRequired)
    await expect(free.mutation(api.sync.push, { records: [entry("a", 10)] })).rejects.toMatchObject(
      proRequired,
    )
  })

  it("stamps one revision per batch and pages changes after a cursor", async () => {
    const t = makeConvexTest()
    const owner = await proUser(t, "pager")
    const other = await proUser(t, "other")
    await other.mutation(api.sync.push, { records: [entry("theirs", 10)] })

    const binder: SyncRecord = {
      type: "binder",
      id: "binder-1",
      kind: "deck",
      name: "Trade binder",
      createdAt: 1,
      updatedAt: 10,
    }
    await expect(
      owner.mutation(api.sync.push, {
        records: [binder, entry("a", 10, { binderId: "binder-1" }), entry("b", 10)],
      }),
    ).resolves.toEqual({ revision: 1, rejected: [] })
    await owner.mutation(api.sync.push, { records: [entry("c", 10)] })
    expect(await owner.query(api.sync.head, {})).toBe(2)

    const first = await owner.query(api.sync.changesSince, {
      since: 0,
      paginationOpts: { numItems: 2, cursor: null },
    })
    expect(first.page.map((record) => [record.id, record.revision])).toEqual([
      ["binder-1", 1],
      ["a", 1],
    ])
    expect(first.page[0]).toEqual({ ...binder, revision: 1 })
    expect(first.isDone).toBe(false)
    const rest = await owner.query(api.sync.changesSince, {
      since: 0,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    })
    expect(rest.page.map((record) => record.id)).toEqual(["b", "c"])

    const sinceOne = await owner.query(api.sync.changesSince, {
      since: 1,
      paginationOpts: firstPage,
    })
    expect(sinceOne.page.map((record) => record.id)).toEqual(["c"])
    expect(sinceOne.isDone).toBe(true)
  })

  it("keeps the newest write and returns the winner for a stale one", async () => {
    const t = makeConvexTest()
    const owner = await proUser(t, "lww")
    await owner.mutation(api.sync.push, { records: [entry("a", 20, { quantity: 2 })] })

    const stale = await owner.mutation(api.sync.push, {
      records: [entry("a", 10, { quantity: 9 })],
    })
    expect(stale.revision).toBe(1)
    expect(stale.rejected).toEqual([{ ...entry("a", 20, { quantity: 2 }), revision: 1 }])

    const retry = await owner.mutation(api.sync.push, {
      records: [entry("a", 20, { quantity: 2 })],
    })
    expect(retry).toMatchObject({ revision: 1, rejected: [{ id: "a", revision: 1 }] })

    await expect(
      owner.mutation(api.sync.push, { records: [entry("a", 30, { quantity: 3 })] }),
    ).resolves.toEqual({ revision: 2, rejected: [] })
    const changes = await owner.query(api.sync.changesSince, {
      since: 1,
      paginationOpts: firstPage,
    })
    expect(changes.page).toEqual([{ ...entry("a", 30, { quantity: 3 }), revision: 2 }])
  })

  it("syncs a deletion as a tombstone and frees its place under the cap", async () => {
    const t = makeConvexTest()
    const owner = await proUser(t, "tombstones")
    await owner.mutation(api.sync.push, { records: [entry("a", 10)] })
    await owner.mutation(api.sync.push, { records: [entry("a", 20, { deletedAt: 20 })] })

    const changes = await owner.query(api.sync.changesSince, {
      since: 1,
      paginationOpts: firstPage,
    })
    expect(changes.page).toEqual([{ ...entry("a", 20, { deletedAt: 20 }), revision: 2 }])

    await t.run(async (ctx) => {
      const head = await ctx.db
        .query("syncHeads")
        .withIndex("by_owner", (q) => q.eq("ownerUserId", owner.userId))
        .unique()
      if (!head) throw new Error("expected a sync head")
      expect(head.liveRecords).toBe(0)
      await ctx.db.patch(head._id, { liveRecords: MAX_SYNC_RECORDS })
    })
    await expect(
      owner.mutation(api.sync.push, { records: [entry("b", 30)] }),
    ).rejects.toMatchObject({ data: { code: "sync_limit_reached" } })
    await expect(
      owner.mutation(api.sync.push, { records: [entry("a", 30)] }),
    ).rejects.toMatchObject({ data: { code: "sync_limit_reached" } })
    await expect(
      owner.mutation(api.sync.push, { records: [entry("c", 30, { deletedAt: 30 })] }),
    ).resolves.toEqual({ revision: 3, rejected: [] })
  })
})
