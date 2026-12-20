import { createContext, type ReactNode } from "react"
import { fireEvent, render, waitFor } from "@testing-library/react-native"
import { ConvexError } from "convex/values"

import { resetAutoAssignUsernameForTests } from "@/features/connected/autoAssignUsername"
import { clearGuestSessions } from "@/features/connected/guestSession"
import { resetConnectedProfileBootstrapForTests } from "@/features/connected/useConnectedProfile"
import { localGameRepository } from "@/features/game/localPersistence"

import {
  connectedHarness as mockConnectedHarness,
  resetConnectedHarness,
  mockClaimSeat,
  themed,
} from "./support/connectedHarness"
import DecksRoute from "../src/app/connected/decks"
import JoinRoute from "../src/app/connected/join"
import HistoryRoute from "../src/app/history"

const mockOpenAuth = jest.fn()
const mockAuthContext = createContext({
  configured: true,
  isLoaded: false,
  isSignedIn: false,
  openAuth: mockOpenAuth,
  userId: undefined as string | undefined,
})
let mockUsername: string | null = "alex"
const mockUserUpdate = jest.fn(async ({ username }: { username: string }) => {
  mockUsername = username
  return { username }
})
const mockUserReload = jest.fn(async () => undefined)
const mockConvexAction = jest.fn(async (ref: string, args?: { username?: string }) => {
  if (ref === "users.ensureUsername") {
    mockUsername = "clever-otter-42"
    return { status: "assigned", username: "clever-otter-42" }
  }
  const next = args?.username ?? "swift-falcon-09"
  mockUsername = next
  return { status: "saved", username: next }
})
let mockSearchParams: Record<string, string> = {}
const mockConvexClient = {
  url: "https://example.convex.cloud",
  action: mockConvexAction,
  query: jest.fn(async () => ({
    ownerId: mockConnectedHarness.userId,
    page: [],
    isDone: true,
    continueCursor: "",
  })),
  watchQuery: jest.fn(() => ({ onUpdate: jest.fn(() => jest.fn()) })),
}

jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () =>
    jest.requireActual<typeof import("react")>("react").useContext(mockAuthContext),
}))
jest.mock("@/features/lan/NearbyGameList", () => ({ NearbyGameList: () => null }))
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), dismissTo: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockSearchParams,
  useRoute: () => ({ key: "decks" }),
  useFocusEffect: (effect: () => void) => {
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect])
  },
}))
jest.mock("expo-router/react-navigation", () => ({
  ...jest.requireActual("expo-router/react-navigation"),
  useNavigationState: () => undefined,
}))
jest.mock("@clerk/expo", () => ({
  useUser: () => ({
    isLoaded: mockConnectedHarness.userLoaded,
    user: mockConnectedHarness.userId
      ? {
          id: mockConnectedHarness.userId,
          username: mockUsername,
          reload: mockUserReload,
          update: mockUserUpdate,
        }
      : null,
  }),
}))
jest.mock("convex/react", () => ({
  ...jest
    .requireActual<typeof import("./support/connectedHarness")>("./support/connectedHarness")
    .createConvexReactMock(),
  useConvex: () => mockConvexClient,
}))
jest.mock("../convex/_generated/api", () =>
  jest
    .requireActual<typeof import("./support/connectedHarness")>("./support/connectedHarness")
    .createGeneratedApiMock(),
)

function app(child: ReactNode, signedIn: boolean) {
  return themed(
    <mockAuthContext.Provider
      value={{
        configured: true,
        isLoaded: true,
        isSignedIn: signedIn,
        openAuth: mockOpenAuth,
        userId: mockConnectedHarness.userId,
      }}
    >
      {child}
    </mockAuthContext.Provider>,
  )
}

beforeEach(() => {
  resetConnectedHarness()
  clearGuestSessions()
  resetAutoAssignUsernameForTests()
  resetConnectedProfileBootstrapForTests()
  localGameRepository.clearActiveGame()
  mockUserReload.mockReset().mockResolvedValue(undefined)
  mockUserUpdate.mockReset().mockImplementation(async ({ username }: { username: string }) => {
    mockUsername = username
    return { username }
  })
  mockConvexAction
    .mockReset()
    .mockImplementation(async (ref: string, args?: { username?: string }) => {
      if (ref === "users.ensureUsername") {
        mockUsername = "clever-otter-42"
        return { status: "assigned", username: "clever-otter-42" }
      }
      const next = args?.username ?? "swift-falcon-09"
      mockUsername = next
      return { status: "saved", username: next }
    })
  mockUsername = null
  mockSearchParams = {}
})

it("lets a signed-out player join a Cloud game as a guest without sign-in", async () => {
  mockConnectedHarness.userId = undefined
  mockConnectedHarness.convexAuthenticated = false
  const view = render(app(<JoinRoute />, false))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  expect(mockOpenAuth).not.toHaveBeenCalled()
  expect(view.queryByText("Sign in to continue.")).toBeNull()
  expect(view.getByTestId("claim-seat-button")).toHaveTextContent("Join game")
  fireEvent.press(view.getByTestId("claim-seat-button"))
  await waitFor(() => expect(mockClaimSeat).toHaveBeenCalledTimes(1))
  expect(mockOpenAuth).not.toHaveBeenCalled()
})

it("opens sign-in from the guest limit card, then auto-assigns a username and claims", async () => {
  mockClaimSeat.mockRejectedValueOnce(
    new ConvexError({ code: "guest_rate_limited", message: "Guest play limit reached" }),
  )
  mockConnectedHarness.userId = undefined
  mockConnectedHarness.convexAuthenticated = false
  const view = render(app(<JoinRoute />, false))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  fireEvent.press(view.getByTestId("claim-seat-button"))
  await waitFor(() => expect(view.getByTestId("join-guest-rate-limit-card")).toBeTruthy())
  expect(mockOpenAuth).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("join-guest-limit-sign-in"))
  expect(mockOpenAuth).toHaveBeenCalledTimes(1)

  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  view.rerender(app(<JoinRoute />, true))
  await waitFor(() =>
    expect(mockConvexAction).toHaveBeenCalledWith("users.ensureUsername", {
      expectedClerkUserId: "user-a",
    }),
  )
  expect(view.queryByText("Choose your player username")).toBeNull()

  view.rerender(app(<JoinRoute />, true))
  await waitFor(() => expect(mockClaimSeat).toHaveBeenCalledTimes(2))
})

it("falls back to manual username setup on Join when auto-assignment fails and stays gated until Clerk publishes a username", async () => {
  mockConvexAction.mockResolvedValueOnce({ status: "failed" } as never)
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  const view = render(app(<JoinRoute />, true))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  await waitFor(() => expect(view.getByTestId("claim-seat-button")).toBeEnabled())
  fireEvent.press(view.getByTestId("claim-seat-button"))
  await waitFor(() => expect(view.getByText("Choose your player username")).toBeTruthy())

  mockConvexAction.mockResolvedValueOnce({ status: "taken" } as never)
  fireEvent.changeText(view.getByLabelText("Username"), "swift-falcon-09")
  fireEvent.press(view.getByText("Save username"))
  await waitFor(() => expect(view.getByText(/already taken/)).toBeTruthy())
  expect(mockClaimSeat).not.toHaveBeenCalled()

  fireEvent.press(view.getByText("Back to local play"))
  expect(view.getByTestId("manual-code-input").props.value).toBe("AB12CD")
  expect(mockClaimSeat).not.toHaveBeenCalled()
})

it("keeps error visible and lets the player retry or explicitly continue when a generated handle arrives during a rejected manual save", async () => {
  mockConvexAction.mockResolvedValueOnce({ status: "failed" } as never)
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  const view = render(app(<JoinRoute />, true))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  await waitFor(() => expect(view.getByTestId("claim-seat-button")).toBeEnabled())
  fireEvent.press(view.getByTestId("claim-seat-button"))
  await waitFor(() => expect(view.getByText("Choose your player username")).toBeTruthy())

  let resolveManual!: (value: unknown) => void
  mockConvexAction.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveManual = resolve
      }) as never,
  )
  fireEvent.changeText(view.getByLabelText("Username"), "sh1t-lord")
  fireEvent.press(view.getByText("Save username"))

  mockUsername = "auto-otter-01"
  view.rerender(app(<JoinRoute />, true))
  expect(view.getByText("Choose your player username")).toBeTruthy()
  expect(view.queryByText("Continue as @auto-otter-01")).toBeNull()
  expect(mockClaimSeat).not.toHaveBeenCalled()

  resolveManual({ status: "not_allowed" })
  await waitFor(() => expect(view.getByText(/not allowed/)).toBeTruthy())
  expect(view.getByText("Continue as @auto-otter-01")).toBeTruthy()
  expect(mockClaimSeat).not.toHaveBeenCalled()

  fireEvent.press(view.getByText("Continue as @auto-otter-01"))
  view.rerender(app(<JoinRoute />, true))
  await waitFor(() =>
    expect(mockClaimSeat).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "auto-otter-01" }),
    ),
  )
})

it("keeps Join gated when a generated handle arrives after a manual save is already rejected", async () => {
  mockConvexAction.mockResolvedValueOnce({ status: "failed" } as never)
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  const view = render(app(<JoinRoute />, true))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  await waitFor(() => expect(view.getByTestId("claim-seat-button")).toBeEnabled())
  fireEvent.press(view.getByTestId("claim-seat-button"))
  await waitFor(() => expect(view.getByText("Choose your player username")).toBeTruthy())

  mockConvexAction.mockResolvedValueOnce({ status: "not_allowed" } as never)
  fireEvent.changeText(view.getByLabelText("Username"), "sh1t-lord")
  fireEvent.press(view.getByText("Save username"))
  await waitFor(() => expect(view.getByText(/not allowed/)).toBeTruthy())

  mockUsername = "late-auto-02"
  view.rerender(app(<JoinRoute />, true))
  expect(view.getByText(/not allowed/)).toBeTruthy()
  expect(view.getByText("Continue as @late-auto-02")).toBeTruthy()
  expect(mockClaimSeat).not.toHaveBeenCalled()
})

it("sends a nearby QR straight to nearby games, with no code form or sign-in", () => {
  mockConnectedHarness.userId = undefined
  mockSearchParams = { code: "AB12CD", nearby: "1" }
  const view = render(app(<JoinRoute />, false))
  expect(view.queryByTestId("manual-code-input")).toBeNull()
  expect(view.queryByTestId("claim-seat-button")).toBeNull()
  expect(mockOpenAuth).not.toHaveBeenCalled()
})

it("loads the deck shelf without waiting on multiplayer username assignment", async () => {
  mockConvexAction.mockImplementation(() => new Promise<never>(() => undefined))
  const view = render(app(<DecksRoute />, true))
  await waitFor(() => expect(view.getByTestId("my-cards-decks-empty")).toBeTruthy())
  expect(view.queryByText("Choose your player username")).toBeNull()
  expect(mockOpenAuth).not.toHaveBeenCalled()
  expect(mockConvexAction).not.toHaveBeenCalled()
})

it("keeps Join reauthentication enabled when Convex rejects the session with a null username", async () => {
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = false
  const view = render(app(<JoinRoute />, true))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  await waitFor(() => expect(view.getByTestId("claim-seat-button")).toBeEnabled())
  fireEvent.press(view.getByTestId("claim-seat-button"))
  expect(mockOpenAuth).toHaveBeenCalledTimes(1)
})

it("keeps History filters open and selected through sign-in and sign-out", async () => {
  mockConnectedHarness.userId = undefined
  mockConnectedHarness.convexAuthenticated = false
  const view = render(app(<HistoryRoute />, false))
  fireEvent.press(view.getByTestId("history-filters-button"))
  fireEvent.press(view.getByTestId("history-date-7d"))
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  view.rerender(app(<HistoryRoute />, true))
  await waitFor(() =>
    expect(view.getByTestId("history-date-7d").props.accessibilityState.selected).toBe(true),
  )
  mockConnectedHarness.userId = undefined
  mockConnectedHarness.convexAuthenticated = false
  view.rerender(app(<HistoryRoute />, false))
  expect(view.getByTestId("history-date-7d").props.accessibilityState.selected).toBe(true)
})
