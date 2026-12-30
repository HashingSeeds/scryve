import { Dimensions, StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

import { PlayerGrid } from "./PlayerGrid"

// why: seats only differ with real insets, which put two of the four bags in a deeper screen corner.
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 40, right: 0, bottom: 28, left: 0 }),
}))

const BOARD = { width: 427, height: 952 }

function board(playerCount: number, startingLife = 40) {
  const { players } = createLocalGame({
    players: Array.from({ length: playerCount }, (_, seat) => ({
      name: `Player ${seat + 1}`,
      color: "#41476E",
    })),
    startingLife,
    system: "mtg",
    format: "commander",
    now: 1,
  })
  return (
    <ThemeProvider>
      <PlayerGrid
        players={players}
        system="mtg"
        commanderDamage={{ incomingFor: () => ({}), lethal: 21, commit: jest.fn() }}
        onChange={jest.fn()}
      />
    </ThemeProvider>
  )
}

it.each([2, 3])("keeps a readable total when a ten player board shrinks to %i", (playerCount) => {
  act(() => Dimensions.set({ window: { ...BOARD, scale: 3, fontScale: 1 } }))
  const view = render(board(10))
  const layout = (testID: string, size: { width: number; height: number }) =>
    fireEvent(view.getByTestId(testID), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, ...size } },
    })
  layout("player-grid", BOARD)
  const seats = Array.from({ length: playerCount }, (_, index) => index + 1)
  for (const seat of seats) {
    layout(`life-card-seat-${seat}`, { width: 211, height: 187 })
    layout(`commander-strip-seat-${seat}`, { width: 50, height: 122 })
    layout(`commander-grid-seat-${seat}`, { width: 50, height: 122 })
  }

  view.rerender(board(playerCount))

  for (const seat of seats) {
    const { fontSize } = StyleSheet.flatten(view.getByTestId(`life-total-seat-${seat}`).props.style)
    expect(fontSize).toBeGreaterThanOrEqual(12)
  }
})

describe("four player Commander totals", () => {
  it.each([
    { width: 320, height: 693, fontScale: 1, life: 40, atLeast: 45 },
    { width: 320, height: 693, fontScale: 1, life: 140, atLeast: 45 },
    { width: 320, height: 693, fontScale: 1.3, life: 40, atLeast: 30 },
    { width: 330, height: 693, fontScale: 1, life: 40, atLeast: 50 },
    { width: 330, height: 693, fontScale: 1.3, life: 140, atLeast: 35 },
    { width: 340, height: 736, fontScale: 1, life: 40, atLeast: 55 },
    { width: 390, height: 844, fontScale: 1, life: 40, atLeast: 90 },
  ])(
    "draws $life the same readable size on every seat at $width pt and $fontScale text",
    ({ width, height, fontScale, life, atLeast }) => {
      act(() => Dimensions.set({ window: { width, height, scale: 3, fontScale } }))
      const view = render(board(4, life))
      const layout = (testID: string, size: { width: number; height: number }) =>
        fireEvent(view.getByTestId(testID), "layout", {
          nativeEvent: { layout: { x: 0, y: 0, ...size } },
        })
      layout("player-grid", { width, height })
      const fontSizes = [1, 2, 3, 4].map((seat) => {
        layout(`life-card-seat-${seat}`, { width: (width - 4) / 2, height: (height - 4) / 2 })
        layout(`commander-strip-seat-${seat}`, { width: 54, height: 54 })
        const { fontSize } = StyleSheet.flatten(
          view.getByTestId(`life-total-seat-${seat}`).props.style,
        )
        return fontSize
      })

      expect(new Set(fontSizes).size).toBe(1)
      expect(fontSizes[0]).toBeGreaterThanOrEqual(atLeast)
    },
  )
})
