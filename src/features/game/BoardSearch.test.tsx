import { fireEvent, render, screen } from "@testing-library/react-native"

import { openJoin } from "@/features/connected/openJoin"
import { ThemeProvider } from "@/theme/context"

import { BoardSearch } from "./BoardSearch"

const mockEvents = jest.fn()
jest.mock("@/features/connected/openJoin", () => ({ openJoin: jest.fn() }))
jest.mock("@/features/events/openEvents", () => ({ useEventsEntry: () => mockEvents }))
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => ({ isSignedIn: false }) }))
jest.mock("@/features/decks/guestDeck", () => ({
  useGuestDecks: () => [{ deck: { name: "Prosper, Tome-Bound" } }],
}))
jest.mock("@/features/rules/localCards", () => ({
  useLocalCardSearch: (_game: string, query: string) =>
    "sol ring".startsWith(query.toLowerCase()) && query
      ? [{ cardId: "sol-ring", name: "Sol Ring", typeLine: "Artifact" }]
      : [],
}))
jest.mock("@/features/rules/rulesSource", () => ({
  loadStoredRules: () => ({ rules: {} }),
  downloadRules: jest.fn(),
}))
jest.mock("@/features/rules/comprehensiveRules", () => ({
  searchRules: (_rules: unknown, query: string) =>
    "trample".startsWith(query.toLowerCase())
      ? [
          { kind: "rule", rule: { id: "702.19c", text: "Assigning lethal damage", examples: [] } },
          { kind: "term", entry: { term: "Trample", text: "A keyword ability. See rule 702.19." } },
        ]
      : [],
  ruleContext: () => ({ topic: "Trample" }),
  ruleReferences: () => ["A keyword ability. See rule ", { id: "702.19" }, "."],
}))
jest.mock("@/components/CardFocusDialog", () => {
  const { Text: MockText } = jest.requireActual<typeof import("react-native")>("react-native")
  return {
    CardFocusDialog: ({ card }: { card: { name: string } }) => (
      <MockText testID="card-focus">{card.name}</MockText>
    ),
  }
})

const go = {
  history: jest.fn(),
  account: jest.fn(),
  settings: jest.fn(),
  support: jest.fn(),
  decks: jest.fn(),
}
const onRules = jest.fn()
const onSearchingChange = jest.fn()
const onLeave = jest.fn()

function renderSearch(system: "mtg" | "pokemon" = "mtg", destinations: Partial<typeof go> = go) {
  return render(
    <ThemeProvider initialContext="dark">
      <BoardSearch
        system={system}
        go={destinations}
        onRules={onRules}
        onLeave={onLeave}
        onSearchingChange={onSearchingChange}
      />
    </ThemeProvider>,
  )
}

const field = () => screen.getByTestId("board-search-field")
const type = (text: string) => {
  fireEvent(field(), "focus")
  fireEvent.changeText(field(), text)
}

beforeEach(() => jest.clearAllMocks())

describe("BoardSearch", () => {
  it("jumps to screens before any typing", () => {
    renderSearch()
    fireEvent.press(screen.getByTestId("board-search-go-history"))
    fireEvent.press(screen.getByTestId("board-search-go-events"))
    expect(go.history).toHaveBeenCalledTimes(1)
    expect(mockEvents).toHaveBeenCalledTimes(1)
    expect(onLeave).toHaveBeenCalledTimes(2)
  })

  it("leaves out destinations the board has none for", () => {
    renderSearch("mtg", {})
    expect(screen.queryByTestId("board-search-go-history")).toBeNull()
    expect(screen.getByTestId("board-search-go-events")).toBeTruthy()
    type("prosper")
    expect(screen.queryByTestId("board-search-row-deck:Prosper, Tome-Bound")).toBeNull()
  })

  it("hides the jumps and tells the board while searching", () => {
    const view = renderSearch()
    fireEvent(field(), "focus")
    expect(onSearchingChange).toHaveBeenLastCalledWith(true)
    expect(screen.queryByTestId("board-search-go-history")).toBeNull()
    view.unmount()
    expect(onSearchingChange).toHaveBeenLastCalledWith(false)
  })

  it("joins a typed code through the join flow", () => {
    renderSearch()
    type("jsa7pu")
    fireEvent.press(screen.getByTestId("board-search-row-join:JSA7PU"))
    expect(openJoin).toHaveBeenCalledWith("JSA7PU")
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it("opens a card over the menu", () => {
    renderSearch()
    type("sol")
    fireEvent.press(screen.getByTestId("board-search-row-card:sol-ring"))
    expect(screen.getByTestId("card-focus")).toHaveTextContent("Sol Ring")
  })

  it("opens a rule in Rules, with a named glossary term first at the rule it cites", () => {
    renderSearch()
    type("trample")
    expect(screen.getAllByTestId(/^board-search-row-/).map((row) => row.props.testID)).toEqual([
      "board-search-row-term:Trample",
      "board-search-row-rule:702.19c",
    ])
    fireEvent.press(screen.getByTestId("board-search-row-term:Trample"))
    expect(onRules).toHaveBeenCalledWith("mtg", "702.19")
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19c"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", "702.19c")
  })

  it("goes to decks and screens by name", () => {
    renderSearch()
    type("prosper")
    fireEvent.press(screen.getByTestId("board-search-row-deck:Prosper, Tome-Bound"))
    expect(go.decks).toHaveBeenCalledTimes(1)
    fireEvent.changeText(field(), "sett")
    fireEvent.press(screen.getByTestId("board-search-row-screen:settings"))
    expect(go.settings).toHaveBeenCalledTimes(1)
  })

  it("narrows by scope, and the active scope returns to everything", () => {
    renderSearch()
    fireEvent.press(screen.getByTestId("board-search-scope-rules"))
    type("sol")
    expect(screen.queryByTestId("board-search-row-card:sol-ring")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-scope-rules"))
    expect(screen.getByTestId("board-search-row-card:sol-ring")).toBeTruthy()

    fireEvent.press(screen.getByTestId("board-search-scope-join"))
    fireEvent.changeText(field(), "")
    expect(screen.getByTestId("board-search-row-join-hint")).toBeTruthy()
  })

  it("offers no Cards or Rules scope on a board without a game", () => {
    render(
      <ThemeProvider initialContext="dark">
        <BoardSearch
          system={undefined}
          go={go}
          onLeave={onLeave}
          onSearchingChange={onSearchingChange}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByTestId("board-search-scope-cards")).toBeNull()
    expect(screen.queryByTestId("board-search-scope-rules")).toBeNull()
    expect(screen.getByTestId("board-search-scope-join")).toBeTruthy()
  })

  it("offers no Cards scope and a rules link for a game without offline rules", () => {
    renderSearch("pokemon")
    expect(screen.queryByTestId("board-search-scope-cards")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-scope-rules"))
    fireEvent(field(), "focus")
    expect(screen.getByTestId("board-search-row-rules-link")).toBeTruthy()
  })
})
