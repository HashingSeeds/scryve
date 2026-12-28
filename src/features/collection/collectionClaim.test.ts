import { collectionDb, localCardDb } from "@/storage/localDb"

import {
  currentCollectionClaim,
  decideCollectionClaim,
  offerCollectionClaim,
  type ClaimDecision,
} from "./collectionClaim"
import {
  addMigratedSyncKeys,
  isRecoveringMigrated,
  openUnclaimedCards,
  pendingSyncRecords,
  writeSyncState,
} from "./collectionOutbox"
import {
  addCollectionCard,
  addCollectionCards,
  createBinder,
  listBinders,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
  subscribeCollection,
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

function failNextSaves(run: () => void) {
  const full = jest.spyOn(localCardDb, "setKv").mockImplementation(() => {
    throw new Error("disk full")
  })
  const reported = jest.spyOn(console, "error").mockImplementation(() => {})
  try {
    run()
  } finally {
    full.mockRestore()
    reported.mockRestore()
  }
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

  it("keeps the place of every signed-out card a cut-short move left behind", () => {
    const box = createBinder({ kind: "binder", name: "Box", game: "mtg" })
    addCollectionCards(cards(300).map((input) => ({ ...input, binderId: box.id })))
    setCollectionScope("big")
    offerCollectionClaim("big", jest.fn())
    decide("add")
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    jest.runAllTimers()
    expect(listBinders()).toMatchObject([{ id: box.id }])

    setCollectionScope("other")
    offerCollectionClaim("other", jest.fn())
    decide("add")
    jest.runAllTimers()
    expect(listBinders()).toMatchObject([{ id: box.id }])
    expect(listCollectionEntries({ binderId: null })).toEqual([])
    expect(localCardDb.listBinders()).toEqual([])
  })

  it("moves only what an offer covered, even after another offer opened", () => {
    addCollectionCards(cards(300))
    const migrated = entriesIn(LOCAL_COLLECTION_SCOPE).slice(-20)
    addMigratedSyncKeys(migrated.map(({ id }) => `collectionEntry:${id}`))
    const offer = openUnclaimedCards("big")
    expect(offer.cards).toBe(280)
    expect(openUnclaimedCards("lapsed", { includeMigrated: true }).cards).toBe(300)
    while (offer.moveBatch("big", 100, () => {}));
    expect(entriesIn("big")).toHaveLength(280)
    expect(entriesIn(LOCAL_COLLECTION_SCOPE)).toHaveLength(20)
  })

  it("ends a move on any account change, so a quick return or another account starts clean", () => {
    addCollectionCards(cards(300))
    setCollectionScope("a")
    offerCollectionClaim("a", jest.fn())
    decide("add")
    const movedToA = entriesIn("a").length
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    const late = addCollectionCard(card(5_000))
    setCollectionScope("a")
    jest.runAllTimers()
    expect(entriesIn("a")).toHaveLength(movedToA)
    expect(localCardDb.getCollectionEntry(late.id)).toBeDefined()

    offerCollectionClaim("a", jest.fn())
    decide("add")
    setCollectionScope("b")
    const decided = jest.fn()
    offerCollectionClaim("b", decided)
    decide("add")
    jest.runOnlyPendingTimers()
    offerCollectionClaim("b", decided)
    expect(currentCollectionClaim()).toBeUndefined()
    jest.runAllTimers()
    expect(decided).toHaveBeenCalledTimes(1)
    expect(entriesIn(LOCAL_COLLECTION_SCOPE)).toEqual([])
    expect(entriesIn("a").length + entriesIn("b").length).toBe(301)
  })

  it("leaves no copy of a place in an account none of its cards reached", () => {
    const box = createBinder({ kind: "binder", name: "Box", game: "mtg" })
    const loose = addCollectionCard(card(0))
    localCardDb.upsertCollectionEntry({ ...loose, id: "0-first" })
    localCardDb.dropCollectionEntry(loose.id)
    const offer = openUnclaimedCards("a")
    addCollectionCard({ ...card(1), binderId: box.id })
    expect(offer.moveBatch("a", 1, () => {})).toBe(true)
    expect(localCardDb.listBinders(undefined, "a")).toEqual([])

    const other = openUnclaimedCards("b")
    while (other.moveBatch("b", 1, () => {}));
    expect(localCardDb.listBinders(undefined, "b")).toMatchObject([{ id: box.id }])
    expect(localCardDb.listBinders()).toEqual([])
  })

  it("offers a card added after the newest declined ones left for another account", () => {
    addCollectionCards(cards(3))
    setCollectionScope("a")
    offerCollectionClaim("a", jest.fn())
    decide("keep")
    setCollectionScope("b")
    offerCollectionClaim("b", jest.fn())
    decide("add")
    localCardDb.dropCollectionEntry(entriesIn("b")[0].id, "b")
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    addCollectionCard(card(8_000))

    offerCollectionClaim("a", jest.fn())
    expect(currentCollectionClaim()).toMatchObject({ cards: 1 })
    decide("later")
  })

  it("offers a card deleted before the decision once it is restored", () => {
    const gone = addCollectionCard(card(0))
    localCardDb.deleteCollectionEntry(gone.id, gone.updatedAt + 1)
    offerCollectionClaim("restored", jest.fn())
    expect(currentCollectionClaim()).toBeUndefined()
    localCardDb.upsertCollectionEntry(gone)
    offerCollectionClaim("restored", jest.fn())
    expect(currentCollectionClaim()).toMatchObject({ cards: 1 })
    decide("later")
  })

  it("takes the retry prompt away at sign-out, even after returning to the app mid-move", () => {
    addCollectionCards(cards(300))
    setCollectionScope("retry")
    writeSyncState("retry", { cursor: 1, uploaded: true })
    offerCollectionClaim("retry", jest.fn())
    decide("add")
    const signOut = offerCollectionClaim("retry", jest.fn())
    failNextSaves(() => jest.runAllTimers())
    expect(currentCollectionClaim()).toBeDefined()
    signOut()
    expect(currentCollectionClaim()).toBeUndefined()
  })

  it("still starts sync when only an empty place fails to move", () => {
    createBinder({ kind: "binder", name: "Empty", game: "mtg" })
    addCollectionCards(cards(50))
    setCollectionScope("empty-place")
    writeSyncState("empty-place", { cursor: 1, uploaded: true })
    const decided = jest.fn()
    offerCollectionClaim("empty-place", decided)
    decide("add")
    expect(entriesIn("empty-place")).toHaveLength(50)
    failNextSaves(() => jest.runAllTimers())
    expect(currentCollectionClaim()).toBeUndefined()
    expect(decided).toHaveBeenCalledTimes(1)
  })

  it("gives a place only to the account its cards went to", () => {
    const box = createBinder({ kind: "binder", name: "Box", game: "mtg" })
    const [first, second] = cards(2).map((input) => addCollectionCard(input))
    localCardDb.dropCollectionEntry(first.id)
    localCardDb.dropCollectionEntry(second.id)
    localCardDb.upsertCollectionEntry({ ...first, id: "1", binderId: box.id })
    localCardDb.upsertCollectionEntry({ ...second, id: "2" })
    openUnclaimedCards("a").moveBatch("a", 1, () => {})
    expect(localCardDb.listBinders(undefined, "a")).toHaveLength(1)
    const rest = openUnclaimedCards("b")
    while (rest.moveBatch("b", 1, () => {}));
    expect(localCardDb.listBinders(undefined, "b")).toEqual([])
    expect(entriesIn("b")).toHaveLength(1)
  })

  it("asks again when a lapsed account's recovery cannot even start", () => {
    addCollectionCards(cards(3))
    addMigratedSyncKeys(entriesIn(LOCAL_COLLECTION_SCOPE).map(({ id }) => `collectionEntry:${id}`))
    setCollectionScope("full")
    offerCollectionClaim("full", jest.fn(), { includeMigrated: true })
    failNextSaves(() => decide("add"))
    expect(entriesIn(LOCAL_COLLECTION_SCOPE)).toHaveLength(3)
    expect(currentCollectionClaim()).toMatchObject({ scope: "full", cards: 3 })
  })

  it("prices moved cards again, since the account may be on a newer catalog", () => {
    const { finish, condition, language, printingId } = addCollectionCard(card(0))
    collectionDb.setPrices(LOCAL_COLLECTION_SCOPE, "mtg", [
      {
        group: { finish, condition, language, printingId },
        retailCents: 100,
        otherCents: 0,
        buylistCents: 50,
      },
    ])
    expect(collectionDb.unpricedGroups(LOCAL_COLLECTION_SCOPE, "mtg", 10)).toEqual([])
    openUnclaimedCards("a").moveBatch("a", 10, () => {})
    expect(collectionDb.unpricedGroups("a", "mtg", 10)).toHaveLength(1)
  })

  it("remembers a lapsed account's recovery until every card is back", () => {
    addCollectionCards(cards(300))
    addMigratedSyncKeys(entriesIn(LOCAL_COLLECTION_SCOPE).map(({ id }) => `collectionEntry:${id}`))
    setCollectionScope("lapsed")
    offerCollectionClaim("lapsed", jest.fn(), { includeMigrated: true })
    decide("add")
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    jest.runAllTimers()
    expect(isRecoveringMigrated("lapsed")).toBe(true)

    setCollectionScope("lapsed")
    offerCollectionClaim("lapsed", jest.fn(), { includeMigrated: isRecoveringMigrated("lapsed") })
    decide("add")
    jest.runAllTimers()
    expect(entriesIn("lapsed")).toHaveLength(300)
    expect(isRecoveringMigrated("lapsed")).toBe(false)
  })

  it("asks again for the rest when a batch cannot be saved, without losing a card", () => {
    addCollectionCards(cards(500))
    setCollectionScope("big")
    writeSyncState("big", { cursor: 1, uploaded: true })
    const decided = jest.fn()
    offerCollectionClaim("big", decided)
    decide("add")
    const moved = entriesIn("big").length
    const redraw = jest.fn()
    const stop = subscribeCollection(redraw)
    failNextSaves(() => jest.runAllTimers())
    stop()
    expect(redraw).toHaveBeenCalled()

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

    const kept = entriesIn(LOCAL_COLLECTION_SCOPE)[0]
    localCardDb.upsertCollectionEntry({ ...kept, quantity: 1, updatedAt: kept.updatedAt + 1 })
    offerCollectionClaim("big", jest.fn())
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
