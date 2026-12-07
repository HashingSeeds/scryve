import { Platform, AppState, type AppStateStatus } from "react-native"
import { act } from "@testing-library/react-native"
import { render, waitFor } from "@testing-library/react-native"

import {
  currentCollectionClaim,
  decideCollectionClaim,
} from "@/features/collection/collectionClaim"
import {
  pendingSyncRecords,
  readSyncState,
  writeSyncState,
} from "@/features/collection/collectionOutbox"
import {
  addCollectionCard,
  listCollectionEntries,
  setCollectionScope,
  updateCollectionEntry,
} from "@/features/collection/collectionStore"
import { resetConnectedProfileBootstrapForTests } from "@/features/connected/useConnectedProfile"
import { scopedOwnerId } from "@/features/decks/decksSync"
import { localCardDb } from "@/storage/localDb"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "@/storage/localDbTypes"

import { CollectionSyncSession } from "./CollectionSyncSession"

const mockStart = jest.fn((..._args: unknown[]) => () => {})
const mockSyncCurrent = jest.fn<Promise<string>, [object]>()
const mockClient = { url: "https://example.convex.cloud" }
let mockPro = false
let mockRevenueCatState: {
  configured?: boolean
  isLoading?: boolean
  customerInfo?: object | null
} = {}

jest.mock("@clerk/expo", () => ({
  useUser: () => ({ isLoaded: true, user: { id: "owner-a", username: "Player" } }),
}))
jest.mock("convex/react", () => ({
  useConvex: () => mockClient,
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useMutation: () => mockSyncCurrent,
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  useRevenueCat: () => ({ isCountPro: mockPro, ...mockRevenueCatState }),
}))
jest.mock("./collectionSync", () => ({
  startCollectionSync: (...args: unknown[]) => mockStart(...args),
}))

describe("CollectionSyncSession", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetConnectedProfileBootstrapForTests()
    mockSyncCurrent.mockResolvedValue("user-id")
    mockRevenueCatState = {}
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    localCardDb.clearAll()
  })

  afterEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    jest.restoreAllMocks()
  })

  it("makes no calls for a free account", async () => {
    mockPro = false
    render(<CollectionSyncSession ownerId="owner-a" />)
    await waitFor(() => expect(mockSyncCurrent).not.toHaveBeenCalled())
    expect(mockStart).not.toHaveBeenCalled()
  })

  it("leaves a Pro account's collection unsynced on web", async () => {
    mockPro = true
    jest.replaceProperty(Platform, "OS", "web")
    render(<CollectionSyncSession ownerId="owner-a" />)
    await waitFor(() => expect(mockSyncCurrent).not.toHaveBeenCalled())
    expect(mockStart).not.toHaveBeenCalled()
  })

  it("gathers legacy rows on a foreground resume", async () => {
    const subscriptions: ((state: AppStateStatus) => void)[] = []
    const addEventListener = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation((_, listener) => {
        subscriptions.push(listener)
        return { remove: () => {} }
      })
    localCardDb.upsertCollectionEntry(
      {
        id: "legacy-1",
        game: "mtg",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        name: "Sol Ring",
        setCode: "FDN",
        collectorNumber: "259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
        quantity: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      LEGACY_COLLECTION_SCOPE,
    )
    const moves = jest.spyOn(localCardDb, "moveCollectionScope").mockReturnValue(false)
    const view = render(<CollectionSyncSession ownerId="owner-a" />)
    expect(localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE })).toHaveLength(
      1,
    )
    moves.mockRestore()
    act(() => {
      subscriptions[0]("active")
    })
    addEventListener.mockRestore()

    expect(localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })).toHaveLength(
      1,
    )
    expect(localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE })).toHaveLength(
      0,
    )
    expect(currentCollectionClaim()).toMatchObject({ scope: expect.stringContaining("owner-a") })

    view.unmount()
    expect(currentCollectionClaim()).toBeUndefined()
  })

  it("starts syncing a Pro account once its profile is ready", async () => {
    mockPro = true
    render(<CollectionSyncSession ownerId="owner-a" />)
    await waitFor(() =>
      expect(mockStart).toHaveBeenCalledWith(
        mockClient,
        "owner-a",
        expect.stringContaining("owner-a"),
      ),
    )
  })

  it("writes zero outbox keys across 500 edits for a free mobile signed-in user while still allowing claim adoption", () => {
    mockPro = false
    mockRevenueCatState = { configured: true, isLoading: false, customerInfo: {} }
    const scope = scopedOwnerId("owner-free", mockClient.url)

    addCollectionCard({
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "FDN",
      collectorNumber: "259",
      quantity: 1,
    })
    setCollectionScope(scope)
    render(<CollectionSyncSession ownerId="owner-free" />)

    const claim = currentCollectionClaim()
    expect(claim).toMatchObject({ scope, cards: 1 })
    act(() => {
      decideCollectionClaim(claim!, "add")
    })
    expect(listCollectionEntries({ game: "mtg" })).toHaveLength(1)

    for (let i = 0; i < 500; i += 1) {
      const entry = addCollectionCard({
        game: "mtg",
        cardId: `oracle-card-${i}`,
        printingId: `fdn-${i}`,
        name: `Card ${i}`,
        setCode: "FDN",
        collectorNumber: String(i + 1),
        quantity: 1,
      })
      updateCollectionEntry(entry.id, { quantity: 2 })
    }

    expect(readSyncState(scope)).toBeUndefined()
    expect(pendingSyncRecords(scope, 1000)).toEqual([])
    expect(
      localCardDb
        .getAllKvKeys()
        .filter((key) => key.startsWith("scryve.collectionSync.v1.outbox.")),
    ).toEqual([])
  })

  it("writes zero outbox keys across 500 edits for a signed-in web user and clears leaked outbox entries", () => {
    mockPro = true
    jest.replaceProperty(Platform, "OS", "web")
    const scope = scopedOwnerId("owner-web", mockClient.url)

    writeSyncState(scope, { cursor: 0, uploaded: false })
    localCardDb.setKv(
      `scryve.collectionSync.v1.outbox.${scope}/collectionEntry:stale-1`,
      JSON.stringify({ id: "stale-1" }),
    )

    setCollectionScope(scope)
    render(<CollectionSyncSession ownerId="owner-web" />)

    expect(readSyncState(scope)).toBeUndefined()
    expect(pendingSyncRecords(scope, 1000)).toEqual([])

    for (let i = 0; i < 500; i += 1) {
      const entry = addCollectionCard({
        game: "mtg",
        cardId: `oracle-web-${i}`,
        printingId: `fdn-${i}`,
        name: `Web Card ${i}`,
        setCode: "FDN",
        collectorNumber: String(i + 1),
        quantity: 1,
      })
      updateCollectionEntry(entry.id, { quantity: 3 })
    }

    expect(readSyncState(scope)).toBeUndefined()
    expect(pendingSyncRecords(scope, 1000)).toEqual([])
    expect(
      localCardDb
        .getAllKvKeys()
        .filter((key) => key.startsWith("scryve.collectionSync.v1.outbox.")),
    ).toEqual([])
  })

  it("clears leaked never-uploaded outbox on confirmed free mobile without touching lapsed-Pro sync state", () => {
    mockPro = false
    mockRevenueCatState = { configured: true, isLoading: false, customerInfo: {} }

    const leakedScope = scopedOwnerId("owner-leaked", mockClient.url)
    writeSyncState(leakedScope, { cursor: 0, uploaded: false })
    localCardDb.setKv(
      `scryve.collectionSync.v1.outbox.${leakedScope}/collectionEntry:leaked-1`,
      JSON.stringify({ id: "leaked-1" }),
    )
    const first = render(<CollectionSyncSession ownerId="owner-leaked" />)
    expect(readSyncState(leakedScope)).toBeUndefined()
    expect(pendingSyncRecords(leakedScope, 10)).toEqual([])
    first.unmount()

    const lapsedScope = scopedOwnerId("owner-lapsed", mockClient.url)
    writeSyncState(lapsedScope, { cursor: 14, uploaded: true })
    localCardDb.setKv(
      `scryve.collectionSync.v1.outbox.${lapsedScope}/collectionEntry:queued-1`,
      JSON.stringify({ id: "queued-1" }),
    )
    render(<CollectionSyncSession ownerId="owner-lapsed" />)
    expect(readSyncState(lapsedScope)).toEqual({ cursor: 14, uploaded: true })
    expect(pendingSyncRecords(lapsedScope, 10)).toHaveLength(1)
  })

  it("preserves queued binder deletions when first-sync state is ambiguous on native without leaving the outbox armed", () => {
    mockPro = false
    mockRevenueCatState = { configured: true, isLoading: false, customerInfo: {} }

    const scope = scopedOwnerId("owner-binder-del", mockClient.url)
    writeSyncState(scope, { cursor: 0, uploaded: false })
    localCardDb.setKv(
      `scryve.collectionSync.v1.outbox.${scope}/binder:binder-del`,
      JSON.stringify({
        type: "binder",
        id: "binder-del",
        kind: "binder",
        name: "Trade Binder",
        createdAt: 1,
        updatedAt: 9,
        deletedAt: 9,
      }),
    )
    localCardDb.setKv(
      `scryve.collectionSync.v1.outbox.${scope}/collectionEntry:leaked-entry`,
      JSON.stringify({ type: "collectionEntry", id: "leaked-entry" }),
    )

    setCollectionScope(scope)
    render(<CollectionSyncSession ownerId="owner-binder-del" />)
    expect(readSyncState(scope)).toBeUndefined()
    expect(pendingSyncRecords(scope, 10)).toEqual([
      expect.objectContaining({ type: "binder", id: "binder-del", deletedAt: 9 }),
    ])

    addCollectionCard({
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "FDN",
      collectorNumber: "259",
      quantity: 1,
    })
    expect(pendingSyncRecords(scope, 10)).toEqual([
      expect.objectContaining({ type: "binder", id: "binder-del", deletedAt: 9 }),
    ])
  })

  it("offers migrated v4 rows explicitly to a lapsed-Pro account whose scope is empty", () => {
    mockPro = false
    mockRevenueCatState = { configured: true, isLoading: false, customerInfo: {} }

    const entry = addCollectionCard({
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "FDN",
      collectorNumber: "259",
      quantity: 3,
    })
    localCardDb.setKv(
      "scryve.collectionSync.v1.claimMigrated",
      JSON.stringify([`collectionEntry:${entry.id}`]),
    )

    const neverProScope = scopedOwnerId("owner-never-pro", mockClient.url)
    setCollectionScope(neverProScope)
    const neverProView = render(<CollectionSyncSession ownerId="owner-never-pro" />)
    expect(currentCollectionClaim()).toBeUndefined()
    neverProView.unmount()

    const lapsedScope = scopedOwnerId("owner-lapsed-beta", mockClient.url)
    writeSyncState(lapsedScope, { cursor: 0, uploaded: true })
    setCollectionScope(lapsedScope)
    const lapsedView = render(<CollectionSyncSession ownerId="owner-lapsed-beta" />)
    const claim = currentCollectionClaim()
    expect(claim).toMatchObject({ scope: lapsedScope, cards: 3 })

    act(() => {
      decideCollectionClaim(claim!, "add")
    })
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([{ id: entry.id, quantity: 3 }])
    expect(currentCollectionClaim()).toBeUndefined()
    lapsedView.unmount()
  })
})
