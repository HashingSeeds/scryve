// eslint-disable-next-line no-restricted-imports
import { Dimensions, TextInput } from "react-native"
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { openCards } from "@/features/library/openCards"
import type { ComprehensiveRules } from "@/features/rules/comprehensiveRules"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"
import { saveString } from "@/utils/storage"

import { BoardSearch } from "./BoardSearch"
import { encodeLocalCards } from "../../../convex/lib/localCards"
import { magicTextIndex } from "../../../convex/lib/magicDataset"

const { clearMagicCardsCache } = jest.requireActual<
  typeof import("@/features/decks/useMagicCards")
>("@/features/decks/useMagicCards")
jest.mock("@/features/decks/useMagicCards", () =>
  jest.requireActual("@/features/decks/useMagicCards"),
)
const mockReadMagic = jest.fn()
jest.mock("@/features/decks/magicCardsFile", () => ({
  savedMagicCards: () => mockReadMagic,
  saveMagicCards: jest.fn(),
}))
const doublingText =
  "if an effect would create one or more tokens under your control it creates twice that many of those tokens instead if an effect would put counters on a permanent you control it puts twice that many of those counters on that permanent instead"
const boardCards = [
  { cardId: "sol-ring", name: "Sol Ring", typeLine: "Artifact" },
  { cardId: "trampler", name: "Trampling Beast", typeLine: "Creature" },
  { cardId: "doubling", name: "Doubling Season", typeLine: "Enchantment" },
]
const magicFile = JSON.stringify({
  version: "1",
  cards: [
    {
      scryfallId: "printing",
      oracleId: "doubling",
      name: "Doubling Season",
      textKey: doublingText,
      legalFormats: [],
    },
  ],
  textIndex: magicTextIndex([
    {
      scryfallId: "printing",
      oracleId: "doubling",
      name: "Doubling Season",
      textKey: doublingText,
    },
  ]),
})

jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))

let mockStoredRules: ComprehensiveRules | undefined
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
jest.mock("@/features/rules/rulesSource", () => {
  const actual = jest.requireActual<typeof import("@/features/rules/rulesSource")>(
    "@/features/rules/rulesSource",
  )
  return {
    loadStoredRules: (source: Parameters<typeof actual.loadStoredRules>[0]) =>
      source?.format === "bundled"
        ? actual.loadStoredRules(source)
        : { rules: mockStoredRules ?? {} },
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

afterEach(async () => {
  await act(async () => {})
})

beforeEach(async () => {
  jest.clearAllMocks()
  mockStoredRules = undefined
  catalogDb.clearAll()
  clearMagicCardsCache()
  mockReadMagic.mockResolvedValue(magicFile)
  saveString("scryve.cards.mtg-dataset.v1", JSON.stringify({ checkedAt: Date.now() }))
  const { syncLocalCards } = jest.requireActual<typeof import("@/features/rules/localCards")>(
    "@/features/rules/localCards",
  )
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(encodeLocalCards("v1", boardCards))),
  })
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

  it.each(["all", "cards"])(
    "replays effect typing through SQLite and row selection in %s",
    async (tab) => {
      renderSearch()
      fireEvent.press(screen.getByTestId(`board-search-tab-${tab}`))
      type("doub")
      expect(rowKeys()).toContain("card:doubling")
      expect(mockReadMagic).not.toHaveBeenCalled()
      for (const query of [
        "double t",
        "double to",
        "double tok",
        "double token",
        "double counters",
      ]) {
        type(query)
        await waitFor(() => expect(rowKeys()).toContain("card:doubling"))
        expect(screen.getByTestId("board-search-row-card:doubling")).toHaveTextContent(/twice/)
      }
      expect(screen.getByTestId("board-search-row-card:doubling")).toHaveTextContent(
        /twice that many of those counters/,
      )
      fireEvent.press(screen.getByTestId("board-search-row-card:doubling"))
      expect(screen.getByTestId("card-focus")).toHaveTextContent("Doubling Season")
      expect(field().props.value).toBe("double counters")
      expect(mockReadMagic).toHaveBeenCalledTimes(1)
    },
  )

  it("keeps another game's card search on its own SQLite catalog", async () => {
    const { syncLocalCards } = jest.requireActual<typeof import("@/features/rules/localCards")>(
      "@/features/rules/localCards",
    )
    await syncLocalCards("lorcana", {
      fetcher: jest
        .fn()
        .mockResolvedValue(
          new Response(encodeLocalCards("v1", [{ cardId: "other-card", name: "Double Token" }])),
        ),
    })
    renderSearch("lorcana")
    type("double t")
    expect(rowKeys()).toContain("card:other-card")
    expect(mockReadMagic).not.toHaveBeenCalled()
  })

  it("does not let a late text-index load replace a newer query or tab", async () => {
    let finish!: (text: string) => void
    mockReadMagic.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve
      }),
    )
    renderSearch()
    type("double token")
    await waitFor(() => expect(mockReadMagic).toHaveBeenCalled())
    type("sol ring")
    await act(async () => finish(magicFile))
    expect(rowKeys()).toContain("card:sol-ring")
    expect(rowKeys()).not.toContain("card:doubling")
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    expect(rowKeys()).not.toContain("card:doubling")
    expect(rowKeys()).not.toContain("card:sol-ring")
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

  it("previews the relevant child and decisive sentence within a phone-sized text budget", () => {
    mockStoredRules = {
      chapters: [
        {
          id: "1",
          title: "Rules",
          sections: [
            {
              id: "701",
              title: "Actions",
              rules: [
                { id: "701.17", text: "Mill", examples: [] },
                {
                  id: "701.17a",
                  text: "For a player to mill a number of cards, that player puts that many cards from the top of their library into their graveyard.",
                  examples: [],
                },
                {
                  id: "701.17b",
                  text: "A player can’t mill a number of cards greater than the number of cards in their library. If given the choice to do so, they can’t choose to take that action. If instructed to do so, they mill as many as possible. Similarly, the player can’t pay a cost that includes milling a number of cards greater than the number of cards in their library.",
                  examples: [],
                },
                {
                  id: "113.7a",
                  text: "Once activated or triggered, an ability exists on the stack independently of its source. Destruction or removal of the source after that time won’t affect the ability. Note that some abilities cause a source to do something rather than the ability doing anything directly.",
                  examples: [],
                },
              ],
            },
          ],
        },
      ],
      glossary: [],
      notice: [],
    }
    renderSearch()
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    type("mill empty library")
    const mill = screen.getAllByTestId(/^board-search-row-rule:701.17/)[0]
    const previewText = (row: Parameters<typeof within>[0]) =>
      within(row)
        .UNSAFE_getAllByType(Text)
        .find((node) => node.props.numberOfLines === 3)!
        .findAllByType(Text)
        .map((node) => node.props.text ?? "")
        .join("")
    expect(previewText(mill).slice(0, 180)).toContain(
      "If instructed to do so, they mill as many as possible.",
    )
    expect(mill).toHaveTextContent(
      /can’t mill.*If instructed to do so, they mill as many as possible/,
    )
    type("destroy source ability")
    expect(previewText(screen.getByTestId("board-search-row-rule:113.7a")).slice(0, 180)).toContain(
      "won’t affect the ability",
    )
    expect(screen.getByTestId("board-search-row-rule:113.7a")).toHaveTextContent(
      /Destruction or removal of the source after that time won’t affect the ability/,
    )
  })

  it("searches real rule text through partial queries and opens the matching rule over the search", () => {
    const text =
      "Tapping or untapping a creature that’s already been declared as an attacker or blocker doesn’t remove it from combat and doesn’t prevent its combat damage."
    mockStoredRules = {
      chapters: [
        {
          id: "5",
          title: "Turn Structure",
          sections: [
            { id: "506", title: "Combat Phase", rules: [{ id: "506.4b", text, examples: [] }] },
          ],
        },
      ],
      glossary: [],
      notice: [],
    }
    renderSearch("mtg", go, true)
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    for (const query of ["blocker tap", "blocker tapped", "blocker tapped by attacker"]) {
      type(query)
      expect(screen.getByTestId("board-search-row-rule:506.4b")).toHaveTextContent(
        /doesn’t remove it from combat/,
      )
    }
    fireEvent.press(screen.getByTestId("board-search-row-rule:506.4b"))
    expect(onRules).toHaveBeenLastCalledWith("mtg", "506.4b", true)
    expect(field().props.value).toBe("blocker tapped by attacker")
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

  it("offers no Cards tab and a rules row for a game without offline rules", () => {
    renderSearch("riftbound")
    expect(screen.queryByTestId("board-search-tab-cards")).toBeNull()
    fireEvent.press(screen.getByTestId("board-search-tab-rules"))
    focus()
    expect(rowKeys()).toEqual(["rules"])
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
    fireEvent.press(screen.getByTestId(`board-search-row-${rulingRowKey}`))
    expect(screen.getByTestId("card-focus")).toHaveTextContent("Doubling Season:rulings:target")
  })
})
