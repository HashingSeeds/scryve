import { AppState, type AppStateStatus } from "react-native"
import { act } from "@testing-library/react-native"

import {
  currentCollectionClaim,
  decideCollectionClaim,
  offerCollectionClaim,
} from "@/features/collection/collectionClaim"
import { watchForegroundForLegacyClaim } from "@/features/collection/collectionClaim"
import { setCollectionScope } from "@/features/collection/collectionStore"
import { storage } from "@/utils/storage"

import { localCardDb } from "./localDb.web"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "./localDbTypes"

jest.mock("@/storage/localDb", () => require("./localDb.web"))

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

  it("unwinds repeated writes to one key in reverse order under quota", () => {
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
    localCardDb.upsertCollectionEntry({ ...base, id: "e1", updatedAt: 1, notes: "a".repeat(10) })
    limit = usage() + 100

    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e1",
          updatedAt: 2,
          notes: "c".repeat(15),
        })
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e1",
          updatedAt: 3,
          notes: "d".repeat(90),
        })
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e2",
          updatedAt: 4,
          notes: "f".repeat(200),
        })
      }),
    ).toThrow("quota exceeded")
    setSpy.mockRestore()
    removeSpy.mockRestore()

    expect(localCardDb.getCollectionEntry("e1")).toMatchObject({ notes: "a".repeat(10) })
    expect(localCardDb.getCollectionEntry("e2")).toBeUndefined()
  })

  it("moves a legacy record that fits twice and keeps one that cannot be held twice", () => {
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
    const legacyEntry = (id: string, notes?: string) => ({
      ...base,
      id,
      updatedAt: 1,
      ...(notes ? { notes } : {}),
    })
    storage.set("scryve.cardDb.collection.v1.e-small", JSON.stringify(legacyEntry("e-small")))
    storage.set(
      "scryve.cardDb.collection.v1.e-big",
      JSON.stringify(legacyEntry("e-big", "b".repeat(600))),
    )
    storage.set(
      "scryve.cardDb.collection.v1.e-huge",
      JSON.stringify(legacyEntry("e-huge", "h".repeat(900))),
    )
    limit = usage() + 300

    expect(localCardDb.moveCollectionScope(LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE)).toBe(
      true,
    )

    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual(["e-small"])
    expect(storage.getString("scryve.cardDb.collection.v1.e-big")).not.toBeUndefined()
    expect(storage.getString("scryve.cardDb.collection.v1.e-huge")).not.toBeUndefined()

    limit = Number.MAX_SAFE_INTEGER
    const listeners: ((state: AppStateStatus) => void)[] = []
    const watchSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, listener) => {
      listeners.push(listener)
      return { remove: () => {} }
    })
    const stopWatching = watchForegroundForLegacyClaim()
    listeners.at(-1)?.("active")
    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual(["e-small", "e-big", "e-huge"])
    expect(storage.getString("scryve.cardDb.collection.v1.e-big")).toBeUndefined()
    expect(storage.getString("scryve.cardDb.collection.v1.e-huge")).toBeUndefined()
    watchSpy.mockRestore()
    stopWatching()

    const decided = jest.fn()
    act(() => {
      offerCollectionClaim("scope-retry", decided)
    })
    // why: the offer must carry the recovered records for the signed-in decision.
    expect(currentCollectionClaim()).toMatchObject({
      scope: "scope-retry",
      records: expect.arrayContaining([
        expect.objectContaining({ id: "e-big" }),
        expect.objectContaining({ id: "e-huge" }),
      ]),
    })
    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual(["e-small", "e-big", "e-huge"])
    expect(storage.getString("scryve.cardDb.collection.v1.e-big")).toBeUndefined()
    expect(storage.getString("scryve.cardDb.collection.v1.e-huge")).toBeUndefined()
    expect(currentCollectionClaim()).toMatchObject({ scope: "scope-retry" })

    setCollectionScope("scope-retry")
    const kept = currentCollectionClaim()
    act(() => {
      decideCollectionClaim(kept!, "keep")
    })
    expect(currentCollectionClaim()).toBeUndefined()
    expect(decided).toHaveBeenCalled()
    setSpy.mockRestore()
    removeSpy.mockRestore()
    expect(storage.getString("scryve.cardDb.collection.v1.e-big")).toBeUndefined()
    expect(storage.getString("scryve.cardDb.collection.v1.e-huge")).toBeUndefined()
  })

  it("restores a later write's before-image before an older, larger value under quota", () => {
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
    localCardDb.upsertCollectionEntry({ ...base, id: "e1", updatedAt: 1, notes: "a".repeat(10) })
    localCardDb.upsertBinder(
      { id: "pb", kind: "binder", name: "b".repeat(80), createdAt: 1, updatedAt: 1 },
      LOCAL_COLLECTION_SCOPE,
    )
    limit = usage() + 10

    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e1",
          updatedAt: 2,
          notes: "c".repeat(15),
        })
        localCardDb.deleteBinder("pb", LOCAL_COLLECTION_SCOPE)
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e1",
          updatedAt: 3,
          notes: "d".repeat(95),
        })
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e3",
          updatedAt: 4,
          notes: "f".repeat(200),
        })
      }),
    ).toThrow("quota exceeded")
    setSpy.mockRestore()
    removeSpy.mockRestore()

    expect(localCardDb.getCollectionEntry("e1")).toMatchObject({ notes: "a".repeat(10) })
    expect(localCardDb.listBinders(undefined, LOCAL_COLLECTION_SCOPE)).toMatchObject([
      { id: "pb", name: "b".repeat(80) },
    ])
    expect(localCardDb.getCollectionEntry("e3")).toBeUndefined()
  })

  it("restores every write when a transaction hits a quota limit mid-way", () => {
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
    localCardDb.upsertCollectionEntry({ ...base, id: "e1", updatedAt: 1, notes: "x".repeat(600) })
    limit = usage() + 300

    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.upsertCollectionEntry({ ...base, id: "e1", updatedAt: 2, notes: "z" })
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e2",
          updatedAt: 3,
          notes: "y".repeat(600),
        })
        localCardDb.upsertCollectionEntry({
          ...base,
          id: "e3",
          updatedAt: 4,
          notes: "v".repeat(300),
        })
      }),
    ).toThrow("quota exceeded")
    setSpy.mockRestore()
    removeSpy.mockRestore()

    expect(localCardDb.getCollectionEntry("e1")).toMatchObject({ notes: "x".repeat(600) })
    expect(localCardDb.getCollectionEntry("e2")).toBeUndefined()
    expect(localCardDb.getCollectionEntry("e3")).toBeUndefined()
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
