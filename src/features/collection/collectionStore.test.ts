import { localCardDb } from "@/storage/localDb"

import {
  addCollectionCard,
  createBinder,
  deleteBinder,
  deleteBinderKeepingCards,
  listBinders,
  listCollectionEntries,
  moveCollectionEntries,
  ownedQuantitiesByCardId,
  updateCollectionEntry,
} from "./collectionStore"

const solRing = {
  game: "mtg",
  cardId: "oracle-sol",
  printingId: "fdn-259",
  name: "Sol Ring",
  setCode: "FDN",
  collectorNumber: "259",
  finish: "foil",
}

describe("collectionStore", () => {
  beforeEach(() => {
    localCardDb.clearAll()
  })

  it("stacks duplicate copies in a place and counts every place as owned", () => {
    const box = createBinder({ kind: "binder", name: "Bulk box", game: "mtg", now: 100 })
    const first = addCollectionCard({ ...solRing, binderId: box.id, now: 200 })
    const merged = addCollectionCard({ ...solRing, binderId: box.id, now: 201 })
    addCollectionCard({ ...solRing, now: 202 })
    expect(merged.id).toBe(first.id)
    expect(merged.quantity).toBe(2)

    expect(ownedQuantitiesByCardId("mtg", ["oracle-sol", "missing"])).toEqual(
      new Map([["oracle-sol", 3]]),
    )

    updateCollectionEntry(first.id, { quantity: 0 }, 400)
    expect(listCollectionEntries({ binderId: box.id })).toEqual([])

    deleteBinder(box.id)
    expect(listBinders("binder")).toEqual([])
  })

  it("moves entries between places, stacking onto the same copy already there", () => {
    const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
    const unsorted = addCollectionCard({ ...solRing, quantity: 2 })
    const lp = addCollectionCard({ ...solRing, condition: "LP" })
    const there = addCollectionCard({ ...solRing, binderId: binder.id })

    moveCollectionEntries([unsorted.id, lp.id], binder.id, 300)

    expect(listCollectionEntries({ binderId: null })).toEqual([])
    expect(listCollectionEntries({ binderId: binder.id })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: there.id, quantity: 3 }),
        expect.objectContaining({ id: lp.id, condition: "LP", quantity: 1 }),
      ]),
    )
    expect(listCollectionEntries({ binderId: binder.id })).toHaveLength(2)

    moveCollectionEntries([lp.id], undefined)
    expect(listCollectionEntries({ binderId: null })).toEqual([
      expect.objectContaining({ id: lp.id }),
    ])
  })

  it("stacks a deleted place's cards onto the same copies in Unsorted", () => {
    const box = createBinder({ kind: "binder", name: "Bulk box", game: "mtg" })
    const unsorted = addCollectionCard(solRing)
    addCollectionCard({ ...solRing, quantity: 2, binderId: box.id })

    deleteBinderKeepingCards(box.id)

    expect(listCollectionEntries({ game: "mtg" })).toEqual([
      expect.objectContaining({ id: unsorted.id, quantity: 3 }),
    ])
  })
})
