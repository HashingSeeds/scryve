import { useContext } from "react"
import { Dimensions, Pressable, StyleSheet, View } from "react-native"
import { act, fireEvent, render, screen, within } from "@testing-library/react-native"

import { useBoardCornerRadii } from "@/components/boardCorners"
import { CounterNameOpenContext } from "@/components/CounterNamePanel"
import type { GameMenuActions, RadialMenuAction } from "@/components/GameRadialMenu"
import type { PlayerGridProps } from "@/components/PlayerGrid"
import { ThemeProvider } from "@/theme/context"

import { GameBoardStage } from "./GameBoardStage"
import type {
  ScreenPinnedMetrics,
  ScreenPinnedViewProps,
} from "../../../modules/screen-pinned-view"

const mockNativeReport = jest.fn<void, [ScreenPinnedMetrics]>()

jest.mock("../../../modules/screen-pinned-view", () => {
  const { View: MockView } = jest.requireActual<typeof import("react-native")>("react-native")
  return {
    SCREEN_PINNING_AVAILABLE: true,
    ScreenPinnedView: ({ onOrientationChange, ...props }: ScreenPinnedViewProps) => {
      mockNativeReport.mockImplementation((metrics) => onOrientationChange?.(metrics))
      return <MockView testID="screen-pinned-view" {...props} />
    },
  }
})

jest.mock("../../../modules/display-corners", () => ({
  displayCorners: () => ({ frame: "window", radii: [10, 20, 30, 40] }),
}))

function GridProbe() {
  const setNaming = useContext(CounterNameOpenContext)
  const [
    borderTopLeftRadius,
    borderTopRightRadius,
    borderBottomRightRadius,
    borderBottomLeftRadius,
  ] = useBoardCornerRadii() ?? []
  return (
    <Pressable
      testID="grid"
      onPress={() => setNaming?.(true)}
      style={{
        borderTopLeftRadius: borderTopLeftRadius ?? undefined,
        borderTopRightRadius: borderTopRightRadius ?? undefined,
        borderBottomRightRadius: borderBottomRightRadius ?? undefined,
        borderBottomLeftRadius: borderBottomLeftRadius ?? undefined,
      }}
    />
  )
}

function menuActions(
  dice: RadialMenuAction = { kind: "dice", label: "Dice", onPress: jest.fn() },
): GameMenuActions {
  return [
    { kind: "layout", label: "Layout", onPress: jest.fn() },
    dice,
    { kind: "players", label: "Players", onPress: jest.fn() },
    { kind: "rules", label: "Rules", onPress: jest.fn() },
    { kind: "end-game", label: "End", onPress: jest.fn() },
  ]
}

describe("GameBoardStage on a pinned screen", () => {
  it("lays the board out at the reported hardware size and turns the menu to face the holder", () => {
    const renderGrid = jest.fn((_orientation: PlayerGridProps["boardOrientation"]) => (
      <View testID="grid" />
    ))
    const board = () => (
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={4}
          layoutVariant="auto"
          renderGrid={renderGrid}
          menu={{ open: false, actions: menuActions(), onToggle: jest.fn(), onClose: jest.fn() }}
        />
      </ThemeProvider>
    )
    render(board())

    const insets = { top: 47, right: 0, bottom: 34, left: 0 }
    act(() => mockNativeReport({ pinned: true, holderAngle: 90, width: 390, height: 844, insets }))
    // why: Reanimated's mock reads a shared value only while rendering, so the turn the menu sets after its render shows on the next one.
    screen.rerender(board())

    expect(renderGrid).toHaveBeenLastCalledWith(
      expect.objectContaining({
        width: 390,
        height: 844,
        rotation: 0,
        insets,
        touchRotation: -90,
      }),
    )
    expect(StyleSheet.flatten(screen.getByTestId("game-menu-cluster").props.style)).toEqual(
      expect.objectContaining({ transform: [{ rotate: "90deg" }] }),
    )
  })

  it("keeps the seam on the pinned board and places the toast in the holder's window", () => {
    const actions = menuActions()
    const onClose = jest.fn()
    const renderGrid = jest.fn((_orientation: PlayerGridProps["boardOrientation"]) => <GridProbe />)
    const board = (open: boolean) => (
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={3}
          layoutVariant="auto"
          renderGrid={renderGrid}
          menu={{ open, actions, onToggle: jest.fn(), onClose }}
          seam={() => <View testID="seam" />}
          toast={<View testID="toast" />}
        />
      </ThemeProvider>
    )
    render(board(false))

    const insets = { top: 47, right: 0, bottom: 34, left: 0 }
    act(() => mockNativeReport({ pinned: true, holderAngle: 90, width: 390, height: 844, insets }))

    const pinned = within(screen.getByTestId("screen-pinned-view"))
    expect(pinned.getByTestId("seam")).toBeOnTheScreen()
    expect(StyleSheet.flatten(pinned.getByTestId("grid").props.style)).toMatchObject({
      borderTopLeftRadius: 40,
      borderTopRightRadius: 10,
      borderBottomRightRadius: 20,
      borderBottomLeftRadius: 30,
    })
    const toastSlot = screen.getByTestId("board-toast-slot")
    expect(pinned.queryByTestId("board-toast-slot")).toBeNull()
    expect(StyleSheet.flatten(toastSlot.props.style)).toMatchObject({ top: "50%" })

    fireEvent.press(pinned.getByTestId("grid"))
    expect(pinned.queryByTestId("seam")).toBeNull()
    expect(pinned.queryByTestId("game-menu-cluster")).toBeNull()
    expect(screen.getByTestId("board-toast-slot", { includeHiddenElements: true })).toBe(toastSlot)
    expect(toastSlot.props.accessibilityElementsHidden).toBe(true)

    screen.rerender(board(true))
    expect(pinned.getByTestId("game-menu-cluster")).toBeOnTheScreen()
    expect(pinned.queryByTestId("seam")).toBeNull()
    fireEvent.press(pinned.getByTestId("game-menu-backdrop"))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("uses the window size and omits board orientation when the native host unpins", () => {
    const renderGrid = jest.fn(() => <View />)
    const onBoardSizeChange = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={2}
          layoutVariant="auto"
          renderGrid={renderGrid}
          menu={{ open: false, actions: menuActions(), onToggle: jest.fn(), onClose: jest.fn() }}
          onBoardSizeChange={onBoardSizeChange}
        />
      </ThemeProvider>,
    )

    act(() =>
      mockNativeReport({
        pinned: false,
        holderAngle: 90,
        width: 300,
        height: 500,
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
    )

    const { width, height } = Dimensions.get("window")
    expect(renderGrid).toHaveBeenLastCalledWith(undefined)
    expect(onBoardSizeChange).toHaveBeenLastCalledWith({ width, height })
    expect(screen.getByTestId("game-menu-cluster")).toBeOnTheScreen()
  })

  it("turns the connected sync status with the menu so the holder can read it", () => {
    const onPress = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={2}
          layoutVariant="auto"
          renderGrid={() => <View testID="grid" />}
          menu={{
            open: true,
            actions: menuActions(),
            statusLine: { text: "Offline for 2m", tone: "offline", onPress },
            onToggle: jest.fn(),
            onClose: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )

    const cluster = screen.getByTestId("game-menu-cluster")
    const statusLine = within(cluster).getByTestId("game-menu-status-line")
    expect(statusLine.props.accessibilityLabel).toBe("Offline for 2m")
    fireEvent.press(statusLine)
    expect(onPress).toHaveBeenCalled()
  })

  it("reports homeEdge and lifts the round clock tab sitting on the active home-bar edge", () => {
    const renderGrid = jest.fn((_orientation: PlayerGridProps["boardOrientation"]) => (
      <View testID="grid" />
    ))
    render(
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={2}
          layoutVariant="auto"
          renderGrid={renderGrid}
          roundClock={{
            clock: { setup: { mode: "countdown", minutes: 50 }, startedAt: Date.now() },
            system: "mtg",
            onPress: jest.fn(),
          }}
          menu={{ open: false, actions: menuActions(), onToggle: jest.fn(), onClose: jest.fn() }}
        />
      </ThemeProvider>,
    )

    const insets = { top: 0, right: 84, bottom: 0, left: 0 }
    act(() =>
      mockNativeReport({
        pinned: true,
        holderAngle: -90,
        width: 466,
        height: 678,
        insets,
        homeInset: 21,
      }),
    )

    expect(renderGrid).toHaveBeenLastCalledWith(
      expect.objectContaining({
        insets,
        homeEdge: "right",
        homeInset: 21,
      }),
    )
    const positionedStyle = (node: ReturnType<typeof screen.getByTestId>) => {
      let current = node.parent
      while (current) {
        const style = StyleSheet.flatten(current.props.style)
        if (style?.position === "absolute") return style
        current = current.parent
      }
      return undefined
    }
    const leftTab = positionedStyle(screen.getByTestId("round-clock-tab"))
    const rightTab = positionedStyle(
      screen.getByTestId("round-clock-tab-mirror", { includeHiddenElements: true }),
    )
    expect(leftTab).toMatchObject({ left: 0, width: 40, borderLeftWidth: 0 })
    // why: closed Duo has an 84pt corner camera hole on right, while the active home bar is 21pt — the floating capsule uses homeInset (21) and adds one border width (44) to preserve the 36pt inner readout width.
    expect(rightTab).toMatchObject({ right: 21, width: 44, borderRadius: 22 })
    expect(rightTab?.borderRightWidth).toBeUndefined()
  })

  it("guards the active home-bar edge so a first swipe up cannot reach the seats", () => {
    render(
      <ThemeProvider initialContext="dark">
        <GameBoardStage
          playerCount={2}
          layoutVariant="auto"
          renderGrid={() => <View testID="grid" />}
          menu={{ open: false, actions: menuActions(), onToggle: jest.fn(), onClose: jest.fn() }}
        />
      </ThemeProvider>,
    )
    act(() =>
      mockNativeReport({
        pinned: true,
        holderAngle: -90,
        width: 466,
        height: 678,
        insets: { top: 0, right: 84, bottom: 0, left: 0 },
        homeInset: 21,
      }),
    )

    // why: toEqual, so an over-constrained style pair (left with right, top with bottom) cannot hide here.
    expect(screen.getByTestId("home-bar-guard").props.style).toEqual({
      position: "absolute",
      right: 0,
      top: 0,
      bottom: 0,
      width: 21,
    })
    // why: claiming the responder is what keeps the swipe from landing in a seat's press zone.
    expect(screen.getByTestId("home-bar-guard").props.onStartShouldSetResponder?.()).toBe(true)
  })
})
