import { createElement } from "react"
import { AppState, type AppStateStatus } from "react-native"
import { act, render } from "@testing-library/react-native"

import {
  currentCollectionClaim,
  decideCollectionClaim,
  offerCollectionClaim,
  watchForegroundForLegacyClaim,
} from "@/features/collection/collectionClaim"
import { CollectionSyncSession } from "@/features/collection/CollectionSyncSession"
import { storage } from "@/utils/storage"

import { localCardDb } from "./localDb.web"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "./localDbTypes"

jest.mock("@/storage/localDb", () => require("./localDb.web"))
jest.mock("@clerk/expo", () => ({
  useUser: () => ({ isLoaded: true, user: { id: "owner-a" } }),
}))
jest.mock("convex/react", () => ({
  useConvex: () => ({ url: "https://example.convex.cloud" }),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useMutation: () => jest.fn(),
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  ...jest.requireActual("@/features/billing/RevenueCatContext"),
  useRevenueCat: () => ({ isCountPro: true }),
  RevenueCatProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock("@/features/connected/useConnectedProfile", () => ({
  ConnectedProfileProvider: ({ children }: { children: React.ReactNode }) => children,
  useConnectedProfile: () => ({ status: "ready", profile: { userId: "owner-a" } }),
}))
jest.mock("@/features/decks/decksSync", () => ({
  scopedOwnerId: (id: string) => `scope-${id}`,
}))
jest.mock("@/features/collection/collectionSync", () => ({
  startCollectionSync: () => () => {},
}))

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

  it("gathers stuck v1 records on a signed-out foreground event", () => {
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
    jest.spyOn(storage, "set").mockImplementation((key, value) => {
      const size = typeof value === "string" ? value.length : String(value).length
      const others = usage() - (sizes.get(key) ?? 0)
      if (others + size > limit) throw new Error("quota exceeded")
      originalSet(key, value)
      sizes.set(key, size)
    })
    jest.spyOn(storage, "remove").mockImplementation((key) => {
      originalRemove(key)
      sizes.delete(key)
      return true
    })
    storage.set("scryve.cardDb.collection.v1.e-stuck", JSON.stringify({ ...base, id: "e-stuck" }))
    limit = usage()

    const listeners: ((state: AppStateStatus) => void)[] = []
    const watchSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, listener) => {
      listeners.push(listener)
      return { remove: () => {} }
    })
    const stopWatching = watchForegroundForLegacyClaim()
    limit = Number.MAX_SAFE_INTEGER
    listeners.at(-1)?.("active")
    watchSpy.mockRestore()
    jest.restoreAllMocks()
    stopWatching()

    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual(["e-stuck"])
    expect(storage.getString("scryve.cardDb.collection.v1.e-stuck")).toBeUndefined()
  })

  it("recovers stuck legacy records through the session's foreground offer", () => {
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
    limit = usage() + 100

    const listeners: ((state: AppStateStatus) => void)[] = []
    const appStateSpy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation((_, listener) => {
        listeners.push(listener)
        return { remove: () => {} }
      })
    const view = render(createElement(CollectionSyncSession, { ownerId: "owner-a" }))
    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual([])

    limit = Number.MAX_SAFE_INTEGER
    act(() => {
      listeners.at(-1)?.("active")
    })
    appStateSpy.mockRestore()

    expect(
      localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }).map(({ id }) => id),
    ).toEqual(["e-small", "e-big"])
    expect(storage.getString("scryve.cardDb.collection.v1.e-big")).toBeUndefined()
    expect(currentCollectionClaim()).toMatchObject({
      scope: "scope-owner-a",
      cards: 2,
    })
    view.unmount()
    expect(currentCollectionClaim()).toBeUndefined()
    setSpy.mockRestore()
    removeSpy.mockRestore()
  })

  it.each(["add", "keep"] as const)(
    "applies %s only to cards another tab left alone since the offer",
    (decision) => {
      const entry = (id: string, quantity: number, updatedAt: number) => ({
        id,
        game: "mtg",
        cardId: id,
        printingId: id,
        name: id,
        setCode: "cmm",
        collectorNumber: "1",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
        quantity,
        createdAt: 1,
        updatedAt,
      })
      localCardDb.upsertCollectionEntries([entry("same", 1, 1), entry("edited", 1, 1)])
      offerCollectionClaim(`scope-tab-${decision}`, jest.fn())
      const claim = currentCollectionClaim()
      localCardDb.upsertCollectionEntries([entry("edited", 5, 2), entry("added", 7, 2)])
      decideCollectionClaim(claim!, decision)

      expect(currentCollectionClaim()).toMatchObject({ cards: 12 })
      expect(
        localCardDb
          .listCollectionEntries({ ownerScope: `scope-tab-${decision}` })
          .map(({ id }) => id),
      ).toEqual(decision === "add" ? ["same"] : [])
      decideCollectionClaim(currentCollectionClaim()!, "later")
    },
  )

  it("keeps a place signed out while a card another tab changed is still in it", () => {
    const place = { kind: "binder" as const, game: "mtg", createdAt: 1, updatedAt: 1 }
    const card = {
      id: "ring",
      game: "mtg",
      cardId: "ring",
      printingId: "ring",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "1",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      binderId: "box",
      createdAt: 1,
      updatedAt: 1,
    }
    localCardDb.upsertBinder({ ...place, id: "box", name: "Box" })
    localCardDb.upsertBinder({ ...place, id: "empty", name: "Empty" })
    localCardDb.upsertCollectionEntry(card)
    offerCollectionClaim("scope-place", jest.fn())
    const claim = currentCollectionClaim()
    localCardDb.upsertCollectionEntry({ ...card, quantity: 2, updatedAt: 2 })
    decideCollectionClaim(claim!, "add")

    expect(localCardDb.listCollectionEntries()).toMatchObject([{ quantity: 2, binderId: "box" }])
    expect(localCardDb.listBinders()).toMatchObject([{ name: "Box" }])
    decideCollectionClaim(currentCollectionClaim()!, "later")
  })

  it("keeps a place and a card another tab edits in the middle of the move", () => {
    const place = { id: "box", kind: "binder" as const, game: "mtg", createdAt: 1 }
    const ring = {
      id: "ring",
      game: "mtg",
      cardId: "ring",
      printingId: "ring",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "1",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      binderId: "box",
      createdAt: 1,
      updatedAt: 3,
    }
    localCardDb.upsertBinder({ ...place, name: "Stale", updatedAt: 3 })
    localCardDb.upsertBinder({ ...place, name: "Account", updatedAt: 4 }, "scope-tab")
    localCardDb.upsertCollectionEntry(ring)
    localCardDb.upsertCollectionEntry({ ...ring, quantity: 5, updatedAt: 4 }, "scope-tab")
    offerCollectionClaim("scope-tab", jest.fn())
    const claim = currentCollectionClaim()

    const getBinder = localCardDb.getBinder.bind(localCardDb)
    jest.spyOn(localCardDb, "getBinder").mockImplementation((id, scope) => {
      if (scope === "scope-tab")
        localCardDb.upsertBinder({ ...place, name: "Tab rename", updatedAt: 5 })
      return getBinder(id, scope)
    })
    const getEntry = localCardDb.getCollectionEntry.bind(localCardDb)
    jest.spyOn(localCardDb, "getCollectionEntry").mockImplementation((id, options) => {
      if (options?.ownerScope === "scope-tab")
        localCardDb.upsertCollectionEntry({ ...ring, quantity: 2, updatedAt: 5 })
      return getEntry(id, options)
    })
    decideCollectionClaim(claim!, "add")

    expect(localCardDb.listBinders()).toMatchObject([{ name: "Tab rename" }])
    expect(localCardDb.listBinders(undefined, "scope-tab")).toMatchObject([{ name: "Account" }])
    expect(localCardDb.listCollectionEntries()).toMatchObject([{ quantity: 2 }])
    expect(localCardDb.listCollectionEntries({ ownerScope: "scope-tab" })).toMatchObject([
      { quantity: 5 },
    ])
    expect(currentCollectionClaim()).toMatchObject({ cards: 2 })
    decideCollectionClaim(currentCollectionClaim()!, "later")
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

  it("clears collection sync KV keys in clearAll without removing unrelated app storage", () => {
    localCardDb.setKv("scryve.collectionSync.v1.state.scope-a", '{"cursor":4,"uploaded":true}')
    localCardDb.setKv("scryve.collectionSync.v1.active", "scope-a")
    localCardDb.setKv(
      "scryve.collectionSync.v1.outbox.scope-a/collectionEntry:e1",
      '{"type":"collectionEntry","id":"e1"}',
    )
    localCardDb.setKv("scryve.collectionSync.v1.claimMigrated", '["collectionEntry:e1"]')
    localCardDb.setKv("scryve.collectionSync.v1.claimDeclined.scope-a", '["collectionEntry:e2"]')
    storage.set("scryve.app.preference.v1", "dark")

    localCardDb.clearAll()

    expect(localCardDb.getKv("scryve.collectionSync.v1.state.scope-a")).toBeUndefined()
    expect(localCardDb.getKv("scryve.collectionSync.v1.active")).toBeUndefined()
    expect(
      localCardDb.getKv("scryve.collectionSync.v1.outbox.scope-a/collectionEntry:e1"),
    ).toBeUndefined()
    expect(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated")).toBeUndefined()
    expect(localCardDb.getKv("scryve.collectionSync.v1.claimDeclined.scope-a")).toBeUndefined()
    expect(storage.getString("scryve.app.preference.v1")).toBe("dark")
  })

  it("persists transfer receipts transactionally on web and clears them in clearAll", () => {
    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.setTransferReceipt("op-web-abort", '[{"quantity":1}]', 10)
        throw new Error("abort web tx")
      }),
    ).toThrow("abort web tx")
    expect(localCardDb.getTransferReceipt("op-web-abort")).toBeUndefined()

    localCardDb.transaction(() => {
      localCardDb.setTransferReceipt("op-web-ok", '[{"quantity":2}]', 20)
    })
    expect(localCardDb.getTransferReceipt("op-web-ok")).toBe('[{"quantity":2}]')

    localCardDb.deleteTransferReceipt("op-web-ok")
    expect(localCardDb.getTransferReceipt("op-web-ok")).toBeUndefined()

    localCardDb.setTransferReceipt("op-web-clear", "[]", 30)
    localCardDb.clearAll()
    expect(localCardDb.getTransferReceipt("op-web-clear")).toBeUndefined()
  })

  it("prunes web transfer receipts to the 128 newest entries", () => {
    for (let i = 0; i < 140; i++) {
      localCardDb.setTransferReceipt(`op-cap-${i}`, `[{"i":${i}}]`, 1000 + i)
    }
    expect(localCardDb.getTransferReceipt("op-cap-0")).toBeUndefined()
    expect(localCardDb.getTransferReceipt("op-cap-11")).toBeUndefined()
    expect(localCardDb.getTransferReceipt("op-cap-12")).toBe('[{"i":12}]')
    expect(localCardDb.getTransferReceipt("op-cap-139")).toBe('[{"i":139}]')
  })

  it("lists kv keys by prefix in ascending order with limit parity on web", () => {
    localCardDb.setKv("scryve.outbox.a/c", "1")
    localCardDb.setKv("scryve.outbox.a/a", "2")
    localCardDb.setKv("scryve.outbox.a/b", "3")
    localCardDb.setKv("scryve.outbox.a0", "4")
    localCardDb.setKv("wild%card_1\\x", "5")
    localCardDb.setKv("wildXcardY1\\x", "6")

    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/")).toEqual([
      "scryve.outbox.a/a",
      "scryve.outbox.a/b",
      "scryve.outbox.a/c",
    ])
    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/", 2)).toEqual([
      "scryve.outbox.a/a",
      "scryve.outbox.a/b",
    ])
    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/", 0)).toEqual([])
    expect(localCardDb.listKvKeysByPrefix("wild%card_1\\")).toEqual(["wild%card_1\\x"])
  })
})
