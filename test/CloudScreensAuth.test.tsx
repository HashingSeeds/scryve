import { createContext, type ReactNode } from "react"
import { fireEvent, render, waitFor } from "@testing-library/react-native"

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
let mockSearchParams: Record<string, string> = {}
const mockConvexClient = {
  url: "https://example.convex.cloud",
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
      ? { id: mockConnectedHarness.userId, username: mockUsername }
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
  resetConnectedProfileBootstrapForTests()
  localGameRepository.clearActiveGame()
  mockUsername = null
  mockSearchParams = {}
})

it("opens Join without asking for sign-in until a code is joined, and a username only then", async () => {
  mockConnectedHarness.userId = undefined
  mockConnectedHarness.convexAuthenticated = false
  const view = render(app(<JoinRoute />, false))
  fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
  expect(mockOpenAuth).not.toHaveBeenCalled()
  expect(view.queryByText("Sign in to continue.")).toBeNull()
  expect(view.getByTestId("claim-seat-button")).toHaveTextContent("Join game")
  fireEvent.press(view.getByTestId("claim-seat-button"))
  expect(mockOpenAuth).toHaveBeenCalledTimes(1)
  expect(mockClaimSeat).not.toHaveBeenCalled()
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexAuthenticated = true
  view.rerender(app(<JoinRoute />, true))
  await waitFor(() => expect(view.getByTestId("claim-seat-button")).toBeEnabled())
  expect(view.queryByText("Choose your player username")).toBeNull()
  fireEvent.press(view.getByTestId("claim-seat-button"))
  expect(view.getByText("Choose your player username")).toBeTruthy()
  fireEvent.press(view.getByText("Back to local play"))
  expect(view.getByTestId("manual-code-input").props.value).toBe("AB12CD")
})

it("sends a nearby QR straight to nearby games, with no code form or sign-in", () => {
  mockConnectedHarness.userId = undefined
  mockSearchParams = { code: "AB12CD", nearby: "1" }
  const view = render(app(<JoinRoute />, false))
  expect(view.queryByTestId("manual-code-input")).toBeNull()
  expect(view.queryByTestId("claim-seat-button")).toBeNull()
  expect(mockOpenAuth).not.toHaveBeenCalled()
})

it("loads the deck shelf without requiring a multiplayer username", async () => {
  const view = render(app(<DecksRoute />, true))
  await waitFor(() => expect(view.getByText("No decks yet")).toBeTruthy())
  expect(view.queryByText("Choose your player username")).toBeNull()
  expect(mockOpenAuth).not.toHaveBeenCalled()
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
