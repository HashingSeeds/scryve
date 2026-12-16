import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { formatSigned } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { ThemeProvider } from "@/theme/context"

import { DeckSuggestionsScreen } from "./DeckSuggestionsScreen"

const deckId = "deck-1"
const solRing = { name: "Sol Ring", quantity: 1, section: "main", board: "main" as const }

let mockSuggestions: unknown
let mockSetStatus: jest.Mock

jest.mock("convex/react", () => ({
  useQuery: (reference: string) =>
    reference === "decks.detail"
      ? { deck: { game: "mtg", format: "commander" }, cards: [] }
      : reference === "deckSuggestions.list"
        ? mockSuggestions
        : undefined,
  useMutation: () => mockSetStatus,
  useQueries: () => ({}),
  useConvex: () => undefined,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

jest.mock("../../convex/_generated/api", () => ({
  api: {
    decks: { detail: "decks.detail" },
    deckSuggestions: { list: "deckSuggestions.list", setStatus: "deckSuggestions.setStatus" },
  },
}))

function renderScreen() {
  return render(
    <ThemeProvider initialContext="light">
      <DeckSuggestionsScreen deckId={deckId} onBack={jest.fn()} />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  mockSetStatus = jest.fn(async () => null)
})

it("reviews a suggestion against the version it was made on and applies it", async () => {
  mockSuggestions = [
    {
      _id: "suggestion-1",
      base: [solRing],
      cards: [solRing, { ...solRing, name: "Arcane Signet" }],
      createdAt: Date.UTC(2026, 11, 16),
      from: "player-two",
    },
  ]
  const view = renderScreen()
  expect(view.getByText("+1 Arcane Signet")).toBeTruthy()

  fireEvent.press(view.getByTestId("suggestion-apply-suggestion-1"))
  await waitFor(() =>
    expect(mockSetStatus).toHaveBeenCalledWith({ suggestionId: "suggestion-1", status: "applied" }),
  )
})

it("names the board a card moved to", () => {
  mockSuggestions = [
    {
      _id: "suggestion-4",
      base: [solRing],
      cards: [{ ...solRing, section: "sideboard", board: "sideboard" }],
      createdAt: Date.UTC(2026, 11, 16),
    },
  ]
  const view = renderScreen()
  expect(view.getByText("+1 Sol Ring · Sideboard")).toBeTruthy()
  expect(
    view.getByText(
      translate("decks:stats.cardChange", { change: formatSigned(-1), card: "Sol Ring" }),
    ),
  ).toBeTruthy()
})

it("dismisses a suggestion, even one with nothing left to apply", async () => {
  mockSuggestions = [
    { _id: "suggestion-2", base: [solRing], cards: [], createdAt: Date.UTC(2026, 11, 16) },
    { _id: "suggestion-3", base: [solRing], cards: [solRing], createdAt: Date.UTC(2026, 11, 16) },
  ]
  const view = renderScreen()
  expect(view.getAllByText(/Someone · /)).toHaveLength(2)
  expect(
    view.getByText(
      translate("decks:stats.cardChange", { change: formatSigned(-1), card: "Sol Ring" }),
    ),
  ).toBeTruthy()
  expect(view.queryByTestId("suggestion-apply-suggestion-3")).toBeNull()

  fireEvent.press(view.getByTestId("suggestion-dismiss-suggestion-3"))
  await waitFor(() =>
    expect(mockSetStatus).toHaveBeenCalledWith({
      suggestionId: "suggestion-3",
      status: "dismissed",
    }),
  )
})
