import { Dimensions, Platform, ScrollView, StyleSheet, View } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"
import { SystemBars } from "react-native-edge-to-edge"

import { ThemeProvider } from "@/theme/context"

import { BottomActionBar } from "./BottomActionBar"
import { Header } from "./Header"
import { Screen } from "./Screen"
import { Text } from "./Text"

const mockInsets = { top: 0, right: 0, bottom: 34, left: 0 }
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => mockInsets,
}))

describe("Screen", () => {
  it("recalculates auto scrolling after its threshold changes", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <Screen preset="auto" scrollEnabledToggleThreshold={{ percent: 0.92 }} />
      </ThemeProvider>,
    )

    const scrollView = view.UNSAFE_getByType(ScrollView)
    fireEvent(scrollView, "layout", { nativeEvent: { layout: { height: 100 } } })
    fireEvent(scrollView, "contentSizeChange", 100, 95)
    expect(scrollView.props.scrollEnabled).toBe(true)

    view.rerender(
      <ThemeProvider initialContext="light">
        <Screen preset="auto" scrollEnabledToggleThreshold={{ percent: 1 }} />
      </ThemeProvider>,
    )

    expect(view.UNSAFE_getByType(ScrollView).props.scrollEnabled).toBe(false)
  })

  it("keeps navigation fixed and reveals its title after the body heading scrolls away", () => {
    const onBack = jest.fn()
    const onScroll = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <Screen
          preset="auto"
          header={{ title: "Settings", leftText: "Back", onLeftPress: onBack }}
          ScrollViewProps={{ testID: "screen-scroll", onScroll }}
        >
          <Text text="Settings" />
        </Screen>
      </ThemeProvider>,
    )

    expect(view.getAllByText("Settings")).toHaveLength(1)

    fireEvent.scroll(view.getByTestId("screen-scroll"), {
      nativeEvent: { contentOffset: { y: 400 } },
    })

    expect(view.getAllByText("Settings")).toHaveLength(2)
    expect(onScroll).toHaveBeenCalledTimes(1)
    fireEvent.press(view.getByText("Back"))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("shows a fixed screen's header title immediately", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <Screen preset="fixed" header={{ title: "Game" }} />
      </ThemeProvider>,
    )

    expect(view.getByText("Game")).toBeTruthy()
  })

  it("lets a bottom action bar take the home indicator inset instead of stacking on it", () => {
    const screen = (bar: boolean) => (
      <ThemeProvider initialContext="dark">
        <Screen preset="fixed" safeAreaEdges={["bottom"]}>
          {bar ? (
            <BottomActionBar>
              <Text text="Start" />
            </BottomActionBar>
          ) : null}
        </Screen>
      </ThemeProvider>
    )
    const view = render(screen(false))
    const screenPadding = () => StyleSheet.flatten(view.UNSAFE_getAllByType(View)[0].props.style)
    expect(screenPadding()).toMatchObject({ paddingBottom: 34 })

    view.rerender(screen(true))

    expect(screenPadding().paddingBottom).toBeUndefined()
    const bar = view.UNSAFE_getByType(BottomActionBar).findByType(View)
    expect(StyleSheet.flatten(bar.props.style)).toMatchObject({ paddingBottom: 34 })
  })

  it("stops content at a side rail without stacking the screen's own padding on it", () => {
    mockInsets.right = 84
    const screen = (fullWidth?: boolean) => (
      <ThemeProvider initialContext="dark">
        <Screen preset="fixed" contentInset="standard" fullWidth={fullWidth}>
          <Text text="Deck details" />
        </Screen>
      </ThemeProvider>
    )
    const view = render(screen())
    const gutter = () =>
      StyleSheet.flatten(view.UNSAFE_getByProps({ behavior: "padding" }).props.style)
    try {
      expect(gutter()).toMatchObject({ paddingStart: 0, paddingEnd: 68 })

      view.rerender(screen(true))

      expect(gutter().paddingEnd).toBeUndefined()
    } finally {
      mockInsets.right = 0
    }
  })

  it("leaves a landscape notch's side insets alone", () => {
    Object.assign(mockInsets, { left: 59, right: 59 })
    const portrait = Dimensions.get("window")
    const landscape = { width: 852, height: 393, scale: 3, fontScale: 1 }
    Dimensions.set({ window: landscape, screen: landscape })
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <Screen preset="fixed" contentInset="standard">
            <Text text="Rules" />
          </Screen>
        </ThemeProvider>,
      )
      const style = StyleSheet.flatten(view.UNSAFE_getByProps({ behavior: "padding" }).props.style)
      expect(style.paddingEnd).toBeUndefined()
    } finally {
      Object.assign(mockInsets, { left: 0, right: 0 })
      Dimensions.set({ window: portrait, screen: portrait })
    }
  })
  it("lets a header inside stepped-in content add only what the rail still needs", () => {
    mockInsets.right = 84
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <Screen preset="fixed" safeAreaEdges={[]}>
            <Header title="Decks" rightText="Add deck" onRightPress={() => {}} />
          </Screen>
        </ThemeProvider>,
      )
      const actions = view
        .UNSAFE_getByType(Header)
        .findAll((node) => StyleSheet.flatten(node.props.style)?.paddingEnd !== undefined)[0]
      expect(StyleSheet.flatten(actions.props.style)).toMatchObject({ paddingEnd: 16 })
    } finally {
      mockInsets.right = 0
    }
  })

  it("resets hidden system bars to false by default on Android so board bars do not leak", () => {
    const originalOS = Platform.OS
    Platform.OS = "android"
    try {
      const normal = render(
        <ThemeProvider initialContext="dark">
          <Screen preset="fixed" />
        </ThemeProvider>,
      )
      expect(normal.UNSAFE_getByType(SystemBars).props.hidden).toBe(false)

      const board = render(
        <ThemeProvider initialContext="dark">
          <Screen preset="fixed" SystemBarsProps={{ hidden: true }} />
        </ThemeProvider>,
      )
      expect(board.UNSAFE_getByType(SystemBars).props.hidden).toBe(true)
    } finally {
      Platform.OS = originalOS
    }
  })
})
