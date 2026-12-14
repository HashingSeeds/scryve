import { createContext } from "react"
import { router } from "expo-router"
import { fireEvent, render, waitFor } from "@testing-library/react-native"
import { ConvexError } from "convex/values"

import { clearGuestSessions } from "@/features/connected/guestSession"
import { resetConnectedProfileBootstrapForTests } from "@/features/connected/useConnectedProfile"
import { localGameRepository } from "@/features/game/localPersistence"

import {
  connectedHarness as mockConnectedHarness,
  resetConnectedHarness,
  mockCreateLobby,
  themed,
} from "./support/connectedHarness"
import NewLocalGameRoute from "../src/app/game/new"

const mockOpenAuth = jest.fn()
const mockAuthContext = createContext({
  configured: true,
  isLoaded: false,
  isSignedIn: false,
  openAuth: mockOpenAuth,
})
let mockUsername: string | null = "alex"

jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () =>
    jest.requireActual<typeof import("react")>("react").useContext(mockAuthContext),
}))
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({
  LocalDeckChoicesSource: () => null,
}))
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), dismissTo: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void) => {
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect])
  },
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
  useConvex: () => ({ query: jest.fn() }),
}))
jest.mock("../convex/_generated/api", () =>
  jest
    .requireActual<typeof import("./support/connectedHarness")>("./support/connectedHarness")
    .createGeneratedApiMock(),
)

function route(isLoaded: boolean, isSignedIn: boolean, configured = true) {
  return themed(
    <mockAuthContext.Provider value={{ configured, isLoaded, isSignedIn, openAuth: mockOpenAuth }}>
      <NewLocalGameRoute />
    </mockAuthContext.Provider>,
  )
}

beforeEach(() => {
  resetConnectedHarness()
  clearGuestSessions()
  resetConnectedProfileBootstrapForTests()
  localGameRepository.clearActiveGame()
  mockUsername = "alex"
})

it("keeps the draft through session loading, sign-in, query recovery, and reconnecting", async () => {
  mockConnectedHarness.userLoaded = false
  mockConnectedHarness.convexLoading = true
  mockConnectedHarness.convexAuthenticated = false
  const view = render(route(false, false))
  fireEvent.changeText(view.getByTestId("player-name-1"), "Draft player")
  fireEvent.press(view.getByTestId("starting-counter-50"))
  fireEvent.press(view.getByTestId("mode-connected"))
  expect(view.getByTestId("starting-counter-50").props.accessibilityState.selected).toBe(true)
  expect(view.getByTestId("host-connected-button")).toBeDisabled()
  expect(mockOpenAuth).not.toHaveBeenCalled()
  mockConnectedHarness.userLoaded = true
  mockConnectedHarness.userId = undefined
  view.rerender(route(true, false))
  mockCreateLobby.mockRejectedValueOnce(
    new ConvexError({ code: "guest_rate_limited", message: "Guest play limit reached" }),
  )
  fireEvent.press(view.getByTestId("host-connected-button"))
  await waitFor(() => expect(view.getByTestId("host-guest-rate-limit-card")).toBeTruthy())
  expect(mockOpenAuth).not.toHaveBeenCalled()
  fireEvent.press(view.getByTestId("host-guest-limit-sign-in"))
  expect(mockOpenAuth).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByTestId("join-with-code-button"))
  expect(mockOpenAuth).toHaveBeenCalledTimes(1)
  expect(router.push).toHaveBeenCalledWith("/connected/join")
  expect(view.getByTestId("starting-counter-50").props.accessibilityState.selected).toBe(true)
  mockConnectedHarness.userId = "user-a"
  mockConnectedHarness.convexLoading = false
  mockConnectedHarness.convexAuthenticated = true
  mockConnectedHarness.activeGamesStatus = "LoadingFirstPage"
  view.rerender(route(true, true))
  expect(view.getByTestId("host-connected-button")).toBeDisabled()
  mockConnectedHarness.activeGamesStatus = "Exhausted"
  view.rerender(route(true, true))
  await waitFor(() => expect(view.getByTestId("host-connected-button")).toBeEnabled())

  const errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined)
  try {
    mockConnectedHarness.paginatedError = new Error("Temporary query failure")
    view.rerender(route(true, true))
    expect(view.getByTestId("starting-counter-50").props.accessibilityState.selected).toBe(true)
    expect(view.getByTestId("host-connected-button")).toBeDisabled()
    mockConnectedHarness.paginatedError = undefined
    fireEvent.press(view.getByTestId("setup-status"))
    fireEvent.press(view.getByTestId("retry-connected-host-preparation"))
    fireEvent.press(view.getByText("Done"))
    await waitFor(() => expect(view.getByTestId("host-connected-button")).toBeEnabled())
  } finally {
    errorLog.mockRestore()
  }

  mockConnectedHarness.socketConnected = false
  view.rerender(route(true, true))
  expect(view.getByTestId("host-connected-button")).toBeDisabled()
  fireEvent.press(view.getByTestId("mode-local"))
  expect(view.getByTestId("player-name-1").props.value).toBe("Draft player")
  expect(view.getByTestId("start-game-button")).toBeEnabled()
  mockConnectedHarness.socketConnected = true
  view.rerender(route(true, true))
  fireEvent.press(view.getByTestId("mode-connected"))
  await waitFor(() => expect(view.getByTestId("host-connected-button")).toBeEnabled())
  fireEvent.press(view.getByTestId("host-connected-button"))
  await waitFor(() =>
    expect(mockCreateLobby).toHaveBeenCalledWith(expect.objectContaining({ startingLife: 50 })),
  )
})

it("requests a missing username on action without discarding setup", async () => {
  mockUsername = null
  const view = render(route(true, true))
  fireEvent.press(view.getByTestId("starting-counter-50"))
  fireEvent.press(view.getByTestId("mode-connected"))
  expect(view.queryByText("Choose your player username")).toBeNull()
  fireEvent.press(view.getByTestId("host-connected-button"))
  await waitFor(() => expect(view.getByText("Choose your player username")).toBeTruthy())
  expect(mockCreateLobby).not.toHaveBeenCalled()
  fireEvent.press(view.getByText("Back to local play"))
  expect(view.queryByText("Choose your player username")).toBeNull()
  expect(view.getByTestId("starting-counter-50").props.accessibilityState.selected).toBe(true)
  mockUsername = "alex"
  view.rerender(route(true, true))
  await waitFor(() => expect(view.getByTestId("host-connected-button")).toBeEnabled())
})

it("keeps local setup usable without cloud configuration", () => {
  const view = render(route(true, false, false))
  fireEvent.press(view.getByTestId("mode-connected"))
  expect(view.getByTestId("host-connected-button")).toBeDisabled()
  fireEvent.press(view.getByTestId("mode-local"))
  expect(view.getByTestId("start-game-button")).toBeEnabled()
})
