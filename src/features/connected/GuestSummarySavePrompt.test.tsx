import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { GuestSummarySavePrompt } from "./GuestSummarySavePrompt"

const mockOpenAuth = jest.fn()
const mockSyncCurrent = jest.fn()
const mockClaimGuestSeat = jest.fn()
const mockRemoveGuestSession = jest.fn()

let mockIsSignedIn = false
let mockIsAuthenticated = false
let mockIsUserLoaded = true
let mockUser: { username?: string | null; imageUrl?: string } | null = null

jest.mock("@clerk/expo", () => ({
  useUser: () => ({ isLoaded: mockIsUserLoaded, user: mockUser }),
}))

jest.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: mockIsAuthenticated, isLoading: false }),
  useMutation: (ref: string) =>
    ref === "users:syncCurrent" ? mockSyncCurrent : mockClaimGuestSeat,
}))

jest.mock("../../../convex/_generated/api", () => ({
  api: {
    users: { syncCurrent: "users:syncCurrent" },
    games: { claimGuestSeat: "games:claimGuestSeat" },
  },
}))

jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({
    configured: true,
    isSignedIn: mockIsSignedIn,
    openAuth: mockOpenAuth,
  }),
}))

jest.mock("@/features/connected/guestSession", () => ({
  removeGuestSession: (...args: unknown[]) => mockRemoveGuestSession(...args),
}))

function renderPrompt() {
  return render(
    <ThemeProvider initialContext="light">
      <GuestSummarySavePrompt publicId="game-1" guestToken="guest-token-1" />
    </ThemeProvider>,
  )
}

describe("GuestSummarySavePrompt", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsSignedIn = false
    mockIsAuthenticated = false
    mockIsUserLoaded = true
    mockUser = null
    mockSyncCurrent.mockResolvedValue(undefined)
    mockClaimGuestSeat.mockResolvedValue({ claimed: true })
  })

  it("opens auth when a guest taps sign in to save", () => {
    const view = renderPrompt()

    fireEvent.press(view.getByTestId("guest-summary-sign-in"))

    expect(mockOpenAuth).toHaveBeenCalledTimes(1)
    expect(mockSyncCurrent).not.toHaveBeenCalled()
    expect(mockClaimGuestSeat).not.toHaveBeenCalled()
  })

  it("syncs the profile before claiming the guest seat once authenticated and loaded", async () => {
    const order: string[] = []
    mockSyncCurrent.mockImplementation(async () => {
      order.push("sync")
    })
    mockClaimGuestSeat.mockImplementation(async () => {
      order.push("claim")
      return { claimed: true }
    })
    mockIsSignedIn = true
    mockIsAuthenticated = true
    mockUser = { username: "ada", imageUrl: "https://example.com/ada.png" }

    const view = renderPrompt()

    await waitFor(() => expect(view.getByTestId("guest-summary-saved")).toBeTruthy())
    expect(order).toEqual(["sync", "claim"])
    expect(mockSyncCurrent).toHaveBeenCalledWith({
      displayName: "ada",
      avatarUrl: "https://example.com/ada.png",
      username: "ada",
    })
    expect(mockClaimGuestSeat).toHaveBeenCalledWith({
      publicId: "game-1",
      guestToken: "guest-token-1",
    })
    expect(mockRemoveGuestSession).toHaveBeenCalledWith("game-1")
  })

  it("shows a retry action when claiming fails", async () => {
    mockClaimGuestSeat.mockRejectedValueOnce(new Error("Temporary failure"))
    mockIsSignedIn = true
    mockIsAuthenticated = true
    mockUser = { username: "ada" }

    const view = renderPrompt()

    await waitFor(() => expect(view.getByTestId("guest-summary-retry")).toBeTruthy())
    expect(mockRemoveGuestSession).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("guest-summary-retry"))

    await waitFor(() => expect(view.getByTestId("guest-summary-saved")).toBeTruthy())
    expect(mockClaimGuestSeat).toHaveBeenCalledTimes(2)
    expect(mockRemoveGuestSession).toHaveBeenCalledWith("game-1")
  })
})
