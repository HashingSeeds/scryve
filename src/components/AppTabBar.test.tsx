import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { AppTabBar } from "./AppTabBar"

jest.mock("@/features/lan/lanAvailability", () => ({ nearbyBetaAvailable: () => false }))
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}))

it("trims the bottom safe-area gap under the tabs without dropping it", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <AppTabBar
        tab="decks"
        onSelect={jest.fn()}
        utility={{
          onHistory: jest.fn(),
          onSettings: jest.fn(),
          onSupport: jest.fn(),
          onAccount: jest.fn(),
        }}
      />
    </ThemeProvider>,
  )

  expect(StyleSheet.flatten(view.getByTestId("app-tab-bar").props.style).paddingBottom).toBe(
    34 - spacing.md,
  )
})

it("marks the open tab and runs a More item once its sheet closes", () => {
  const onSelect = jest.fn()
  const onHistory = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <AppTabBar
        tab="cards"
        onSelect={onSelect}
        utility={{
          onHistory,
          onSettings: jest.fn(),
          onSupport: jest.fn(),
          onAccount: jest.fn(),
        }}
      />
    </ThemeProvider>,
  )

  expect(view.getByTestId("app-tab-cards").props.accessibilityState).toEqual({ selected: true })
  fireEvent.press(view.getByTestId("app-tab-decks"))
  expect(onSelect).toHaveBeenCalledWith("decks")

  fireEvent.press(view.getByTestId("app-tab-more"))
  fireEvent.press(view.getByTestId("utility-history-button"))
  expect(onHistory).toHaveBeenCalledTimes(1)
  expect(view.queryByTestId("utility-history-button")).toBeNull()
})
