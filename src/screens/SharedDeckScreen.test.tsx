import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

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
let mockSubmit: jest.Mock
let mockLookUp: jest.Mock

const sharedDeck = {
  deckKey: `shared-${"b".repeat(32)}`,
  fingerprint: "fp-1",
  name: "Borrowed",
  game: "mtg",
  format: "commander",
  cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
}
jest.mock("convex/react", () => ({
  useQuery: () => mockShared,
  useQueries: () => ({}),
  useConvex: () => undefined,
  useAction:
    () =>
    (...args: unknown[]) =>
      mockLookUp(...(args as [])),
  useMutation:
    () =>
    (...args: unknown[]) =>
      mockSubmit(...(args as [])),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("@/features/decks/localDeckSync", () => ({ useSaveNewDeck: () => jest.fn() }))

const signedInAccess = {
  ready: true,
  loading: false,
  signedIn: true,
  ownerId: "user-1",
  request: jest.fn(),
}

function renderScreen(onPlay = jest.fn()) {
  return render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen token={token} onBack={jest.fn()} onPlay={onPlay} onSaved={jest.fn()} />
    </ThemeProvider>,
  )
}

function playFromMenu(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("shared-deck-more"))
  fireEvent.press(view.getByTestId("deck-action-play"))
}

function addOneFromCard(view: ReturnType<typeof render>, row: string) {
  fireEvent.press(view.getByTestId(`deck-card-row-${row}`))
  fireEvent.press(view.getByTestId("card-focus-increment"))
}

beforeEach(() => {
  clear()
  mockSubmit = jest.fn(async () => ({ suggestionId: "s-1" }))
  mockLookUp = jest.fn(async () => [])
})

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
  expect(view.getByTestId("deck-name").props.children).toBe("Borrowed")
  playFromMenu(view)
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
  playFromMenu(view)
  fireEvent.press(view.getByText("Keep playing"))
  expect(loadSharedDeck(token)).toBeUndefined()
  expect(onPlay).not.toHaveBeenCalled()

  playFromMenu(view)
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

it("gives the viewer the owner's analysis and filter, without adding cards", () => {
  mockShared = {
    deckKey: `shared-${"b".repeat(32)}`,
    name: "Borrowed",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const view = renderScreen()
  expect(view.queryByTestId("deck-add-cards")).toBeNull()
  fireEvent.changeText(view.getByTestId("deck-search-input"), "zzz")
  expect(view.getByText("No matches")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-search-done"))
  fireEvent.press(view.getByTestId("open-deck-analysis"))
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

it("reserves the bottom bar while sign-in state is still loading", () => {
  mockShared = sharedDeck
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

it("offers a signed-in viewer to suggest edits on a deck that takes them", async () => {
  mockShared = {
    ...sharedDeck,
    mode: "suggest",
    cards: [{ ...sharedDeck.cards[0], setCode: "c21", collectorNumber: "263" }],
  }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("shared-deck-suggest"))
  expect(view.getByTestId("shared-deck-send").props.accessibilityState).toMatchObject({
    disabled: true,
  })

  addOneFromCard(view, "main:Sol Ring")
  expect(mockSubmit).not.toHaveBeenCalled()
  expect(view.getByTestId("shared-deck-send").props.accessibilityState).toMatchObject({
    disabled: false,
  })
  fireEvent.press(view.getByTestId("shared-deck-send"))
  await waitFor(() =>
    expect(mockSubmit).toHaveBeenCalledWith({
      token,
      fingerprint: "fp-1",
      cards: [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
    }),
  )
  expect(mockLookUp).not.toHaveBeenCalled()
  expect(mockSubmit.mock.calls[0][0].cards[0]).not.toHaveProperty("setCode")
  await waitFor(() => expect(view.getByTestId("shared-deck-suggest")).toBeTruthy())
})

it("reopens the viewer's pending suggestion to build on", async () => {
  const signet = {
    name: "Arcane Signet",
    quantity: 1,
    section: "main",
    oracleId: "1".repeat(36),
    scryfallId: "3".repeat(36),
  }
  mockShared = {
    ...sharedDeck,
    mode: "suggest",
    suggestedCards: [{ ...sharedDeck.cards[0], quantity: 3 }, signet],
  }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByText("Edit suggestion"))
  expect(view.getByTestId("shared-deck-send").props.accessibilityState).toMatchObject({
    disabled: true,
  })
  addOneFromCard(view, "main:Sol Ring")
  fireEvent.press(view.getByTestId("shared-deck-send"))

  await waitFor(() =>
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        cards: [
          expect.objectContaining({ quantity: 4 }),
          expect.objectContaining({ name: "Arcane Signet" }),
        ],
      }),
    ),
  )
  expect(mockLookUp).toHaveBeenCalledWith(
    expect.objectContaining({ scryfallIds: [signet.scryfallId] }),
  )
})

it("tells a signed-out viewer signing in brings suggestions", () => {
  mockShared = { ...sharedDeck, mode: "suggest" }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={{ ready: false, loading: false, request: jest.fn() }}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByTestId("shared-deck-sign-in")).toBeTruthy()
  expect(view.getByText("Sign in to suggest edits to this deck")).toBeTruthy()
})

it("offers no suggestions on a view-only deck", () => {
  mockShared = sharedDeck
  const signedOut = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={{ ready: false, loading: false, request: jest.fn() }}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(signedOut.queryByText("Sign in to suggest edits to this deck")).toBeNull()
  const signedIn = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(signedIn.queryByTestId("shared-deck-suggest")).toBeNull()
})

it("moves a card to the sideboard in a suggestion and keeps the card's count live", async () => {
  mockShared = { ...sharedDeck, mode: "suggest" }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("shared-deck-suggest"))
  addOneFromCard(view, "main:Sol Ring")
  expect(view.getByTestId("card-focus-quantity")).toHaveTextContent(/2×/)
  fireEvent.press(view.getByTestId("card-focus-move"))
  fireEvent.press(view.getByTestId("shared-deck-send"))
  await waitFor(() =>
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        cards: expect.arrayContaining([
          expect.objectContaining({ name: "Sol Ring", quantity: 1, section: "main" }),
          expect.objectContaining({ name: "Sol Ring", quantity: 1, section: "sideboard" }),
        ]),
      }),
    ),
  )
})

it("opens another card after removing the last copy of the focused card", () => {
  mockShared = {
    ...sharedDeck,
    mode: "suggest",
    cards: [
      { name: "Sol Ring", quantity: 1, section: "main" },
      { name: "Forest", quantity: 1, section: "main" },
    ],
  }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("shared-deck-suggest"))
  fireEvent.press(view.getByTestId("deck-card-row-main:Sol Ring"))
  fireEvent.press(view.getByTestId("card-focus-decrement"))
  expect(view.queryByTestId("card-focus-dialog")).toBeNull()

  fireEvent.press(view.getByTestId("deck-card-row-main:Forest"))
  expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
})

it("stops card edits while a suggestion send is pending", async () => {
  let resolveSubmit: (value: { suggestionId: string }) => void = () => {}
  mockSubmit = jest.fn(
    () =>
      new Promise((resolve) => {
        resolveSubmit = resolve
      }),
  )
  mockShared = {
    ...sharedDeck,
    mode: "suggest",
    cards: [{ name: "Sol Ring", quantity: 1, section: "main" }],
  }
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        access={signedInAccess}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("shared-deck-suggest"))
  fireEvent.press(view.getByTestId("deck-card-row-main:Sol Ring"))
  fireEvent.press(view.getByTestId("card-focus-increment"))
  fireEvent.press(view.getByTestId("shared-deck-send"))
  expect(view.queryByTestId("card-focus-increment")).toBeNull()

  await waitFor(() =>
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        cards: [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      }),
    ),
  )
  await act(async () => resolveSubmit({ suggestionId: "s-1" }))
  await waitFor(() => expect(view.getByTestId("shared-deck-suggest")).toBeTruthy())
})

it("renders directly when passed a pre-resolved shared deck", () => {
  mockShared = null
  const view = render(
    <ThemeProvider initialContext="light">
      <SharedDeckScreen
        token={token}
        shared={sharedDeck as never}
        onBack={jest.fn()}
        onPlay={jest.fn()}
        onSaved={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(view.getByTestId("deck-name").props.children).toBe("Borrowed")
})
