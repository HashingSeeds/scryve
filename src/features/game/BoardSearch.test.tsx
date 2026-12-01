// eslint-disable-next-line no-restricted-imports
import { Dimensions, TextInput } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"

import { openCards } from "@/features/library/openCards"
import { ThemeProvider } from "@/theme/context"

import { BoardSearch } from "./BoardSearch"

const mockEvents = jest.fn()
const mockKeyboard = { isVisible: false, height: 0 }
jest.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: <T,>(select: (state: typeof mockKeyboard) => T) => select(mockKeyboard),
}))
jest.mock("@/features/library/openCards", () => ({ openCards: jest.fn() }))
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
const focus = () => fireEvent(field(), "focus")
const type = (text: string) => {
  focus()
  fireEvent.changeText(field(), text)
}
const rowKeys = () =>
  screen.getAllByTestId(/^board-search-row-/).map((row) => row.props.testID.slice(17))

beforeEach(() => {
  jest.clearAllMocks()
  Object.assign(mockKeyboard, { isVisible: false, height: 0 })
})

describe("BoardSearch", () => {
  it("lists nothing until the field is focused, then All's shortcuts", () => {
    renderSearch()
    expect(screen.queryByTestId("board-search-results")).toBeNull()
    focus()
    expect(rowKeys()).toEqual(["scan", "screen:history", "screen:events"])
    fireEvent.press(screen.getByTestId("board-search-row-screen:history"))
    fireEvent.press(screen.getByTestId("board-search-row-screen:events"))
    expect(go.history).toHaveBeenCalledTimes(1)
    expect(mockEvents).toHaveBeenCalledTimes(1)
    expect(onLeave).toHaveBeenCalledTimes(2)
  })

  it("leaves out destinations the board has none for", () => {
    renderSearch("mtg", {})
    focus()
    expect(rowKeys()).toEqual(["scan", "screen:events"])
    fireEvent.press(screen.getByTestId("board-search-tab-settings"))
    expect(screen.queryByTestId(/^board-search-row-setting:/)).toBeNull()
    fireEvent.changeText(field(), "prosper")
    expect(screen.queryByTestId("board-search-row-deck:Prosper, Tome-Bound")).toBeNull()
  })

  it("tells the board while searching", () => {
    const view = renderSearch()
    focus()
    expect(onSearchingChange).toHaveBeenLastCalledWith(true)
    view.unmount()
    expect(onSearchingChange).toHaveBeenLastCalledWith(false)
  })

  it("offers Cancel while searching, which clears the query, resets the tab and stops searching", () => {
    renderSearch()
    expect(screen.queryByTestId("board-search-cancel")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-tab-settings"))
    type("them")
    fireEvent.press(screen.getByTestId("board-search-cancel"))
    expect(field().props.value).toBe("")
    expect(screen.getByTestId("board-search-tab-all").props.accessibilityState).toMatchObject({
      selected: true,
    })
    expect(onSearchingChange).toHaveBeenLastCalledWith(false)
    expect(screen.queryByTestId("board-search-cancel")).toBeNull()
  })

  it("dims the board while searching, and a tap on the dim cancels like Cancel", () => {
    renderSearch()
    expect(screen.queryByTestId("board-search-dim")).toBeNull()
    type("them")
    fireEvent.press(screen.getByTestId("board-search-dim"))
    expect(field().props.value).toBe("")
    expect(onSearchingChange).toHaveBeenLastCalledWith(false)
    expect(screen.queryByTestId("board-search-dim")).toBeNull()
  })

  it("focuses the field from a tab, and names the tab in the placeholder", () => {
    const focusField = jest.spyOn(TextInput.prototype, "focus")
    renderSearch()
    expect(field().props.placeholder).toBe("Search anything")
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    expect(focusField).toHaveBeenCalledTimes(1)
    expect(field().props.placeholder).toBe("Search rules")
    expect(screen.getByTestId("board-search-tab-rules").props.accessibilityState).toMatchObject({
      selected: true,
    })
  })

  it("keeps the list between the tabs and the keyboard", () => {
    Object.assign(mockKeyboard, { isVisible: true, height: 300 })
    renderSearch()
    fireEvent(screen.getByTestId("board-search-header"), "layout", {
      nativeEvent: { layout: { height: 86 } },
    })
    focus()
    fireEvent.press(screen.getByTestId("board-search-tab-settings"))
    const { height } = Dimensions.get("window")
    expect(screen.getByTestId("board-search-results")).toHaveStyle({
      maxHeight: height - 8 - 86 - 300 - 12,
    })
  })

  it("lists Account and every setting in Settings, each opening Settings at it", () => {
    renderSearch()
    focus()
    fireEvent.press(screen.getByTestId("board-search-tab-settings"))
    expect(rowKeys().slice(0, 3)).toEqual(["screen:account", "setting:game", "setting:players"])
    expect(screen.getByTestId("board-search-row-setting:theme")).toHaveTextContent(/Theme.*System/)
    fireEvent.press(screen.getByTestId("board-search-row-setting:theme"))
    expect(go.settings).toHaveBeenCalledWith("theme")
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it("opens the scanner from All and the collection from Cards", () => {
    renderSearch()
    focus()
    fireEvent.press(screen.getByTestId("board-search-row-scan"))
    expect(openCards).toHaveBeenLastCalledWith("mtg", "scan")
    fireEvent.press(screen.getByTestId("board-search-tab-cards"))
    expect(rowKeys()).toEqual(["collection"])
    fireEvent.press(screen.getByTestId("board-search-row-collection"))
    expect(openCards).toHaveBeenLastCalledWith("mtg")
  })

  it("reads a typed code as a search, not a game to join", () => {
    renderSearch()
    type("jsa7pu")
    expect(rowKeys()).toEqual(["nothing"])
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
    expect(rowKeys()).toEqual(["term:Trample", "rule:702.19c"])
    fireEvent.press(screen.getByTestId("board-search-row-term:Trample"))
    expect(onRules).toHaveBeenCalledWith("mtg", "702.19")
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19c"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", "702.19c")
  })

  it("goes to decks, settings and screens by name", () => {
    renderSearch()
    type("prosper")
    fireEvent.press(screen.getByTestId("board-search-row-deck:Prosper, Tome-Bound"))
    expect(go.decks).toHaveBeenCalledTimes(1)
    fireEvent.changeText(field(), "them")
    fireEvent.press(screen.getByTestId("board-search-row-setting:theme"))
    expect(go.settings).toHaveBeenLastCalledWith("theme")
    fireEvent.changeText(field(), "sett")
    fireEvent.press(screen.getByTestId("board-search-row-screen:settings"))
    expect(go.settings).toHaveBeenCalledTimes(2)
  })

  it("narrows by tab", () => {
    renderSearch()
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    type("sol")
    expect(screen.queryByTestId("board-search-row-card:sol-ring")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-tab-all"))
    expect(screen.getByTestId("board-search-row-card:sol-ring")).toBeTruthy()
  })

  it("offers no Cards or Rules tab on a board without a game", () => {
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
    expect(screen.queryByTestId("board-search-tab-cards")).toBeNull()
    expect(screen.queryByTestId("board-search-tab-rules")).toBeNull()
    expect(screen.getByTestId("board-search-tab-settings")).toBeTruthy()
  })

  it("offers no Cards tab and a rules row for a game without offline rules", () => {
    renderSearch("pokemon")
    expect(screen.queryByTestId("board-search-tab-cards")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    focus()
    expect(rowKeys()).toEqual(["rules"])
  })
})
