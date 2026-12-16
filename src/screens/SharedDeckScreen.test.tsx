import { fireEvent, render } from "@testing-library/react-native"

import { loadSharedDeck } from "@/features/decks/sharedDecks"
import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { SharedDeckScreen } from "./SharedDeckScreen"

const token = "s".repeat(43)
let mockShared: unknown
jest.mock("convex/react", () => ({
  useQuery: () => mockShared,
  useQueries: () => ({}),
  useConvex: () => undefined,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("@/features/decks/localDeckSync", () => ({ useSaveNewDeck: () => jest.fn() }))

function renderScreen(onPlay = jest.fn()) {
  return render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen token={token} onBack={jest.fn()} onPlay={onPlay} onSaved={jest.fn()} />
    </ThemeProvider>,
  )
}

beforeEach(() => clear())

it("plays a shared deck without saving it as one of yours", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const onPlay = jest.fn()
  const view = renderScreen(onPlay)
  expect(view.getByTestId("shared-deck-name").props.children).toBe("Borrowed")
  fireEvent.press(view.getByTestId("shared-deck-play"))
  expect(onPlay).toHaveBeenCalledWith(`shared-${"b".repeat(32)}`, undefined)
  expect(loadSharedDeck(token)?.deck).toMatchObject({ name: "Borrowed", format: "commander" })
})

it("caches the shared deck only after the player settles a game in play", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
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
  const onPlay = jest.fn()
  const view = renderScreen(onPlay)
  fireEvent.press(view.getByTestId("shared-deck-play"))
  fireEvent.press(view.getByText("Keep playing"))
  expect(loadSharedDeck(token)).toBeUndefined()
  expect(onPlay).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("shared-deck-play"))
  fireEvent.press(view.getByTestId("discard-game-button"))
  expect(loadSharedDeck(token)?.deck).toMatchObject({ name: "Borrowed" })
  expect(onPlay).toHaveBeenCalledWith(
    `shared-${"b".repeat(32)}`,
    expect.objectContaining({ how: "discarded" }),
  )
})

it("says when a link no longer shares a deck", () => {
  mockShared = null
  expect(renderScreen().getByTestId("shared-deck-unavailable")).toBeTruthy()
})

it("shows a skeleton while the deck loads", () => {
  mockShared = undefined
  const view = renderScreen()
  expect(view.getByText("Cards")).toBeTruthy()
  expect(view.queryByTestId("shared-deck-unavailable")).toBeNull()
})

it("reserves the bottom bar while sign-in state is still loading", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={{ ready: false, loading: true, request: jest.fn() }}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByTestId("shared-deck-bar-reserved")).toBeTruthy()
  expect(view.queryByTestId("shared-deck-sign-in")).toBeNull()
})

it("offers deck analysis to the viewer", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const view = renderScreen()
  fireEvent.press(view.getByTestId("shared-deck-analysis"))
  expect(view.getByTestId("deck-analysis-sheet")).toBeTruthy()
})

it("sends the owner to their own deck", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    ownedDeckId: "deck-1",
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const onOwned = jest.fn()
  render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
        onOwned={onOwned}
      />
    </ThemeProvider>,
  )
  expect(onOwned).toHaveBeenCalledWith("deck-1")
})
