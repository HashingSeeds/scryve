import { StyleSheet, View } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"

import { useBoardCornerRadii } from "@/components/boardCorners"
import type { GameMenuActions } from "@/components/GameRadialMenu"
import type { PlayerGridProps } from "@/components/PlayerGrid"
import { ThemeProvider } from "@/theme/context"

import { GameBoardStage, type BoardSeamGeometry } from "./GameBoardStage"

const mockFrame = { width: 390, height: 844, rotation: 0 }

jest.mock("./useGameBoardOrientation", () => ({
  ...jest.requireActual("./useGameBoardOrientation"),
  useGameBoardOrientation: () => ({
    width: 390,
    height: 844,
    screenWidth: mockFrame.width,
    screenHeight: mockFrame.height,
    fontScale: 1,
    rotation: mockFrame.rotation,
    nativeFrame: mockFrame.rotation === 0 ? undefined : { value: mockFrame },
  }),
}))
jest.mock("@/utils/useTopEdgeBand", () => ({ useTopEdgeBand: () => 12 }))

function GridProbe() {
  const radii = useBoardCornerRadii()
  return <View testID={radii === null ? "grid-square" : "grid-rounded"} />
}

it("anchors the legacy menu and toast in the window and hides the seam when sideways", () => {
  const actions: GameMenuActions = [
    { kind: "layout", label: "Layout", onPress: jest.fn() },
    { kind: "dice", label: "Dice", onPress: jest.fn() },
    { kind: "players", label: "Players", onPress: jest.fn() },
    { kind: "rules", label: "Rules", onPress: jest.fn() },
    { kind: "end-game", label: "End game", onPress: jest.fn() },
  ]
  const renderGrid = jest.fn((_orientation: PlayerGridProps["boardOrientation"]) => <GridProbe />)
  const seam = jest.fn((_geometry: BoardSeamGeometry) => <View testID="seam" />)
  const onClose = jest.fn()
  const board = (open = false) => (
    <ThemeProvider initialContext="dark">
      <GameBoardStage
        playerCount={2}
        layoutVariant="auto"
        renderGrid={renderGrid}
        menu={{ open, actions, onToggle: jest.fn(), onClose }}
        seam={seam}
        toast={<View testID="toast" />}
      />
    </ThemeProvider>
  )
  render(board())

  expect(screen.getByTestId("grid-square")).toBeOnTheScreen()
  expect(screen.getByTestId("seam")).toBeOnTheScreen()
  expect(screen.getByTestId("game-menu-button")).toBeOnTheScreen()
  expect(screen.queryByTestId("game-menu-cluster")).toBeNull()
  const { anchor } = seam.mock.lastCall![0]
  expect(anchor.y).toBeCloseTo(0.5 + 6 / 844)
  const toastSlot = screen.getByTestId("board-toast-slot")
  expect(StyleSheet.flatten(toastSlot.props.style)).toMatchObject({ top: `${anchor.y * 100}%` })

  Object.assign(mockFrame, { width: 844, height: 390, rotation: 90 })
  screen.rerender(board())

  expect(renderGrid).toHaveBeenLastCalledWith(expect.objectContaining({ rotation: 90 }))
  expect(screen.queryByTestId("seam")).toBeNull()
  expect(StyleSheet.flatten(screen.getByTestId("game-menu-anchor").props.style)).toMatchObject({
    left: 422,
    top: 195,
  })
  expect(StyleSheet.flatten(toastSlot.props.style)).toMatchObject({ top: "50%" })

  screen.rerender(board(true))
  expect(toastSlot.props.accessibilityElementsHidden).toBe(true)
  fireEvent.press(screen.getByTestId("game-menu-backdrop"))
  expect(onClose).toHaveBeenCalledTimes(1)
})
