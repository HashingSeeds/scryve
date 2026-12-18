import { Linking } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { GAME_RULES } from "@/features/rules/gameRules"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"

import RulesRoute from "../app/rules"

function renderRoute() {
  return render(
    <ThemeProvider initialContext="dark">
      <RulesRoute />
    </ThemeProvider>,
  )
}

const mockRulesScreen = jest.fn((_props: unknown) => null)
const mockBack = jest.fn()
const mockPush = jest.fn()

let mockParams: { system?: string; rule?: string; mid_game?: string } = {}
let mockRulesShown = true

jest.mock("expo-router", () => ({
  router: {
    back: () => mockBack(),
    canGoBack: () => true,
    push: (...args: unknown[]) => mockPush(...args),
    replace: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
  useRoute: () => ({ key: "rules" }),
}))
jest.mock("expo-router/react-navigation", () => ({
  ...jest.requireActual("expo-router/react-navigation"),
  useNavigationState: () => undefined,
}))

jest.mock("@/features/decks/useCapabilityReleased", () => ({
  useCapabilityReleased: () => () => mockRulesShown,
}))

jest.mock("@/screens/RulesScreen", () => ({
  RulesScreen: (props: unknown) => mockRulesScreen(props),
}))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))

type RulesScreenProps = {
  active?: boolean
  ruleId?: string
  back?: { label: string; onPress: () => void }
  onOpenRule: (id: string, query?: string) => void
  onCards?: () => void
}

function activeProps() {
  for (let i = mockRulesScreen.mock.calls.length - 1; i >= 0; i--) {
    const props = mockRulesScreen.mock.calls[i][0] as RulesScreenProps
    if (props.active) return props
  }
  throw new Error("no active RulesScreen render")
}

beforeEach(() => {
  mockRulesShown = true
  mockRulesScreen.mockClear()
  mockBack.mockClear()
  mockPush.mockClear()
})

it("opens a link-only system's page instead of showing Magic rules", () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  mockParams = { system: "riftbound" }
  renderRoute()
  expect(openURL).toHaveBeenCalledWith(GAME_RULES.riftbound.pageUrl)
  expect(mockRulesScreen).not.toHaveBeenCalled()
  expect(mockBack).toHaveBeenCalledTimes(1)
})

it("opens bundled quick-reference rules in-app for Pokemon, Yu-Gi-Oh!, and Lorcana", () => {
  for (const system of ["pokemon", "ygo", "lorcana"] as const) {
    mockParams = { system }
    renderRoute()
    expect(mockRulesScreen).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: GAME_RULES[system], system }),
    )
  }
})

it("shows Magic rules for a missing or unknown system", () => {
  for (const system of [undefined, "chess"]) {
    mockParams = { system }
    renderRoute()
    expect(mockRulesScreen).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: GAME_RULES.mtg }),
    )
  }
})

it("passes the mid-game flag from the route to the rules screen", () => {
  for (const [mid_game, midGame] of [
    ["1", true],
    [undefined, false],
  ] as const) {
    mockParams = { system: "mtg", ...(mid_game ? { mid_game } : {}) }
    renderRoute()
    expect(mockRulesScreen).toHaveBeenLastCalledWith(expect.objectContaining({ midGame }))
  }
})

it("links to the official page when the server switches a system's rules off", () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  mockParams = { system: "mtg" }
  mockRulesShown = false
  renderRoute()
  expect(openURL).toHaveBeenCalledWith(GAME_RULES.mtg.pageUrl)
  expect(mockRulesScreen).not.toHaveBeenCalled()
})

it("tracks rule navigation inside the sheet and only shows back for rule history", () => {
  mockParams = { system: "mtg" }
  renderRoute()

  expect(activeProps().ruleId).toBeUndefined()
  expect(activeProps().back).toBeUndefined()
  expect(activeProps().onCards).toBeUndefined()

  act(() => activeProps().onOpenRule("702.19"))
  expect(mockPush).not.toHaveBeenCalled()
  expect(activeProps().ruleId).toBe("702.19")
  expect(activeProps().back?.label).toBe("Rules")

  act(() => activeProps().onOpenRule("704.5"))
  expect(activeProps().ruleId).toBe("704.5")
  expect(activeProps().back?.label).toBe("702.19")

  act(() => activeProps().back?.onPress())
  expect(activeProps().ruleId).toBe("702.19")
  expect(mockBack).not.toHaveBeenCalled()

  act(() => activeProps().back?.onPress())
  expect(activeProps().ruleId).toBeUndefined()
  expect(activeProps().back).toBeUndefined()
  expect(mockBack).not.toHaveBeenCalled()
})

it("leaves the route from the sheet close button", () => {
  mockParams = { system: "mtg" }
  const view = renderRoute()
  act(() => activeProps().onOpenRule("702.19"))
  act(() => activeProps().onOpenRule("704.5"))

  fireEvent.press(view.getByTestId("rules-sheet-close"))
  expect(mockBack).toHaveBeenCalledTimes(1)
})

it("counts a rule again after going back and reopening it", () => {
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  mockParams = { system: "mtg" }
  const view = renderRoute()
  act(() => activeProps().onOpenRule("702.19", "trample"))
  act(() => activeProps().back?.onPress())
  expect(activeProps().ruleId).toBeUndefined()
  act(() => activeProps().onOpenRule("702.19", "trample"))

  view.unmount()
  expect(capture).toHaveBeenCalledWith(
    "rules_closed",
    expect.objectContaining({ open_count: 2, rule_path: "702.19,702.19" }),
  )
})

it("reports the rules opened, in order, when the route closes", () => {
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  mockParams = { system: "mtg", rule: "702.19", mid_game: "1" }
  const view = renderRoute()
  act(() => activeProps().onOpenRule("704.5", "death"))

  view.unmount()
  expect(capture).toHaveBeenCalledWith(
    "rules_closed",
    expect.objectContaining({
      system: "mtg",
      open_count: 2,
      rule: "704.5",
      rule_path: "702.19,704.5",
      query: "death",
      mid_game: true,
      search_surface: "rules",
    }),
  )
})
