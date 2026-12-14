import type { ReactNode } from "react"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import {
  ConnectedProfileProvider,
  resetConnectedProfileBootstrapForTests,
  useConnectedProfile,
} from "./useConnectedProfile"

let mockUserLoaded = true
let mockUserId: string | undefined = "user-a"
let mockSocketConnected = true
let mockConvexAuthenticated = true
let mockConvexLoading = false
let mockConvexRefreshing = false
let mockAuthRecovering = false
const mockSyncCurrent = jest.fn<
  Promise<string>,
  [{ displayName: string; avatarUrl?: string; username?: string }]
>()

jest.mock("@clerk/expo", () => ({
  useUser: () => ({
    isLoaded: mockUserLoaded,
    user: mockUserId
      ? {
          id: mockUserId,
          fullName: mockUserId === "user-a" ? "Ada" : "Bea",
          username: mockUserId === "user-a" ? "ada_lovelace" : "bea_smith",
          imageUrl: `https://example.test/${mockUserId}.png`,
        }
      : null,
  }),
}))
jest.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: mockConvexAuthenticated,
    isLoading: mockConvexLoading,
    isRefreshing: mockConvexRefreshing,
  }),
  useConvexConnectionState: () => ({ isWebSocketConnected: mockSocketConnected }),
  useMutation: () => mockSyncCurrent,
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: { users: { syncCurrent: "users.syncCurrent" } },
}))

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ConnectedProfileProvider authRecovering={mockAuthRecovering}>
      {children}
    </ConnectedProfileProvider>
  )
}

describe("useConnectedProfile", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetConnectedProfileBootstrapForTests()
    mockUserLoaded = true
    mockUserId = "user-a"
    mockSocketConnected = true
    mockConvexAuthenticated = true
    mockConvexLoading = false
    mockConvexRefreshing = false
    mockAuthRecovering = false
    mockSyncCurrent.mockResolvedValue("convex-user-a")
  })

  it.each([
    [
      "a signed-out Clerk session",
      () => (mockUserId = undefined),
      { status: "error", reason: "signedOut" },
    ],
    [
      "Convex authentication loading",
      () => {
        mockConvexAuthenticated = false
        mockConvexLoading = true
      },
      { status: "loading", reason: "authentication", profile: { userId: "user-a" } },
    ],
    [
      "Clerk session loading",
      () => (mockUserLoaded = false),
      { status: "loading", reason: "session" },
    ],
    [
      "offline with the known account and a retry",
      () => (mockSocketConnected = false),
      { status: "offline", profile: { userId: "user-a" }, retry: expect.any(Function) },
    ],
    [
      "a Convex authentication refresh",
      () => (mockConvexRefreshing = true),
      { status: "loading", reason: "authentication" },
    ],
    [
      "offline when authentication refresh starts without a connection",
      () => {
        mockSocketConnected = false
        mockConvexRefreshing = true
      },
      { status: "offline" },
    ],
  ])("reports %s without starting a sync", (_case, setup, expected) => {
    setup()
    const { result } = renderHook(useConnectedProfile, { wrapper })

    expect(result.current).toMatchObject(expected)
    expect(mockSyncCurrent).not.toHaveBeenCalled()
  })

  it("becomes ready after syncing the current Clerk profile", async () => {
    const { result } = renderHook(useConnectedProfile, { wrapper })

    expect(result.current).toMatchObject({ status: "loading", reason: "profile" })
    await waitFor(() => expect(result.current).toMatchObject({ status: "ready" }))
    expect(mockSyncCurrent).toHaveBeenCalledWith({
      displayName: "ada_lovelace",
      avatarUrl: "https://example.test/user-a.png",
      username: "ada_lovelace",
    })
  })

  it("returns to authentication loading when refresh starts after profile sync", async () => {
    const { result, rerender } = renderHook(useConnectedProfile, { wrapper })
    await waitFor(() => expect(result.current).toMatchObject({ status: "ready" }))

    mockConvexRefreshing = true
    rerender(undefined)

    expect(result.current).toMatchObject({ status: "loading", reason: "authentication" })
  })

  it("retries a failed profile sync", async () => {
    mockSyncCurrent
      .mockRejectedValueOnce(new Error("Profile sync failed"))
      .mockResolvedValueOnce("convex-user-a")
    const { result } = renderHook(useConnectedProfile, { wrapper })

    await waitFor(() =>
      expect(result.current).toMatchObject({
        status: "error",
        reason: "sync",
        message: "Profile sync failed",
      }),
    )
    act(() => result.current.retry())

    await waitFor(() => expect(result.current).toMatchObject({ status: "ready" }))
    expect(mockSyncCurrent).toHaveBeenCalledTimes(2)
  })

  it("withholds account A readiness while account B syncs", async () => {
    const { result, rerender } = renderHook(useConnectedProfile, { wrapper })
    await waitFor(() => expect(result.current).toMatchObject({ status: "ready" }))

    let resolveAccountB!: (value: string) => void
    mockSyncCurrent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAccountB = resolve
        }),
    )
    mockUserId = "user-b"
    rerender(undefined)

    expect(result.current).toMatchObject({
      status: "loading",
      reason: "profile",
      profile: { userId: "user-b" },
    })
    await act(async () => resolveAccountB("convex-user-b"))
    expect(result.current).toMatchObject({
      status: "ready",
      profile: { userId: "user-b" },
    })
  })

  it("stays in authentication loading while silent recovery is in flight and uses plain copy when rejected", () => {
    mockConvexAuthenticated = false
    mockAuthRecovering = true
    const { result, rerender } = renderHook(useConnectedProfile, { wrapper })

    expect(result.current).toMatchObject({ status: "loading", reason: "authentication" })

    mockAuthRecovering = false
    rerender(undefined)
    expect(result.current).toMatchObject({
      status: "error",
      reason: "authentication",
      message: "Couldn't verify your session. Try signing in again.",
    })
  })
})
