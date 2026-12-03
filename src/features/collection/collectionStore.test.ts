import { act } from "@testing-library/react-native"

import { localCardDb } from "@/storage/localDb"

import {
  currentCollectionClaim,
  decideCollectionClaim,
  offerCollectionClaim,
} from "./collectionClaim"
import {
  addDeclinedSyncKeys,
  addMigratedSyncKeys,
  claimRestrictionOf,
  pendingSyncRecords,
  readMigratedSyncKeys,
} from "./collectionOutbox"
import {
  addCardsToDeck,
  addCollectionCard,
  buildDeck,
  createBinder,
  deckPlace,
  deleteBinderKeepingCards,
  listBinders,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  moveCollectionEntries,
  ownedQuantitiesByCardId,
  setCollectionScope,
  updateCollectionEntry,
  valuedCollection,
} from "./collectionStore"
import { computeDeckOwnership, planDeckCollectionAdd } from "./deckOwnership"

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
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    localCardDb.clearAll()
  })

  afterEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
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

    deleteBinderKeepingCards(box.id)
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

  it("builds a deck from some copies of a stack, then takes it apart into a binder", () => {
    const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
    const stack = addCollectionCard({ ...solRing, quantity: 3, binderId: binder.id })
    const deck = { deckKey: "deck-1", name: "Atraxa", game: "mtg" }

    buildDeck(deck, [{ id: stack.id, quantity: 1 }], 300)

    expect(deckPlace("deck-1")).toMatchObject({ kind: "deck", name: "Atraxa", game: "mtg" })
    expect(listCollectionEntries({ binderId: binder.id })).toEqual([
      expect.objectContaining({ id: stack.id, quantity: 2 }),
    ])
    expect(listCollectionEntries({ binderId: "deck-1" })).toEqual([
      expect.objectContaining({ printingId: "fdn-259", quantity: 1 }),
    ])
    expect(ownedQuantitiesByCardId("mtg", ["oracle-sol"])).toEqual(new Map([["oracle-sol", 3]]))

    deleteBinderKeepingCards("deck-1", binder.id)

    expect(deckPlace("deck-1")).toBeUndefined()
    expect(listCollectionEntries({ game: "mtg" })).toEqual([
      expect.objectContaining({ id: stack.id, quantity: 3 }),
    ])
  })

  it("adds cards into a deck box, marks it built, and keeps its original createdAt on later adds", () => {
    const deck = { deckKey: "precon-1", name: "Sultai Arisen", game: "mtg" }

    addCardsToDeck(deck, [{ ...solRing, quantity: 1 }], 500)

    expect(deckPlace("precon-1")).toMatchObject({
      id: "precon-1",
      kind: "deck",
      name: "Sultai Arisen",
      game: "mtg",
      createdAt: 500,
    })
    expect(listCollectionEntries({ binderId: "precon-1" })).toEqual([
      expect.objectContaining({ printingId: "fdn-259", quantity: 1 }),
    ])

    addCardsToDeck(deck, [{ ...solRing, quantity: 2 }], 900)

    expect(deckPlace("precon-1")?.createdAt).toBe(500)
    expect(listCollectionEntries({ binderId: "precon-1" })).toEqual([
      expect.objectContaining({ printingId: "fdn-259", quantity: 3 }),
    ])
  })

  it("keeps collections, ownership, and valued cache isolated across sign-out and account switches", () => {
    setCollectionScope("https%3A%2F%2Fexample.convex.cloud.scenario4")
    for (let i = 0; i < 37; i += 1) {
      addCollectionCard({
        ...solRing,
        cardId: `oracle-card-${i}`,
        printingId: `fdn-${i}`,
        name: `Card ${i}`,
      })
    }
    expect(listCollectionEntries({ game: "mtg" })).toHaveLength(37)
    expect(valuedCollection("mtg")).toHaveLength(37)

    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    expect(valuedCollection("mtg")).toEqual([])

    setCollectionScope("https%3A%2F%2Fexample.convex.cloud.scenario5")
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    expect(valuedCollection("mtg")).toEqual([])
    const deck = [
      { name: "Card 0", quantity: 1, oracleId: "oracle-card-0", scryfallId: "fdn-0" },
      { name: "Card 1", quantity: 1, oracleId: "oracle-card-1", scryfallId: "fdn-1" },
    ]
    expect(computeDeckOwnership("mtg", deck)).toMatchObject({
      totalCards: 2,
      ownedCards: 0,
      missingCards: 2,
    })
    expect(planDeckCollectionAdd("mtg", deck)).toMatchObject({
      ownedCards: 0,
      missingCards: 2,
    })

    setCollectionScope("https%3A%2F%2Fexample.convex.cloud.scenario4")
    expect(listCollectionEntries({ game: "mtg" })).toHaveLength(37)
    expect(computeDeckOwnership("mtg", deck)).toMatchObject({
      totalCards: 2,
      ownedCards: 2,
      missingCards: 0,
    })
  })

  it("does not merge an undecided copy into a decided stack, and hands the decision to a split", () => {
    const box = createBinder({ kind: "binder", name: "Box", game: "mtg", now: 100 })
    const decided = addCollectionCard({ ...solRing, quantity: 2, binderId: box.id, now: 200 })
    addMigratedSyncKeys([`collectionEntry:${decided.id}`])

    // why: an identical undecided copy must stay its own stack, or the decided stack would silently cover it.
    const fresh = addCollectionCard({ ...solRing, binderId: box.id, now: 201 })
    expect(fresh.id).not.toBe(decided.id)
    expect(
      listCollectionEntries({ binderId: box.id }).map(({ id, quantity }) => ({ id, quantity })),
    ).toEqual([
      { id: fresh.id, quantity: 1 },
      { id: decided.id, quantity: 2 },
    ])

    // why: a split of the decided stack inherits its decision instead of re-opening it.
    const deck = { deckKey: "deck-9", name: "Atraxa", game: "mtg" }
    buildDeck(deck, [{ id: decided.id, quantity: 1 }], 300)
    const inDeck = listCollectionEntries({ binderId: "deck-9" })
    expect(inDeck).toHaveLength(1)
    expect(readMigratedSyncKeys().has(`collectionEntry:${inDeck[0].id}`)).toBe(true)
    expect(ownedQuantitiesByCardId("mtg", ["oracle-sol"])).toEqual(new Map([["oracle-sol", 3]]))
  })

  it("does not merge stacks that only share one deciding account", () => {
    const first = createBinder({ kind: "binder", name: "First", game: "mtg", now: 100 })
    const second = createBinder({ kind: "binder", name: "Second", game: "mtg", now: 101 })
    const keptByA = addCollectionCard({ ...solRing, binderId: first.id, now: 200 })
    addDeclinedSyncKeys("scope-a", [`collectionEntry:${keptByA.id}`])
    const keptByB = addCollectionCard({ ...solRing, binderId: second.id, now: 201 })
    addDeclinedSyncKeys("scope-b", [`collectionEntry:${keptByB.id}`])

    // why: the merge survivor would keep only its own markers, so moving A's stack into B's binder would silently put A's decision on B's copies.
    moveCollectionEntries([keptByA.id], second.id, 300)

    const stacks = listCollectionEntries({ binderId: second.id })
    expect(stacks).toHaveLength(2)
    expect(claimRestrictionOf(keptByA.id)).toBe("scope-a")
    expect(claimRestrictionOf(keptByB.id)).toBe("scope-b")
  })

  it("keeps the account's newer copy when adoption meets a same-id conflict", () => {
    setCollectionScope("scope-g")
    const theirs = addCollectionCard({ ...solRing, quantity: 5, now: 400 })
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    // why: a stale pre-migration copy of the same record must not overwrite the account's newer version or queue stale content.
    localCardDb.upsertCollectionEntry(
      { ...theirs, quantity: 1, notes: "old copy", updatedAt: 300 },
      LOCAL_COLLECTION_SCOPE,
    )
    const decided = jest.fn()
    act(() => {
      offerCollectionClaim("scope-g", decided)
    })
    const claim = currentCollectionClaim()
    expect(claim).not.toBeUndefined()
    act(() => {
      decideCollectionClaim(claim!, "add")
    })

    setCollectionScope("scope-g")
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([{ id: theirs.id, quantity: 5 }])
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    expect(pendingSyncRecords("scope-g", 10)).toEqual([])
  })
})
