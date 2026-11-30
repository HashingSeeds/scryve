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
const mockDismissTo = jest.fn()
jest.mock("expo-router", () => ({
  Redirect: () => null,
  router: { push: jest.fn(), dismissTo: (...args: unknown[]) => mockDismissTo(...args) },
  useLocalSearchParams: () => ({ players: "2", life: "20" }),
}))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ configured: false, isSignedIn: false }),
}))
jest.mock("@/features/lan/lanAvailability", () => ({ lanPlayAvailable: () => true }))
jest.mock("@/features/lan/lanSession", () => ({
  lanSession: { getState: () => ({}), host: (setup: unknown) => mockHost(setup) },
  useLanSessionSlice: (select: (state: object) => unknown) => select({}),
}))
jest.mock("@/features/lan/useNearbyGames", () => ({
  useNearbyGames: () => ({ access: "granted", games: [] }),
}))
jest.mock("@/features/lan/NearbyLobbyScreen", () => ({ NearbyLobbyScreen: () => null }))
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({ MyDecksSource: () => null }))

afterEach(() => {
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
