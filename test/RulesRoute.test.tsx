import { type ComponentProps } from "react"
import { router, useLocalSearchParams } from "expo-router"
import { act, render } from "@testing-library/react-native"
import { NavigationContext, NavigationRouteContext } from "expo-router/react-navigation"

import type { RulesScreen } from "@/screens/RulesScreen"
import { captureAnalytics } from "@/utils/analytics"

import RulesRoute from "../src/app/rules"

let mockScreen: ComponentProps<typeof RulesScreen>
jest.mock("@/screens/RulesScreen", () => ({
  RulesScreen: (props: typeof mockScreen) => {
    mockScreen = props
    return null
  },
}))
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), dismiss: jest.fn(), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: jest.fn(),
}))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual("@/utils/analytics"),
  captureAnalytics: jest.fn(),
}))

jest.mock("@/features/decks/useCapabilityReleased", () => ({
  useCapabilityReleased: () => () => true,
}))

const board = { key: "board", name: "game/current" }
const search = { key: "search", name: "rules", params: { system: "mtg" } }
const first = {
  key: "first",
  name: "rules",
  params: { system: "mtg", rule: "704.5h", visit: "search" },
}
const second = {
  key: "second",
  name: "rules",
  params: { system: "mtg", rule: "702.2", visit: "search" },
}

function show(routes: { key: string; name: string; params?: Record<string, string> }[]) {
  const route = routes[routes.length - 1]
  jest.mocked(useLocalSearchParams).mockReturnValue(route.params ?? {})
  const navigation = {
    getState: () => ({ routes }),
    addListener: () => () => {},
    isFocused: () => true,
  }
  return render(
    <NavigationContext.Provider value={navigation as never}>
      <NavigationRouteContext.Provider value={route as never}>
        <RulesRoute />
      </NavigationRouteContext.Provider>
    </NavigationContext.Provider>,
  )
}

beforeEach(() => jest.clearAllMocks())

it("opens each rule as its own page and reports one visit", async () => {
  const results = await show([board, search])
  act(() => mockScreen.onOpenRule("704.5h", "deathtouch trample"))
  expect(router.push).toHaveBeenCalledWith({ pathname: "/rules", params: first.params })

  const page = await show([board, search, first])
  act(() => mockScreen.onOpenRule("702.2"))
  await page.unmount()
  expect(captureAnalytics).not.toHaveBeenCalled()
  await results.unmount()
  expect(captureAnalytics).toHaveBeenCalledTimes(1)
  expect(captureAnalytics).toHaveBeenCalledWith(
    "rules_closed",
    expect.objectContaining({ open_count: 2, rule_path: "704.5h,702.2" }),
  )
})

it("keeps two visits open at once apart", async () => {
  const results = await show([board, search])
  act(() => mockScreen.onOpenRule("704.5h"))
  const other = await show([
    board,
    search,
    { key: "other", name: "rules", params: { rule: "100.1" } },
  ])
  await other.unmount()
  await results.unmount()
  expect(jest.mocked(captureAnalytics).mock.calls.map(([, event]) => event)).toEqual([
    expect.objectContaining({ rule_path: "100.1" }),
    expect.objectContaining({ rule_path: "704.5h" }),
  ])
})

it("names the rule behind it and returns past every open rule to the game", async () => {
  await show([board, search, first, second])
  expect(mockScreen.back?.label).toBe("704.5h")
  act(() => mockScreen.onReturnToGame?.())
  expect(router.dismiss).toHaveBeenCalledWith(3)
})
