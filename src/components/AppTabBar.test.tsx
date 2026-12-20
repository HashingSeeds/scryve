import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { AppTabBar } from "./AppTabBar"

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}))

it("trims the bottom safe-area gap under the tabs without dropping it", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <AppTabBar tab="cards" onSelect={jest.fn()} />
    </ThemeProvider>,
  )

  expect(StyleSheet.flatten(view.getByTestId("app-tab-bar").props.style).paddingBottom).toBe(
    34 - spacing.md,
  )
})

it("renders My cards, Search, History, and optional Events without a More tab", () => {
  const onSelect = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <AppTabBar tab="search" showEvents onSelect={onSelect} />
    </ThemeProvider>,
  )

  expect(view.getByTestId("app-tab-search").props.accessibilityState).toEqual({ selected: true })
  expect(view.queryByTestId("app-tab-more")).toBeNull()

  fireEvent.press(view.getByTestId("app-tab-cards"))
  expect(onSelect).toHaveBeenCalledWith("cards")

  fireEvent.press(view.getByTestId("app-tab-history"))
  expect(onSelect).toHaveBeenCalledWith("history")

  fireEvent.press(view.getByTestId("app-tab-events"))
  expect(onSelect).toHaveBeenCalledWith("events")
})

it("hides the Events tab when events are unavailable", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <AppTabBar tab="cards" showEvents={false} onSelect={jest.fn()} />
    </ThemeProvider>,
  )

  expect(view.getByTestId("app-tab-cards")).toBeTruthy()
  expect(view.getByTestId("app-tab-search")).toBeTruthy()
  expect(view.getByTestId("app-tab-history")).toBeTruthy()
  expect(view.queryByTestId("app-tab-events")).toBeNull()
})
