import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import type { SyncRecord } from "./lib/sync"

type EntryRecord = Extract<SyncRecord, { type: "collectionEntry" }>

function entry(
  id: string,
  name: string,
  quantity: number,
  updatedAt: number,
  overrides: Partial<EntryRecord> = {},
): EntryRecord {
  return {
    type: "collectionEntry",
    id,
    game: "mtg",
    cardId: `card-${id}`,
    printingId: `printing-${id}`,
    name,
    setCode: "lea",
    collectorNumber: "1",
    finish: "nonfoil",
    condition: "near_mint",
    language: "en",
    quantity,
    createdAt: 1,
    updatedAt,
    ...overrides,
  }
}

async function proUser(t: ConvexTestHarness, subject: string) {
  const actor = await signedIn(t, subject)
  await t.run(async (ctx) => {
    await ctx.db.insert("userEntitlements", {
      userId: actor.userId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
      updatedAt: Date.now(),
    })
  })
  return actor
}

async function cards(t: ConvexTestHarness) {
  return await t.run((ctx) => ctx.db.query("collectionCards").collect())
}

async function seedIndex(t: ConvexTestHarness) {
  await t.mutation(internal.magicCardIndex.writeDatasetBatch, {
    version: "v1",
    offset: 0,
    cards: [
      {
        name: "Sol Ring",
        manaValue: 1,
        typeLine: "Artifact",
        colorIdentity: "",
        legalFormats: ["commander"],
      },
    ],
  })
  await t.mutation(internal.magicCardIndex.sweepDatasetBatch, {
    version: "v1",
    total: 1,
    cursor: null,
  })
}

describe("owned collection totals", () => {
  it("keeps totals and card metadata in step with collection pushes", async () => {
    const t = makeConvexTest()
    await seedIndex(t)
    const actor = await proUser(t, "user_cards")
    const push = (records: SyncRecord[]) =>
      actor.mutation(api.sync.push, { expectedOwnerId: "user_cards", records })

    await push([entry("a", "Sol Ring", 2, 1)])
    expect(await cards(t)).toMatchObject([
      {
        game: "mtg",
        nameKey: "sol ring",
        name: "Sol Ring",
        quantity: 2,
        manaValue: 1,
        typeLine: "Artifact",
        colorIdentity: "",
      },
    ])

    await push([entry("a", "Sol Ring", 3, 2)])
    expect(await cards(t)).toMatchObject([{ quantity: 3 }])

    await push([entry("b", "Sol Ring", 1, 3, { printingId: "printing-b" })])
    expect(await cards(t)).toMatchObject([{ quantity: 4 }])

    await push([
      { type: "binder", id: "binder-1", updatedAt: 4, kind: "binder", name: "Trade", createdAt: 4 },
    ])
    expect(await cards(t)).toMatchObject([{ quantity: 4 }])

    await push([entry("a", "Sol Ring", 3, 5, { deletedAt: 5 })])
    expect(await cards(t)).toMatchObject([{ quantity: 1 }])

    await push([entry("b", "Sol Ring", 1, 6, { printingId: "printing-b", deletedAt: 6 })])
    expect(await cards(t)).toEqual([])
  })

  it("rebuilds missing totals from syncRecords with the resumable backfill", async () => {
    jest.useFakeTimers()
    try {
      const t = makeConvexTest()
      await seedIndex(t)
      const alice = await proUser(t, "user_alice_cards")
      const bob = await proUser(t, "user_bob_cards")
      await alice.mutation(api.sync.push, {
        expectedOwnerId: "user_alice_cards",
        records: [
          entry("a1", "Sol Ring", 2, 1),
          entry("a2", "Sol Ring", 1, 2, { printingId: "printing-a2" }),
          entry("a3", "Bolt", 4, 4, { deletedAt: 4 }),
        ],
      })
      await bob.mutation(api.sync.push, {
        expectedOwnerId: "user_bob_cards",
        records: [entry("b1", "Opt", 3, 1)],
      })
      await t.run(async (ctx) => {
        const rows = await ctx.db.query("collectionCards").collect()
        for (const row of rows) await ctx.db.delete(row._id)
      })
      expect(await cards(t)).toEqual([])

      await t.mutation(internal.collectionCardsBackfill.backfillCollectionCards, {
        usersCursor: null,
      })
      await t.finishAllScheduledFunctions(() => jest.runAllTimers())

      const rebuilt = await cards(t)
      expect(
        rebuilt
          .map((row) => [row.ownerUserId, row.name, row.quantity, row.manaValue ?? null])
          .sort(),
      ).toEqual(
        [
          [alice.userId, "Sol Ring", 3, 1],
          [bob.userId, "Opt", 3, null],
        ].sort(),
      )
      expect(await t.run((ctx) => ctx.db.query("collectionBackfills").collect())).toEqual([])
    } finally {
      jest.useRealTimers()
    }
  })
})
