// eslint-disable-next-line no-restricted-imports
import { FlatList, StyleSheet, TextInput } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import type { ComprehensiveRules } from "@/features/rules/comprehensiveRules"
import { GAME_RULES } from "@/features/rules/gameRules"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"
import { storage } from "@/utils/storage"

import { RulesScreen } from "./RulesScreen"

const mockRules: ComprehensiveRules = {
  effectiveDate: "September 25, 2026",
  chapters: [
    {
      id: "5",
      title: "Turn Structure",
      sections: [
        {
          id: "509",
          title: "Declare Blockers Step",
          rules: [
            {
              id: "509.1",
              text: "First, the defending player declares blockers (see rule 733).",
              examples: [],
            },
            { id: "509.1a", text: "The defending player chooses blockers.", examples: [] },
            { id: "509.1b", text: "Check restrictions.", examples: [] },
            { id: "509.1c", text: "Check requirements.", examples: [] },
            { id: "509.1d", text: "Determine costs.", examples: [] },
          ],
        },
      ],
    },
    {
      id: "7",
      title: "Additional Rules",
      sections: [
        {
          id: "702",
          title: "Keyword Abilities",
          rules: [
            { id: "702.19", text: "Trample", examples: [] },
            {
              id: "702.19a",
              text: "Trample is a static ability that modifies combat damage.",
              examples: [],
            },
            {
              id: "702.19g",
              text: "Multiple instances of trample on the same creature are redundant. Multiple instances of trample over planeswalkers are redundant.",
              examples: [],
            },
            { id: "702.26", text: "Phasing", examples: [] },
            { id: "702.26a", text: "Phasing is a static ability.", examples: [] },
          ],
        },
        {
          id: "733",
          title: "Handling Illegal Actions",
          rules: [
            { id: "733.1", text: "The entire action is reversed.", examples: [] },
            { id: "733.2", text: "Blocking requirements are in 509.1d.", examples: [] },
          ],
        },
      ],
    },
  ],
  glossary: [
    { term: "Illegal Action", text: "An action that breaks the rules. See rule 733.2." },
    { term: "Illegal Target", text: "A target that can't be chosen." },
    { term: "Phase", text: "A part of a turn." },
    {
      term: "Phasing",
      text: "A permanent that phases out is treated as though it doesn't exist. See rule 702.26.",
    },
  ],
  notice: [],
}

jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))
jest.mock("@/features/rules/rulesSource", () => ({
  useComprehensiveRules: () => ({ rules: mockRules, failed: false, retry: jest.fn() }),
  loadStoredRules: () => ({ rules: mockRules }),
}))
const mockCard = {
  cardId: "card-1",
  oracleId: "oracle-card-1",
  name: "Illegal Ruling",
  typeLine: "Instant",
  oracleText: "Counter target spell.",
}
const mockPhasingCard = { cardId: "card-2", name: "The Phasing of Zhalfir" }
const mockBorgCard = {
  cardId: "card-borg",
  name: "The Borg Queen",
  typeLine: "Legendary Artifact Creature — Borg Noble",
  oracleText:
    "Assimilate that card. (To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.)",
  keywords: "Assimilate",
}
jest.mock("@/features/rules/localCards", () => ({
  useLocalCardSearch: (_game: string, query: string) =>
    query.toLowerCase().startsWith("ille")
      ? [mockCard]
      : query.toLowerCase() === "phasing"
        ? [mockPhasingCard]
        : [],
  useKeywordRemindersVersion: () => 0,
  lookupKeywordReminder: () => undefined,
  findLocalCardByName: (_game: string, name: string) =>
    name === "The Borg Queen" ? mockBorgCard : undefined,
  searchKeywordReminders: (_game: string, query: string) => {
    const q = query.trim().toLowerCase()
    const all = [
      {
        term: "Assimilate",
        text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
        cardName: "The Borg Queen",
        exact: q === "assimilate",
      },
      {
        term: "Phasing",
        text: "Duplicate reminder text that the CR already defines.",
        cardName: "The Phasing of Zhalfir",
        exact: q === "phasing",
      },
    ]
    return all.filter((entry) => entry.term.toLowerCase().startsWith(q))
  },
}))
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) =>
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
}))

function renderRules(
  props: {
    ruleId?: string
    initialQuery?: string
    backLabel?: string
    onOpenRule?: (id: string) => void
    onReturnToGame?: () => void
    midGame?: boolean
  } = {},
) {
  return render(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        back={{ label: props.backLabel ?? "Game", onPress: jest.fn() }}
        onOpenRule={props.onOpenRule ?? jest.fn()}
        onReturnToGame={props.onReturnToGame}
        initialQuery={props.initialQuery}
        ruleId={props.ruleId}
        midGame={props.midGame}
      />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  storage.clearAll()
  catalogDb.clearAll()
})

it("opens a chapter in place to list its sections", () => {
  const view = renderRules()
  expect(view.queryByTestId("rules-section-509")).toBeNull()
  fireEvent.press(view.getByTestId("rules-chapter-5"))
  expect(view.getByTestId("rules-section-509")).toBeTruthy()
})

it("peeks at a referenced rule without leaving the section", () => {
  const onOpenRule = jest.fn()
  const view = renderRules({ ruleId: "509.1", onOpenRule })
  fireEvent.press(view.getByText("733"))
  expect(view.getByTestId("rule-peek-733")).toBeTruthy()
  expect(view.getByText("733.1 The entire action is reversed.")).toBeTruthy()
  expect(onOpenRule).not.toHaveBeenCalled()
  fireEvent.press(view.getByText("Open"))
  expect(onOpenRule).toHaveBeenCalledWith("733")
})

it("peeks from the referenced subrule, not the start of its group", () => {
  const view = renderRules({ ruleId: "733" })
  fireEvent.press(view.getByText("509.1d"))
  expect(view.getByText("509.1d Determine costs.")).toBeTruthy()
  expect(
    view.queryByText("509.1 First, the defending player declares blockers (see rule 733)."),
  ).toBeNull()
})

it("pins the opened rule to the top even when its section is shorter than the screen", () => {
  const scrollToIndex = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation()
  const view = renderRules({ ruleId: "702.19a" })
  const list = view.getByTestId("rules-list")
  const layout = (height: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width: 300, height } },
  })
  fireEvent(list, "layout", layout(600))
  fireEvent(view.getByTestId("rule-702.19"), "layout", layout(40))
  fireEvent(list, "contentSizeChange", 300, 200)
  expect(scrollToIndex).not.toHaveBeenCalled()
  expect(StyleSheet.flatten(list.props.contentContainerStyle)).toMatchObject({ minHeight: 640 })

  fireEvent(list, "contentSizeChange", 300, 639.7)
  expect(scrollToIndex).toHaveBeenCalledTimes(1)
  expect(scrollToIndex).toHaveBeenCalledWith({ index: 1, animated: false })
  scrollToIndex.mockRestore()
})

it("opens the rule a glossary entry cites from anywhere on its row", () => {
  const onOpenRule = jest.fn()
  const view = renderRules({ onOpenRule })
  fireEvent.changeText(view.getByTestId("rules-search"), "Illegal")
  fireEvent.press(view.getByTestId("rules-term-Illegal Action"))
  expect(onOpenRule).toHaveBeenCalledWith("733.2", "Illegal")
  expect(view.queryByTestId("rules-term-Illegal Target")).toBeNull()
})

it("shows keyword topic titles on search results and in Recent", () => {
  const view = renderRules()
  fireEvent.changeText(view.getByTestId("rules-search"), "trample")
  expect(view.getByTestId("rule-702.19")).toBeTruthy()
  expect(view.getAllByText("Trample").length).toBeGreaterThanOrEqual(2)
  expect(view.getByText("Keyword Abilities")).toBeTruthy()
  expect(view.getByText(/is a static ability that modifies combat damage/)).toBeTruthy()
  view.unmount()

  renderRules({ ruleId: "702.19" }).unmount()
  const reopened = renderRules()
  expect(reopened.getByTestId("rules-recent-702.19")).toBeTruthy()
  expect(reopened.getByText("Trample")).toBeTruthy()
})

it("opens with an initial search query", () => {
  const prefilled = renderRules({ initialQuery: "trample" })
  expect(prefilled.getByTestId("rule-702.19")).toBeTruthy()
})

it("lists rules you opened under Recent", () => {
  renderRules({ ruleId: "509.1" }).unmount()
  const view = renderRules()
  expect(view.getByTestId("rules-recent-509.1")).toBeTruthy()
})

it("reports a search once, and each result opened from it with its rule and the search text", () => {
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  const view = renderRules()
  fireEvent.changeText(view.getByTestId("rules-search"), "Block")
  fireEvent.press(view.getByTestId("rule-509.1"))
  fireEvent.press(view.getByTestId("rule-733.2"))
  fireEvent.changeText(view.getByTestId("rules-search"), "Banding")
  view.unmount()
  expect(capture.mock.calls).toEqual([
    [
      "rules_search",
      {
        system: "mtg",
        result_count: 2,
        top_results: "733.2,509.1",
        query: "Block",
        mid_game: false,
        search_surface: "rules",
      },
    ],
    [
      "rules_opened",
      {
        system: "mtg",
        rank: 2,
        open_count: 1,
        rule: "509.1",
        query: "Block",
        mid_game: false,
        search_surface: "rules",
      },
    ],
    [
      "rules_opened",
      {
        system: "mtg",
        rank: 1,
        open_count: 2,
        rule: "733.2",
        query: "Block",
        mid_game: false,
        search_surface: "rules",
      },
    ],
    [
      "rules_search",
      {
        system: "mtg",
        result_count: 0,
        top_results: "",
        query: "Banding",
        mid_game: false,
        search_surface: "rules",
      },
    ],
  ])
})

it("reports a card pick from search as card_picked, flushes rules_search, and counts successive picks", () => {
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  const view = renderRules({ midGame: true })
  const field = view.getByTestId("rules-search")
  fireEvent.changeText(field, "illegal")
  fireEvent.press(view.getByTestId("rules-card-card-1"))
  const searched = capture.mock.calls.find(([event]) => event === "rules_search")?.[1] as {
    top_results?: string
  }
  expect(searched?.top_results).toContain("card")
  expect(capture).toHaveBeenLastCalledWith("card_picked", {
    system: "mtg",
    rank: 1,
    pick_count: 1,
    card: "Illegal Ruling",
    query: "illegal",
    mid_game: true,
    search_surface: "rules",
  })
  fireEvent.press(view.getByTestId("rules-card-card-1"))
  expect(capture).toHaveBeenLastCalledWith("card_picked", {
    system: "mtg",
    rank: 1,
    pick_count: 2,
    card: "Illegal Ruling",
    query: "illegal",
    mid_game: true,
    search_surface: "rules",
  })
  fireEvent.changeText(field, "")
  view.unmount()
  expect(capture.mock.calls.filter(([event]) => event === "rules_search")).toHaveLength(1)
  expect(capture.mock.calls.some(([event]) => event === "rules_opened")).toBe(false)
})

it("reports a search after typing settles, and drops one cleared before then", () => {
  jest.useFakeTimers()
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  const view = renderRules()
  const field = view.getByTestId("rules-search")
  fireEvent.changeText(field, "Blo")
  fireEvent.changeText(field, "")
  act(() => jest.advanceTimersByTime(2000))
  expect(capture).not.toHaveBeenCalled()
  fireEvent.changeText(field, "Block")
  act(() => jest.advanceTimersByTime(1500))
  expect(capture).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(capture).toHaveBeenCalledTimes(1)
  jest.useRealTimers()
})

it("lists a card by name above rules but below an exact term, a half-typed one below rules, and opens it", () => {
  const view = renderRules()
  const order = () =>
    view.getAllByTestId(/^(rules-card|rules-term|rule)-/).map((row) => row.props.testID)

  fireEvent.changeText(view.getByTestId("rules-search"), "Illegal")
  expect(order()[0]).toBe("rules-card-card-1")

  fireEvent.changeText(view.getByTestId("rules-search"), "illegal action")
  expect(order().slice(0, 2)).toEqual(["rules-term-Illegal Action", "rule-733.1"])
  expect(order().at(-1)).toBe("rules-card-card-1")

  fireEvent.changeText(view.getByTestId("rules-search"), "phasing")
  expect(order().slice(0, 2)).toEqual(["rules-term-Phasing", "rules-card-card-2"])

  fireEvent.changeText(view.getByTestId("rules-search"), "illeg")
  expect(order().at(-1)).toBe("rules-card-card-1")

  fireEvent.press(view.getByTestId("rules-card-card-1"))
  expect(view.getAllByText("Counter target spell.")).toHaveLength(2)
})

it("renders rule numbers trailing and unconstrained by fixed widths across Recent, Contents, Search, and Reader", () => {
  renderRules({ ruleId: "702.19g" }).unmount()
  const view = renderRules()

  const recentId = view.getByText("702.19g")
  expect(StyleSheet.flatten(recentId.props.style)).toMatchObject({ flexShrink: 0 })
  expect(StyleSheet.flatten(recentId.props.style).width).toBeUndefined()

  fireEvent.press(view.getByText("Contents"))
  const chapterId = view.getByText("5")
  expect(StyleSheet.flatten(chapterId.props.style).width).toBeUndefined()
  fireEvent.press(view.getByTestId("rules-chapter-5"))
  const sectionId = view.getByText("509")
  expect(StyleSheet.flatten(sectionId.props.style).width).toBeUndefined()

  fireEvent.changeText(view.getByTestId("rules-search"), "trample")
  const searchId = view.getByText("702.19")
  expect(StyleSheet.flatten(searchId.props.style)).toMatchObject({ flexShrink: 0 })
  expect(StyleSheet.flatten(searchId.props.style).width).toBeUndefined()
  view.unmount()

  const reader = renderRules({ ruleId: "702.19g" })
  const readerId = reader.getByText("702.19g")
  expect(StyleSheet.flatten(readerId.props.style).width).toBeUndefined()
})

it("surfaces offline card rulings in search, shows ruling counts on card rows, and opens rulings expanded", async () => {
  const doubling = {
    cardId: "11111111-2222-3333-4444-555555555555",
    oracleId: "oracle-doubling",
    name: "Doubling Season",
    typeLine: "Enchantment",
    oracleText: "If an effect would put counters on a permanent...",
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
      {
        cardId: mockCard.cardId,
        nameKey: "illegal ruling",
        rank: 20,
        json: JSON.stringify(mockCard),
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
              comment:
                "Planeswalkers will enter the battlefield with double the normal number of loyalty counters.",
            },
          ],
        }),
      },
      {
        cardId: "oracle-card-1",
        json: JSON.stringify({
          oracleId: "oracle-card-1",
          rulings: [
            { publishedAt: "2020-01-01", comment: "First ruling." },
            { publishedAt: "2021-01-01", comment: "Second ruling." },
          ],
        }),
      },
    ],
    "2026-12-15T00:00:00Z",
  )

  const view = renderRules()
  fireEvent.changeText(view.getByTestId("rules-search"), "Illegal")
  expect(view.getByText("2 rulings")).toBeTruthy()

  fireEvent.changeText(view.getByTestId("rules-search"), "doubling season planeswalker")
  const rulingRow = view.getByTestId(`rules-ruling-${doubling.cardId}`)
  expect(rulingRow).toBeTruthy()
  fireEvent.press(rulingRow)
  expect(view.getByTestId("card-ruling-target")).toBeTruthy()
  expect(
    view.getAllByText(
      "Planeswalkers will enter the battlefield with double the normal number of loyalty counters.",
    ).length,
  ).toBeGreaterThanOrEqual(1)
})

it("shows reminder-text fallbacks for mechanics missing from the CR and skips duplicates already in the CR", () => {
  const view = renderRules()

  fireEvent.changeText(view.getByTestId("rules-search"), "phasing")
  expect(view.queryByTestId("rules-reminder-Phasing")).toBeNull()

  fireEvent.changeText(view.getByTestId("rules-search"), "assimilate")
  const reminderRow = view.getByTestId("rules-reminder-Assimilate")
  expect(reminderRow).toBeTruthy()
  expect(reminderRow.props.accessibilityLabel).toContain(
    "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
  )
  expect(view.getByText("Reminder text")).toBeTruthy()
  expect(
    view.getByText(
      "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
    ),
  ).toBeTruthy()

  fireEvent.press(view.getByTestId("rules-reminder-Assimilate"))
  expect(view.getByText("The Borg Queen")).toBeTruthy()
})

it("shows Back to game in the header when provided", () => {
  const onReturnToGame = jest.fn()
  const view = renderRules({ ruleId: "702.19", backLabel: "Search", onReturnToGame })
  fireEvent.press(view.getByText("Back to game"))
  expect(onReturnToGame).toHaveBeenCalledTimes(1)
})

it("focuses rules search only on initial home open, not after drilling into a rule and returning", () => {
  const focusSpy = jest.spyOn(TextInput.prototype, "focus")
  focusSpy.mockClear()
  const onOpenRule = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <RulesScreen source={GAME_RULES.mtg} system="mtg" entryKey="root" onOpenRule={onOpenRule} />
    </ThemeProvider>,
  )
  expect(focusSpy).toHaveBeenCalledTimes(1)
  focusSpy.mockClear()

  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="702.19-1"
        ruleId="702.19"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen source={GAME_RULES.mtg} system="mtg" entryKey="root" onOpenRule={onOpenRule} />
    </ThemeProvider>,
  )
  expect(focusSpy).not.toHaveBeenCalled()
  focusSpy.mockRestore()
})

it("waits for a two-stage layout to reach the saved height before restoring scroll offset on pop", () => {
  const scrollToOffset = jest
    .spyOn(FlatList.prototype, "scrollToOffset")
    .mockImplementation(() => {})
  const onOpenRule = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent.scroll(view.getByTestId("rules-list"), {
    nativeEvent: {
      contentOffset: { x: 0, y: 240 },
      contentSize: { width: 400, height: 1200 },
      layoutMeasurement: { width: 400, height: 700 },
    },
  })
  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="733-1"
        ruleId="733"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  scrollToOffset.mockClear()

  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent(view.getByTestId("rules-list"), "layout", {
    nativeEvent: { layout: { height: 700 } },
  })
  fireEvent(view.getByTestId("rules-list"), "contentSizeChange", 400, 180)
  expect(scrollToOffset).not.toHaveBeenCalled()

  fireEvent(view.getByTestId("rule-702.19"), "layout", {
    nativeEvent: { layout: { height: 60 } },
  })
  fireEvent(view.getByTestId("rule-702.19a"), "layout", {
    nativeEvent: { layout: { height: 140 } },
  })
  fireEvent(view.getByTestId("rules-list"), "contentSizeChange", 400, 900)
  expect(scrollToOffset).not.toHaveBeenCalled()

  fireEvent(view.getByTestId("rules-list"), "contentSizeChange", 400, 1000)
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 240, animated: false })
  scrollToOffset.mockRestore()
})

it("clamps restored scroll offset to the closest reachable offset when the list settles shorter", () => {
  jest.useFakeTimers()
  const scrollToOffset = jest
    .spyOn(FlatList.prototype, "scrollToOffset")
    .mockImplementation(() => {})
  const onOpenRule = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent.scroll(view.getByTestId("rules-list"), {
    nativeEvent: {
      contentOffset: { x: 0, y: 240 },
      contentSize: { width: 400, height: 1200 },
      layoutMeasurement: { width: 400, height: 700 },
    },
  })
  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="733-1"
        ruleId="733"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  scrollToOffset.mockClear()

  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent(view.getByTestId("rules-list"), "layout", {
    nativeEvent: { layout: { height: 700 } },
  })
  fireEvent(view.getByTestId("rule-702.19"), "layout", {
    nativeEvent: { layout: { height: 60 } },
  })
  fireEvent(view.getByTestId("rule-702.19a"), "layout", {
    nativeEvent: { layout: { height: 140 } },
  })
  fireEvent(view.getByTestId("rules-list"), "contentSizeChange", 400, 900)
  expect(scrollToOffset).not.toHaveBeenCalled()

  act(() => {
    jest.advanceTimersByTime(150)
  })
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 200, animated: false })
  scrollToOffset.mockRestore()
  jest.useRealTimers()
})

it("cancels pending scroll restoration when the player scrolls first", () => {
  jest.useFakeTimers()
  const scrollToOffset = jest
    .spyOn(FlatList.prototype, "scrollToOffset")
    .mockImplementation(() => {})
  const onOpenRule = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent.scroll(view.getByTestId("rules-list"), {
    nativeEvent: {
      contentOffset: { x: 0, y: 240 },
      contentSize: { width: 400, height: 1200 },
      layoutMeasurement: { width: 400, height: 700 },
    },
  })
  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="733-1"
        ruleId="733"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  scrollToOffset.mockClear()

  view.rerender(
    <ThemeProvider initialContext="dark">
      <RulesScreen
        source={GAME_RULES.mtg}
        system="mtg"
        entryKey="root"
        ruleId="702.19g"
        onOpenRule={onOpenRule}
      />
    </ThemeProvider>,
  )
  fireEvent(view.getByTestId("rules-list"), "layout", {
    nativeEvent: { layout: { height: 700 } },
  })
  fireEvent(view.getByTestId("rule-702.19"), "layout", {
    nativeEvent: { layout: { height: 60 } },
  })
  fireEvent(view.getByTestId("rule-702.19a"), "layout", {
    nativeEvent: { layout: { height: 140 } },
  })
  fireEvent(view.getByTestId("rules-list"), "contentSizeChange", 400, 900)
  fireEvent.scroll(view.getByTestId("rules-list"), {
    nativeEvent: {
      contentOffset: { x: 0, y: 80 },
      contentSize: { width: 400, height: 900 },
      layoutMeasurement: { width: 400, height: 700 },
    },
  })

  act(() => {
    jest.advanceTimersByTime(150)
  })
  expect(scrollToOffset).not.toHaveBeenCalled()
  scrollToOffset.mockRestore()
  jest.useRealTimers()
})
