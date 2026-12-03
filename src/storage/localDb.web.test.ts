import { storage } from "@/utils/storage"

import { localCardDb } from "./localDb.web"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "./localDbTypes"

describe("web local card database", () => {
  beforeEach(() => {
    storage.clearAll()
    localCardDb.clearAll()
  })

  afterEach(() => jest.restoreAllMocks())

  it("persists guest decks, kv entries, and card details synchronously across reads", () => {
    localCardDb.setKv("k1", "v1")
    localCardDb.upsertGuestDeck("d1", "dk1", 100, '{"name":"Web Deck"}')
    localCardDb.setGuestMeta("unreadable", '["bad"]')
    localCardDb.upsertCardDetails(
      [{ key: "sol-ring", payload: '{"typeLine":"Artifact"}', accessedAt: 5 }],
      10,
    )

    expect(localCardDb.getKv("k1")).toBe("v1")
    expect(localCardDb.listGuestDecks()).toEqual([
      { localId: "d1", payload: '{"name":"Web Deck"}' },
    ])
    expect(localCardDb.getGuestMeta("unreadable")).toBe('["bad"]')
    expect(localCardDb.getCardDetail("sol-ring")).toBe('{"typeLine":"Artifact"}')
  })

  it("reads a stored scan session as a binder and saves it that way", () => {
    const session = { id: "s1", kind: "scan_session", name: "Scan", createdAt: 1, updatedAt: 1 }
    storage.set("scryve.cardDb.binder.v2.local/s1", JSON.stringify(session))

    expect(localCardDb.listBinders("binder")).toEqual([{ ...session, kind: "binder" }])
    expect(JSON.parse(storage.getString("scryve.cardDb.binder.v2.local/s1") ?? "")).toMatchObject({
      kind: "binder",
    })
  })

  it("migrates legacy v1 collection keys into a target scope and removes the v1 keys", () => {
    const session = { id: "s1", kind: "scan_session", name: "Scan", createdAt: 1, updatedAt: 1 }
    const entry = {
      id: "entry-1",
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 2,
      binderId: "s1",
      createdAt: 1,
      updatedAt: 1,
    }
    storage.set("scryve.cardDb.binder.v1.s1", JSON.stringify(session))
    storage.set("scryve.cardDb.collection.v1.entry-1", JSON.stringify(entry))

    expect(
      localCardDb.moveCollectionScope(LEGACY_COLLECTION_SCOPE, "user-a", { includeDeleted: true }),
    ).toBe(true)
    expect(localCardDb.listBinders("binder", "user-a")).toEqual([{ ...session, kind: "binder" }])
    expect(localCardDb.listCollectionEntries({ ownerScope: "user-a" })).toEqual([entry])
    expect(localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })).toEqual([])
    expect(storage.getString("scryve.cardDb.binder.v1.s1")).toBeUndefined()
    expect(storage.getString("scryve.cardDb.collection.v1.entry-1")).toBeUndefined()
  })

  it("isolates collections across accounts even when scopes share a prefix or binder id", () => {
    const base = {
      id: "entry-1",
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 2,
      createdAt: 1,
      updatedAt: 1,
    }
    localCardDb.upsertCollectionEntry({ ...base, quantity: 3 }, "user")
    localCardDb.upsertCollectionEntry({ ...base, quantity: 1 }, "user2")

    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], "user")).toEqual(
      new Map([["ora-sol", 3]]),
    )
    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], "user2")).toEqual(
      new Map([["ora-sol", 1]]),
    )
    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], LOCAL_COLLECTION_SCOPE)).toEqual(
      new Map(),
    )
  })

  it("reflects concurrent per-deck saves and deletes without a shared index race", () => {
    localCardDb.upsertGuestDeck("d1", "dk1", 100, '{"createdAt":1,"name":"First"}')
    localCardDb.upsertGuestDeck("d2", "dk2", 200, '{"createdAt":2,"name":"Second"}')
    localCardDb.deleteGuestDeck("d1")
    localCardDb.upsertGuestDeck("d3", "dk3", 300, '{"createdAt":3,"name":"Third"}')

    expect(localCardDb.listGuestDecks()).toEqual([
      { localId: "d2", payload: '{"createdAt":2,"name":"Second"}' },
      { localId: "d3", payload: '{"createdAt":3,"name":"Third"}' },
    ])
  })

  it("surfaces storage write failures synchronously", () => {
    const spy = jest.spyOn(storage, "set").mockImplementation(() => {
      throw new Error("quota exceeded")
    })
    expect(() => localCardDb.upsertGuestDeck("d1", "dk1", 100, '{"name":"Fail"}')).toThrow(
      "quota exceeded",
    )
    spy.mockRestore()
    expect(localCardDb.listGuestDecks()).toEqual([])
  })

  it("restores both scopes when a move hits a quota limit mid-transaction", () => {
    const base = {
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      createdAt: 100,
    }
    const entry = (id: string, notes: string | undefined, updatedAt: number) => ({
      ...base,
      id,
      updatedAt,
      ...(notes ? { notes } : {}),
    })
    // why: the destination holds an older, larger copy that the move replaces, so the first copy frees space a later copy then consumes.
    localCardDb.upsertCollectionEntry(entry("e1", "x".repeat(600), 100), "scope-to")
    localCardDb.upsertCollectionEntry(entry("e1", undefined, 200), "scope-from")
    localCardDb.upsertCollectionEntry(entry("e2", "y".repeat(600), 100), "scope-from")
    localCardDb.upsertCollectionEntry(entry("e3", undefined, 100), "scope-from")

    const originalSet = storage.set.bind(storage)
    const originalRemove = storage.remove.bind(storage)
    const sizes = new Map<string, number>()
    const usage = () => [...sizes.values()].reduce((sum, size) => sum + size, 0)
    let limit = Number.MAX_SAFE_INTEGER
    const setSpy = jest.spyOn(storage, "set").mockImplementation((key, value) => {
      const size = typeof value === "string" ? value.length : String(value).length
      const others = usage() - (sizes.get(key) ?? 0)
      if (others + size > limit) throw new Error("quota exceeded")
      originalSet(key, value)
      sizes.set(key, size)
    })
    const removeSpy = jest.spyOn(storage, "remove").mockImplementation((key) => {
      originalRemove(key)
      sizes.delete(key)
      return true
    })
    limit = usage() + 40

    expect(() => localCardDb.moveCollectionScope("scope-from", "scope-to")).toThrow(
      "quota exceeded",
    )
    setSpy.mockRestore()
    removeSpy.mockRestore()

    expect(localCardDb.listCollectionEntries({ ownerScope: "scope-to" })).toMatchObject([
      { id: "e1", notes: "x".repeat(600) },
    ])
    expect(
      localCardDb
        .listCollectionEntries({ ownerScope: "scope-from", includeDeleted: true })
        .map(({ id }) => id)
        .sort(),
    ).toEqual(["e1", "e2", "e3"])
  })

  it("rolls back all writes when a transaction throws partway through", () => {
    localCardDb.upsertCollectionEntry({
      id: "e1",
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 2,
      createdAt: 100,
      updatedAt: 100,
    })

    const originalSet = storage.set.bind(storage)
    let writes = 0
    const spy = jest.spyOn(storage, "set").mockImplementation((key, value) => {
      writes += 1
      if (writes === 2) throw new Error("quota exceeded")
      originalSet(key, value)
    })

    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.upsertCollectionEntry({
          id: "e1",
          game: "mtg",
          cardId: "ora-sol",
          printingId: "cmm-410",
          name: "Sol Ring",
          setCode: "cmm",
          collectorNumber: "410",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
          quantity: 1,
          createdAt: 100,
          updatedAt: 200,
        })
        localCardDb.upsertCollectionEntry({
          id: "e2",
          game: "mtg",
          cardId: "ora-rhystic",
          printingId: "wot-25",
          name: "Rhystic Study",
          setCode: "wot",
          collectorNumber: "25",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
          quantity: 1,
          createdAt: 200,
          updatedAt: 200,
        })
      }),
    ).toThrow("quota exceeded")

    spy.mockRestore()
    const entries = localCardDb.listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: "e1", quantity: 2, updatedAt: 100 })
  })

  it("reads one collection entry by id and hides it once deleted", () => {
    const entry = {
      id: "entry-1",
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 2,
      createdAt: 1,
      updatedAt: 1,
    }
    localCardDb.upsertCollectionEntry(entry)
    expect(localCardDb.getCollectionEntry("entry-1")).toEqual(entry)
    localCardDb.deleteCollectionEntry("entry-1", 2)
    expect(localCardDb.getCollectionEntry("entry-1")).toBeUndefined()
  })
})
