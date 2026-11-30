import { fireEvent, render, screen } from "@testing-library/react-native"

import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { ThemeProvider } from "@/theme/context"

import LanLobbyRoute from "./LanLobbyRoute"

const mockHost = jest.fn()
const mockLeave = jest.fn()
const mockDismissTo = jest.fn()
let mockParams: Record<string, string> = {}
let mockAccess = "granted"
let mockState: { role?: "host" | "guest"; lobby?: { status: string } } = {}
jest.mock("expo-router", () => ({
  Redirect: () => null,
  router: { push: jest.fn(), dismissTo: (...args: unknown[]) => mockDismissTo(...args) },
  useLocalSearchParams: () => mockParams,
}))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ configured: false, isSignedIn: false }),
}))
jest.mock("@/features/lan/lanAvailability", () => ({ lanPlayAvailable: () => true }))
jest.mock("@/features/lan/lanSession", () => ({
  lanSession: {
    getState: () => mockState,
    host: (setup: unknown) => mockHost(setup),
    leave: () => mockLeave(),
  },
  useLanSessionSlice: (select: (state: object) => unknown) => select(mockState),
}))
jest.mock("@/features/lan/useNearbyGames", () => ({
  useNearbyGames: () => ({ access: mockAccess, games: [] }),
}))
jest.mock("@/features/lan/NearbyLobbyScreen", () => ({ NearbyLobbyScreen: () => null }))
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({ MyDecksSource: () => null }))

beforeEach(() => {
  mockParams = { players: "2", life: "20" }
  mockAccess = "granted"
  mockState = {}
})

afterEach(() => {
  mockLeave.mockReset()
  mockHost.mockReset()
  mockDismissTo.mockReset()
  localGameRepository.restoreDiscarded()
  localGameRepository.clearActiveGame()
})

function savePlayedGame() {
  const fresh = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Sam", color: "#000" },
      { name: "Lee", color: "#111" },
    ],
  })
  localGameRepository.saveActiveGame(
    applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      defaultCommandContext(asDeviceId("device")),
    ),
  )
}

function renderRoute() {
  return render(
    <ThemeProvider initialContext="dark">
      <LanLobbyRoute />
    </ThemeProvider>,
  )
}

it("asks about a local game in play before a host link opens the lobby", () => {
  savePlayedGame()
  renderRoute()

  expect(screen.getByText("Finish current game?")).toBeTruthy()
  expect(mockHost).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId("discard-game-button"))
  expect(mockHost).toHaveBeenCalledWith(
    expect.objectContaining({ playerCount: 2, startingLife: 20 }),
  )
})

it("leaves the lobby route when the player keeps their local game", () => {
  savePlayedGame()
  renderRoute()

  fireEvent.press(screen.getByText("Keep playing"))
  expect(mockHost).not.toHaveBeenCalled()
  expect(mockDismissTo).toHaveBeenCalledWith({ pathname: "/", params: { destination: "play" } })
})

it("asks a nearby guest once the lobby connects, and gives the seat back on Keep playing", () => {
  savePlayedGame()
  mockParams = {}
  mockState = { role: "guest" }
  const view = renderRoute()
  expect(screen.queryByText("Finish current game?")).toBeNull()

  mockState = { role: "guest", lobby: { status: "lobby" } }
  view.rerender(
    <ThemeProvider initialContext="dark">
      <LanLobbyRoute />
    </ThemeProvider>,
  )
  fireEvent.press(screen.getByText("Keep playing"))
  expect(mockLeave).toHaveBeenCalledTimes(1)
  expect(mockDismissTo).toHaveBeenCalledWith({ pathname: "/", params: { destination: "play" } })
})

it("never asks while local network access is denied, so the local game is kept", () => {
  savePlayedGame()
  mockAccess = "denied"
  renderRoute()
  expect(screen.queryByText("Finish current game?")).toBeNull()
  expect(mockHost).not.toHaveBeenCalled()
})
