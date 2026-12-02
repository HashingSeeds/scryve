import { Platform } from "react-native"
import { render, waitFor } from "@testing-library/react-native"

import { resetConnectedProfileBootstrapForTests } from "@/features/connected/useConnectedProfile"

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
