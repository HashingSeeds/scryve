import { localCardDb } from "@/storage/localDb"

import {
  currentCollectionClaim,
  decideCollectionClaim,
  offerCollectionClaim,
  type ClaimDecision,
} from "./collectionClaim"
import { addMigratedSyncKeys, pendingSyncRecords, writeSyncState } from "./collectionOutbox"
import {
  addCollectionCard,
  addCollectionCards,
  createBinder,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"

const card = (index: number) => ({
  game: "mtg",
  cardId: `card-${index}`,
  printingId: `printing-${index}`,
  name: `Card ${index}`,
  setCode: "fdn",
  collectorNumber: String(index),
})
const cards = (count: number) => Array.from({ length: count }, (_, index) => card(index))

const entriesIn = (ownerScope: string) => localCardDb.listCollectionEntries({ ownerScope })

function decide(decision: ClaimDecision) {
  const claim = currentCollectionClaim()
  if (!claim) throw new Error("nothing was offered")
  decideCollectionClaim(claim, decision)
}

describe("claiming a large signed-out collection", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    localCardDb.clearAll()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
  })

  it("moves every card in batches, keeps its place, and does not ask again when the app returns mid-move", () => {
    const box = createBinder({ kind: "binder", name: "Box", game: "mtg" })
    addCollectionCards(cards(1_000).map((input) => ({ ...input, binderId: box.id })))
    setCollectionScope("big")
    writeSyncState("big", { cursor: 1, uploaded: true })
    const first = jest.fn()
    offerCollectionClaim("big", first)
    expect(currentCollectionClaim()).toMatchObject({ cards: 1_000 })
    decide("add")

    expect(entriesIn("big").length).toBeGreaterThan(0)
    expect(entriesIn(LOCAL_COLLECTION_SCOPE).length).toBeGreaterThan(0)
    const latest = jest.fn()
    offerCollectionClaim("big", latest)
    expect(currentCollectionClaim()).toBeUndefined()
    expect(latest).not.toHaveBeenCalled()

    jest.runAllTimers()
    expect(entriesIn(LOCAL_COLLECTION_SCOPE)).toEqual([])
    expect(listCollectionEntries({ binderId: box.id })).toHaveLength(1_000)
    expect(pendingSyncRecords("big", 2_000)).toHaveLength(1_001)
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
    expect(currentCollectionClaim()).toBeUndefined()
  })

  it("stops at sign-out, leaves cards added signed out alone, and offers what is left next time", () => {
    addCollectionCards(cards(1_000))
    setCollectionScope("big")
    const decided = jest.fn()
    offerCollectionClaim("big", decided)
    decide("add")

    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    const moved = entriesIn("big").length
    addCollectionCard(card(5_000))
    jest.runAllTimers()
    expect(entriesIn("big")).toHaveLength(moved)
    expect(decided).not.toHaveBeenCalled()

    setCollectionScope("big")
    offerCollectionClaim("big", decided)
    expect(currentCollectionClaim()).toMatchObject({ cards: 1_001 - moved })
  })

  it("asks again for the rest when a batch cannot be saved, without losing a card", () => {
    addCollectionCards(cards(500))
    setCollectionScope("big")
    writeSyncState("big", { cursor: 1, uploaded: true })
    const decided = jest.fn()
    offerCollectionClaim("big", decided)
    decide("add")
    const moved = entriesIn("big").length
    const full = jest.spyOn(localCardDb, "setKv").mockImplementation(() => {
      throw new Error("disk full")
    })
    const reported = jest.spyOn(console, "error").mockImplementation(() => {})
    jest.runAllTimers()
    full.mockRestore()
    reported.mockRestore()

    expect(decided).not.toHaveBeenCalled()
    expect(currentCollectionClaim()).toMatchObject({ cards: 500 - moved })
    decide("add")
    jest.runAllTimers()
    expect(entriesIn("big")).toHaveLength(500)
    expect(pendingSyncRecords("big", 1_000)).toHaveLength(500)
    expect(decided).toHaveBeenCalledTimes(1)
  })

  it("keeps the newer copy of a card both sides have, and sends a card without its place to Unsorted", () => {
    const [older, newer, unplaced] = cards(3).map((input) =>
      addCollectionCard({ ...input, now: 100 }),
    )
    localCardDb.upsertCollectionEntry({ ...older, quantity: 7, updatedAt: 200 }, "big")
    localCardDb.upsertCollectionEntry({ ...newer, quantity: 7, updatedAt: 50 }, "big")
    localCardDb.upsertCollectionEntry({ ...unplaced, binderId: "gone" })
    setCollectionScope("big")
    writeSyncState("big", { cursor: 1, uploaded: true })
    offerCollectionClaim("big", jest.fn())
    decide("add")

    const byId = new Map(entriesIn("big").map((entry) => [entry.id, entry]))
    expect(byId.get(older.id)?.quantity).toBe(7)
    expect(byId.get(newer.id)?.quantity).toBe(1)
    expect(byId.get(unplaced.id)?.binderId).toBeUndefined()
    expect(entriesIn(LOCAL_COLLECTION_SCOPE)).toEqual([])
    expect(pendingSyncRecords("big", 10).map(({ id }) => id)).toEqual(
      [newer.id, unplaced.id].sort(),
    )
  })

  it("offers only cards nobody decided about after Keep", () => {
    const old = addCollectionCard(card(0))
    addMigratedSyncKeys([`collectionEntry:${old.id}`])
    addCollectionCards(cards(300).slice(1))
    offerCollectionClaim("big", jest.fn())
    expect(currentCollectionClaim()).toMatchObject({ cards: 299 })
    decide("keep")
    expect(currentCollectionClaim()).toBeUndefined()

    addCollectionCard({ ...card(9_000), quantity: 4 })
    offerCollectionClaim("big", jest.fn())
    expect(currentCollectionClaim()).toMatchObject({ cards: 4 })
    decide("keep")
    offerCollectionClaim("big", jest.fn())
    expect(currentCollectionClaim()).toBeUndefined()

    offerCollectionClaim("big", jest.fn(), { includeMigrated: true })
    expect(currentCollectionClaim()).toMatchObject({ cards: 1 })
    decide("later")
    offerCollectionClaim("another", jest.fn())
    expect(currentCollectionClaim()).toMatchObject({ scope: "another", cards: 303 })
    decide("later")
  })
})
