import { Dimensions, StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

import { PlayerGrid } from "./PlayerGrid"

const BOARD = { width: 427, height: 952 }

function board(playerCount: number) {
  const { players } = createLocalGame({
    players: Array.from({ length: playerCount }, (_, seat) => ({
      name: `Player ${seat + 1}`,
      color: "#41476E",
    })),
    startingLife: 40,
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
