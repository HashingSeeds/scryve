// eslint-disable-next-line no-restricted-imports
import { Dimensions, Linking, TextInput } from "react-native"
import { act, fireEvent, render, screen, within } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { parseMagicCards } from "@/features/decks/localMagicSearch"
import { openCards } from "@/features/library/openCards"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"

import { BoardSearch } from "./BoardSearch"
import { magicTextIndex } from "../../../convex/lib/magicDataset"

jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))

const doublingCards = [
  {
    scryfallId: "printing",
    oracleId: "doubling",
    name: "Doubling Season",
    textKey:
      "if an effect would create one or more tokens under your control it creates twice that many of those tokens instead if an effect would put counters on a permanent you control it puts twice that many of those counters on that permanent instead",
  },
]
const mockMagic = parseMagicCards(
  JSON.stringify({ version: "1", cards: doublingCards, textIndex: magicTextIndex(doublingCards) }),
)
const mockUseMagicCards = jest.fn((game: string) => (game ? mockMagic : undefined))
jest.mock("@/features/decks/useMagicCards", () => ({
  useMagicCards: (game: string) => mockUseMagicCards(game),
}))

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
  useLocalCardSearch: (_game: string, query: string) => {
    const needle = query.toLowerCase()
    if (query && "sol ring".startsWith(needle))
      return [{ cardId: "sol-ring", name: "Sol Ring", typeLine: "Artifact" }]
    if (query && "trample".startsWith(needle))
      return [{ cardId: "trampler", name: "Trampling Beast", typeLine: "Creature" }]
    return []
  },
}))
jest.mock("@/features/rules/rulesSource", () => {
  const actual = jest.requireActual<typeof import("@/features/rules/rulesSource")>(
    "@/features/rules/rulesSource",
  )
  return {
    loadStoredRules: (source: Parameters<typeof actual.loadStoredRules>[0]) =>
      source?.format === "bundled" ? actual.loadStoredRules(source) : { rules: {} },
    downloadRules: jest.fn(),
  }
})
jest.mock("@/features/rules/comprehensiveRules", () => {
  const actual = jest.requireActual<typeof import("@/features/rules/comprehensiveRules")>(
    "@/features/rules/comprehensiveRules",
  )
  const heading = { id: "702.19", text: "Trample", examples: [] as string[] }
  const defining = {
    id: "702.19a",
    text: "Trample is a static ability that modifies the rules for assigning combat damage.",
    examples: [] as string[],
  }
  const hasChapters = (rules: unknown): rules is Parameters<typeof actual.searchRules>[0] =>
    Boolean(rules && typeof rules === "object" && "chapters" in rules)
  return {
    ...actual,
    searchRules: (rules: unknown, query: string, limit?: number) => {
      if (hasChapters(rules)) return actual.searchRules(rules, query, limit)
      const needle = query.trim().toLowerCase()
      if (needle && "trample".startsWith(needle))
        return [
          { kind: "rule" as const, rule: heading, matched: new Set(["trampl"]) },
          {
            kind: "term" as const,
            entry: { term: "Trample", text: "A keyword ability. See rule 702.19." },
          },
        ]
      if (actual.normalizeRuleNumber(needle) === "702.19")
        return [{ kind: "rule" as const, rule: heading }]
      return []
    },
    ruleContext: (rules: unknown, id: string) =>
      hasChapters(rules)
        ? actual.ruleContext(rules, id)
        : {
            topic: "Trample",
            group: [heading, defining],
            section: { id: "702", title: "Keyword Abilities", rules: [heading, defining] },
          },
    ruleReferences: (text: string, reference: RegExp) =>
      text === "A keyword ability. See rule 702.19."
        ? ["A keyword ability. See rule ", { id: "702.19" }, "."]
        : actual.ruleReferences(text, reference),
  }
})
jest.mock("@/components/CardFocusDialog", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react")
  const { Text: MockText, Pressable } =
    jest.requireActual<typeof import("react-native")>("react-native")
  return {
    CardFocusDialog: ({
      card,
      initialRulingsOpen,
      focusRulingKey,
      visible,
      onClose,
      onOpenRule,
      onDismissed,
    }: {
      card: { name: string }
      initialRulingsOpen?: boolean
      focusRulingKey?: string
      visible?: boolean
      onClose?: () => void
      onOpenRule?: (id: string) => void
      onDismissed?: () => void
    }) => {
      // why: the real dialog reports its dismissal once the leaving animation ends, so presence can move on.
      useEffect(() => {
        if (visible === false) onDismissed?.()
      })
      if (visible === false) return null
      return (
        <>
          <MockText testID="card-focus">
            {`${card.name}${initialRulingsOpen ? ":rulings" : ""}${focusRulingKey ? ":target" : ""}`}
          </MockText>
          <Pressable testID="card-focus-close" onPress={onClose} />
          <Pressable testID="card-focus-open-rule" onPress={() => onOpenRule?.("702.19")} />
        </>
      )
    },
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

function renderSearch(
  system: "mtg" | "pokemon" | "ygo" | "lorcana" | "riftbound" = "mtg",
  destinations: Partial<typeof go> = go,
  midGame = false,
) {
  return render(
    <ThemeProvider initialContext="dark">
      <BoardSearch
        system={system}
        go={destinations}
        midGame={midGame}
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
  catalogDb.clearAll()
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

  it.each(["all", "cards"])("finds a card by its rules text in %s", (tab) => {
    const doubling = { cardId: "doubling", name: "Doubling Season", typeLine: "Enchantment" }
    const records = jest.spyOn(catalogDb, "findLocalCardsByNames").mockReturnValue([doubling])
    renderSearch()
    fireEvent.press(screen.getByTestId(`board-search-tab-${tab}`))
    type("sol")
    expect(mockUseMagicCards).toHaveBeenLastCalledWith("")
    for (const query of ["double t", "double tok", "double tokens", "double counters"]) {
      type(query)
      expect(screen.getByTestId("board-search-row-card:doubling")).toHaveTextContent(/twice/)
    }
    expect(screen.getByTestId("board-search-row-card:doubling")).toHaveTextContent(
      /twice that many of those counters/,
    )
    fireEvent.press(screen.getByTestId("board-search-row-card:doubling"))
    expect(screen.getByTestId("card-focus")).toHaveTextContent("Doubling Season")
    records.mockRestore()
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
    expect(rowKeys()).toEqual(["term:Trample", "rule:702.19", "card:trampler"])
    fireEvent.press(screen.getByTestId("board-search-row-term:Trample"))
    expect(onRules).toHaveBeenNthCalledWith(1, "mtg", "702.19", false)
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19"))
    expect(onRules).toHaveBeenCalledTimes(2)
    expect(onRules).toHaveBeenNthCalledWith(2, "mtg", "702.19", false)
    expect(onLeave).not.toHaveBeenCalled()
  })

  it("keeps the same search under a rule, so the player can try the next result", () => {
    renderSearch("mtg", go, true)
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    type("trample")
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19"))
    expect(onRules).toHaveBeenNthCalledWith(1, "mtg", "702.19", true)
    expect(onLeave).not.toHaveBeenCalled()
    expect(field().props.value).toBe("trample")
    expect(screen.getByTestId("board-search-tab-rules").props.accessibilityState).toMatchObject({
      selected: true,
    })
    expect(rowKeys()).toEqual(["term:Trample", "rule:702.19"])
    fireEvent.press(screen.getByTestId("board-search-row-term:Trample"))
    expect(onRules).toHaveBeenCalledTimes(2)
    expect(onRules).toHaveBeenNthCalledWith(2, "mtg", "702.19", true)
    expect(onLeave).not.toHaveBeenCalled()
    expect(field().props.value).toBe("trample")
  })

  it("holds the list size when opening a rule dismisses the keyboard, so the place survives", () => {
    Object.assign(mockKeyboard, { isVisible: true, height: 300 })
    const view = renderSearch()
    fireEvent(screen.getByTestId("board-search-header"), "layout", {
      nativeEvent: { layout: { height: 86 } },
    })
    type("trample")
    const { height } = Dimensions.get("window")
    expect(screen.getByTestId("board-search-results")).toHaveStyle({
      maxHeight: height - 8 - 86 - 300 - 12,
    })
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19"))
    Object.assign(mockKeyboard, { isVisible: false, height: 0 })
    fireEvent.press(screen.getByTestId("board-search-tab-settings"))
    expect(screen.getByTestId("board-search-results")).toHaveStyle({
      maxHeight: height - 8 - 86 - 300 - 12,
    })
    view.unmount()
  })

  it("clears the held keyboard height when the window changes size", () => {
    Object.assign(mockKeyboard, { isVisible: true, height: 300 })
    const view = renderSearch()
    fireEvent(screen.getByTestId("board-search-header"), "layout", {
      nativeEvent: { layout: { height: 86 } },
    })
    type("trample")
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19"))
    Object.assign(mockKeyboard, { isVisible: false, height: 0 })
    const original = {
      window: Dimensions.get("window"),
      screen: Dimensions.get("screen"),
    }
    act(() => {
      Dimensions.set({ window: { ...original.window, width: 2400, height: 1080 } })
    })
    expect(screen.getByTestId("board-search-results")).toHaveStyle({
      maxHeight: 1080 - 8 - 86 - 12,
    })
    act(() => {
      Dimensions.set(original)
    })
    view.unmount()
  })

  it("closes card details back onto the same search, and keeps it under a rule opened from the card", () => {
    renderSearch()
    type("sol")
    fireEvent.press(screen.getByTestId("board-search-row-card:sol-ring"))
    expect(screen.getByTestId("card-focus")).toHaveTextContent("Sol Ring")
    fireEvent.press(screen.getByTestId("card-focus-close"))
    expect(screen.queryByTestId("card-focus")).toBeNull()
    expect(field().props.value).toBe("sol")
    expect(rowKeys()).toContain("card:sol-ring")
    fireEvent.press(screen.getByTestId("board-search-row-card:sol-ring"))
    fireEvent.press(screen.getByTestId("card-focus-open-rule"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", "702.19", false)
    expect(onLeave).not.toHaveBeenCalled()
    expect(screen.queryByTestId("card-focus")).toBeNull()
    expect(field().props.value).toBe("sol")
    expect(screen.getByTestId("board-search-row-card:sol-ring")).toBeTruthy()
  })

  it("previews the defining text of a heading-only rule and highlights the match", () => {
    renderSearch()
    type("trample")
    const row = screen.getByTestId("board-search-row-rule:702.19")
    expect(row).toHaveTextContent(
      /Trample is a static ability that modifies the rules for assigning combat damage/,
    )
    expect(row).not.toHaveTextContent(/Trample · 702\.19\s*Trample$/)
    expect(
      within(row)
        .UNSAFE_getAllByType(Text)
        .some((node) => node.props.text === "Trample" && node.props.weight === "semiBold"),
    ).toBe(true)
    expect(
      within(row)
        .UNSAFE_getAllByType(Text)
        .some((node) => node.props.text === "702.19" && node.props.size === "xs"),
    ).toBe(true)
    expect(
      within(row)
        .UNSAFE_getAllByType(Text)
        .some((node) => node.props.numberOfLines === 3),
    ).toBe(true)
  })

  it("keeps card details to one line", () => {
    renderSearch()
    type("sol")
    expect(
      within(screen.getByTestId("board-search-row-card:sol-ring"))
        .UNSAFE_getAllByType(Text)
        .some((node) => node.props.text === "Artifact" && node.props.numberOfLines === 1),
    ).toBe(true)
  })

  it("logs rule searches and opens with the mid-game split, and stops when the query clears", () => {
    const capture = jest.mocked(captureAnalytics)
    const view = renderSearch("mtg", go, true)
    type("trample")
    fireEvent.press(screen.getByTestId("board-search-row-rule:702.19"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", "702.19", true)
    fireEvent.changeText(field(), "")
    view.unmount()
    expect(capture.mock.calls).toEqual([
      [
        "rules_search",
        {
          system: "mtg",
          result_count: 2,
          top_results: "glossary,702.19",
          query: "trample",
          mid_game: true,
          search_surface: "board",
        },
      ],
      [
        "rules_opened",
        {
          system: "mtg",
          rank: 2,
          open_count: 1,
          rule: "702.19",
          query: "trample",
          mid_game: true,
          search_surface: "board",
        },
      ],
    ])
  })

  it("logs card searches and picks, and reports nothing when the menu closes without a query", () => {
    const capture = jest.mocked(captureAnalytics)
    const view = renderSearch()
    type("sol")
    fireEvent.press(screen.getByTestId("board-search-row-card:sol-ring"))
    fireEvent.changeText(field(), "")
    view.unmount()
    expect(capture.mock.calls).toEqual([
      [
        "card_search",
        {
          system: "mtg",
          result_count: 1,
          query: "sol",
          mid_game: false,
          search_surface: "board",
        },
      ],
      [
        "card_picked",
        {
          system: "mtg",
          rank: 1,
          pick_count: 1,
          card: "Sol Ring",
          query: "sol",
          mid_game: false,
          search_surface: "board",
        },
      ],
    ])

    capture.mockClear()
    const idle = renderSearch()
    focus()
    idle.unmount()
    expect(capture).not.toHaveBeenCalled()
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

  it("keeps the search mounted for in-app full rules and closes it for external link-only rules", () => {
    const view = renderSearch("mtg")
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    focus()
    expect(rowKeys()).toEqual(["rules"])
    fireEvent.press(screen.getByTestId("board-search-row-rules"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", undefined, false)
    expect(onLeave).not.toHaveBeenCalled()
    view.unmount()

    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
    renderSearch("riftbound")
    expect(screen.queryByTestId("board-search-tab-cards")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    focus()
    expect(rowKeys()).toEqual(["rules"])
    fireEvent.press(screen.getByTestId("board-search-row-rules"))
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(openURL).toHaveBeenCalledTimes(1)
    openURL.mockRestore()
  })

  it("makes the search panel inert and hidden from accessibility as soon as closing begins", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <BoardSearch
          open
          system="mtg"
          go={go}
          onRules={onRules}
          onLeave={onLeave}
          onSearchingChange={onSearchingChange}
        />
      </ThemeProvider>,
    )
    expect(screen.getByTestId("board-search").props.pointerEvents).toBe("box-none")
    view.rerender(
      <ThemeProvider initialContext="dark">
        <BoardSearch
          open={false}
          system="mtg"
          go={go}
          onRules={onRules}
          onLeave={onLeave}
          onSearchingChange={onSearchingChange}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByTestId("board-search")).toBeNull()
    const panel = screen.getByTestId("board-search", { includeHiddenElements: true })
    expect(panel.props.pointerEvents).toBe("none")
    expect(panel.props.accessibilityElementsHidden).toBe(true)
    expect(panel.props.importantForAccessibility).toBe("no-hide-descendants")
  })

  it("shows a direct Sign in or Account button in the header until searching starts", () => {
    render(
      <ThemeProvider initialContext="dark">
        <BoardSearch
          system="mtg"
          accountEntry="signIn"
          go={go}
          onRules={onRules}
          onLeave={onLeave}
          onSearchingChange={onSearchingChange}
        />
      </ThemeProvider>,
    )
    const button = screen.getByTestId("board-search-account")
    expect(button).toHaveTextContent("Sign in")
    fireEvent.press(button)
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(go.account).toHaveBeenCalledTimes(1)

    focus()
    expect(screen.queryByTestId("board-search-account")).toBeNull()
    expect(screen.getByTestId("board-search-cancel")).toBeTruthy()
  })

  it.each([
    ["pokemon", "checkup", "rule:2.3a"],
    ["ygo", "segoc", "rule:4.3a"],
    ["lorcana", "ward", "term:Ward"],
  ] as const)(
    "searches real bundled quick-reference rules for %s",
    (system, query, expectedRow) => {
      const view = renderSearch(system)
      fireEvent.press(screen.getByTestId("board-search-tab-rules"))
      type(query)
      expect(rowKeys()).toContain(expectedRow)
      view.unmount()
    },
  )

  it("surfaces matching card rulings in BoardSearch and opens the card focused on that ruling", async () => {
    const doubling = {
      cardId: "11111111-2222-3333-4444-555555555555",
      oracleId: "oracle-doubling",
      name: "Doubling Season",
      typeLine: "Enchantment",
    }
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        {
          cardId: doubling.cardId,
          nameKey: "doubling season",
          rank: 10,
          json: JSON.stringify(doubling),
        },
      ],
      "2026-12-15T00:00:00Z",
    )
    await catalogDb.replaceCardRulingsAsync(
      "mtg",
      [
        {
          cardId: "oracle-doubling",
          json: JSON.stringify({
            oracleId: "oracle-doubling",
            rulings: [
              {
                publishedAt: "2020-08-07",
                comment: "Planeswalkers enter with double loyalty counters.",
              },
            ],
          }),
        },
      ],
      "2026-12-15T00:00:00Z",
    )

    renderSearch("mtg")
    type("doubling season planeswalker")
    const rulingRowKey = rowKeys().find((key) => key.startsWith(`ruling:${doubling.cardId}:`))
    expect(rulingRowKey).toBeDefined()
    expect(
      within(screen.getByTestId(`board-search-row-${rulingRowKey}`))
        .UNSAFE_getAllByType(Text)
        .some((node) => node.props.numberOfLines === 3),
    ).toBe(true)
    fireEvent.press(screen.getByTestId(`board-search-row-${rulingRowKey}`))
    expect(screen.getByTestId("card-focus")).toHaveTextContent("Doubling Season:rulings:target")
  })
})
