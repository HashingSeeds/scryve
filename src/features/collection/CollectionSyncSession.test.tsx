import { Platform, AppState, type AppStateStatus } from "react-native"
import { act } from "@testing-library/react-native"
import { render, waitFor } from "@testing-library/react-native"

import { currentCollectionClaim } from "@/features/collection/collectionClaim"
import { resetConnectedProfileBootstrapForTests } from "@/features/connected/useConnectedProfile"
import { localCardDb } from "@/storage/localDb"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "@/storage/localDbTypes"

import { CollectionSyncSession } from "./CollectionSyncSession"

const mockStart = jest.fn((..._args: unknown[]) => () => {})
const mockSyncCurrent = jest.fn<Promise<string>, [object]>()
const mockClient = { url: "https://example.convex.cloud" }
let mockPro = false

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
  useRevenueCat: () => ({ isCountPro: mockPro }),
}))
jest.mock("./collectionSync", () => ({
  startCollectionSync: (...args: unknown[]) => mockStart(...args),
}))

describe("CollectionSyncSession", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetConnectedProfileBootstrapForTests()
    mockSyncCurrent.mockResolvedValue("user-id")
    localCardDb.clearAll()
  })

  afterEach(() => {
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
    // why: a full store keeps the mount-time gather from moving the row, so only the foreground retry can.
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
    // why: the foreground re-offer makes the gathered row decidable for the signed-in account.
    expect(currentCollectionClaim()).toMatchObject({ scope: expect.stringContaining("owner-a") })

    // why: signing out must clear a foreground-created claim, or Add could move cards into the previous account.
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
})
