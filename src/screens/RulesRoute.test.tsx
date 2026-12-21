import { type ContextType } from "react"
import { BackHandler, Linking } from "react-native"
import { act, render } from "@testing-library/react-native"
import { NavigationContext, NavigationRouteContext } from "expo-router/react-navigation"

import {
  isReturnToGamePendingForTests,
  resetReturnToGameForTests,
  setBoardMenuOpen,
} from "@/features/game/returnToGame"
import { GAME_RULES } from "@/features/rules/gameRules"
import { ThemeProvider } from "@/theme/context"
import { captureAnalytics } from "@/utils/analytics"

import RulesRoute from "../app/rules"

type RouteEntry = { key: string; name: string }

const mockSetOptions = jest.fn()

function renderRoute(below: RouteEntry | null = { key: "board-1", name: "game/current" }) {
  const routes: RouteEntry[] = below
    ? [below, { key: "rules-1", name: "rules" }]
    : [{ key: "rules-1", name: "rules" }]
  const navigation = {
    isFocused: () => true,
    getState: () => ({ routes }),
    addListener: () => () => {},
    setOptions: (...args: unknown[]) => mockSetOptions(...args),
  } as unknown as NonNullable<ContextType<typeof NavigationContext>>
  const route = { key: "rules-1", name: "rules" } as NonNullable<
    ContextType<typeof NavigationRouteContext>
  >
  return render(
    <ThemeProvider initialContext="dark">
      <NavigationContext.Provider value={navigation}>
        <NavigationRouteContext.Provider value={route}>
          <RulesRoute />
        </NavigationRouteContext.Provider>
      </NavigationContext.Provider>
    </ThemeProvider>,
  )
}

const mockRulesScreen = jest.fn((_props: unknown) => null)
const mockBack = jest.fn()
const mockPush = jest.fn()

let mockParams: { system?: string; rule?: string; mid_game?: string; board?: string } = {}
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
  entryKey?: string
  ruleId?: string
  back?: { label: string; onPress: () => void }
  showBackLabelOnAndroid?: boolean
  onOpenRule: (id: string, query?: string) => void
  onReturnToGame?: () => void
  onCards?: () => void
}

function latestProps() {
  const last = mockRulesScreen.mock.calls.at(-1)?.[0]
  if (!last) throw new Error("no RulesScreen render")
  return last as RulesScreenProps
}

beforeEach(() => {
  resetReturnToGameForTests()
  mockRulesShown = true
  mockRulesScreen.mockClear()
  mockSetOptions.mockClear()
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

it("links to the official page and closes board search only when launched from that search", () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  setBoardMenuOpen("board-1", true)
  mockRulesShown = false

  mockParams = { system: "mtg" }
  renderRoute()
  expect(openURL).toHaveBeenCalledWith(GAME_RULES.mtg.pageUrl)
  expect(isReturnToGamePendingForTests("board-1")).toBe(false)

  mockParams = { system: "mtg", board: "board-1" }
  renderRoute()
  expect(mockRulesScreen).not.toHaveBeenCalled()
  expect(isReturnToGamePendingForTests("board-1")).toBe(true)
})

it("tracks rule navigation, toggles stack swipe gesture, and offers Back to game once drilled in over a board", () => {
  mockParams = { system: "mtg" }
  renderRoute()

  expect(latestProps().ruleId).toBeUndefined()
  expect(latestProps().back?.label).toBe("Game")
  expect(latestProps().onReturnToGame).toBeUndefined()
  expect(latestProps().onCards).toBeUndefined()
  expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true })

  act(() => latestProps().onOpenRule("702.19"))
  expect(mockPush).not.toHaveBeenCalled()
  expect(latestProps().ruleId).toBe("702.19")
  expect(latestProps().back?.label).toBe("Rules")
  expect(latestProps().onReturnToGame).toBeDefined()
  expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })

  act(() => latestProps().onOpenRule("704.5"))
  expect(latestProps().ruleId).toBe("704.5")
  expect(latestProps().back?.label).toBe("702.19")

  act(() => latestProps().back?.onPress())
  expect(latestProps().ruleId).toBe("702.19")
  expect(mockBack).not.toHaveBeenCalled()

  act(() => latestProps().back?.onPress())
  expect(latestProps().ruleId).toBeUndefined()
  expect(latestProps().back?.label).toBe("Game")
  expect(latestProps().onReturnToGame).toBeUndefined()
  expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true })
  expect(mockBack).not.toHaveBeenCalled()
})

it("omits Back to game when no board route sits underneath, but keeps Android's back label for drilled rules", () => {
  mockParams = { system: "mtg" }
  renderRoute({ key: "settings-1", name: "settings/index" })

  expect(latestProps().showBackLabelOnAndroid).toBe(false)
  act(() => latestProps().onOpenRule("702.19"))
  expect(latestProps().back?.label).toBe("Rules")
  expect(latestProps().onReturnToGame).toBeUndefined()
  expect(latestProps().showBackLabelOnAndroid).toBe(true)
})

it("recognizes a fresh unsaved board mounted at index when opening rules from search", () => {
  setBoardMenuOpen("index-board-1", true)
  mockParams = { system: "mtg", rule: "702.19", board: "index-board-1" }
  renderRoute({ key: "index-board-1", name: "index" })

  expect(latestProps().back?.label).toBe("Search")
  expect(latestProps().onReturnToGame).toBeDefined()
  expect(latestProps().showBackLabelOnAndroid).toBe(true)
})

it("labels back as Search and shows Back to game only when pushed from that board's open search", () => {
  setBoardMenuOpen("board-1", true)
  mockParams = { system: "mtg", rule: "702.19", mid_game: "1", board: "board-1" }
  renderRoute()

  expect(latestProps().back?.label).toBe("Search")
  expect(latestProps().onReturnToGame).toBeDefined()

  act(() => latestProps().onOpenRule("704.5"))
  expect(latestProps().back?.label).toBe("702.19")

  act(() => latestProps().onReturnToGame?.())
  expect(mockBack).toHaveBeenCalledTimes(1)
})

it("does not label a warm deep link as Search even when board search happens to be open", () => {
  setBoardMenuOpen("board-1", true)
  mockParams = { system: "mtg", rule: "702.19" }
  renderRoute()

  expect(latestProps().back?.label).toBe("Game")
  expect(latestProps().onReturnToGame).toBeUndefined()
})

it("pops one rule per Android hardware back press and releases the handler on the root entry", () => {
  const listeners = new Set<() => boolean | null | undefined>()
  const addSpy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, cb) => {
    const listener = cb as () => boolean | null | undefined
    listeners.add(listener)
    return { remove: () => void listeners.delete(listener) }
  })
  mockParams = { system: "mtg" }
  const view = renderRoute()

  expect(listeners.size).toBe(0)
  act(() => latestProps().onOpenRule("702.19"))
  expect(listeners.size).toBe(1)

  act(() => {
    for (const cb of [...listeners]) expect(cb()).toBe(true)
  })
  expect(latestProps().ruleId).toBeUndefined()
  expect(listeners.size).toBe(0)

  view.unmount()
  addSpy.mockRestore()
})

it("counts a rule again after going back and reopening it", () => {
  const capture = jest.mocked(captureAnalytics)
  capture.mockClear()
  mockParams = { system: "mtg" }
  const view = renderRoute()
  act(() => latestProps().onOpenRule("702.19", "trample"))
  act(() => latestProps().back?.onPress())
  expect(latestProps().ruleId).toBeUndefined()
  act(() => latestProps().onOpenRule("702.19", "trample"))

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
  act(() => latestProps().onOpenRule("704.5", "death"))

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
