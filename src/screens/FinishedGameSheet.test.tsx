import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

import { FinishedGameSheet } from "./FinishedGameSheet"
import { localSummaryModel } from "./gameSummary"

let mockFontScale = 1
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 852, height: 393, scale: 3, fontScale: mockFontScale }),
}))
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 21, left: 0 }),
}))

beforeEach(() => {
  mockFontScale = 1
})

it("keeps the measured first row of seat cards in view when landscape leaves no room under half the screen", () => {
  const created = createLocalGame({
    players: [
      { name: "Ada", color: "#41476E" },
      { name: "Grace", color: "#39755C" },
    ],
    startingLife: 20,
  })
  const game = {
    ...created,
    status: "finished" as const,
    result: { kind: "win" as const, winnerPlayerIds: [created.players[0].id] },
  }
  const view = render(
    <ThemeProvider initialContext="dark">
      <FinishedGameSheet
        visible
        game={game}
        model={localSummaryModel(game)}
        expanded={false}
        dismissible
        primary={{ tx: "play:summary.sheet.rematch", testID: "rematch-button", onPress: jest.fn() }}
        onExpandedChange={jest.fn()}
        onClose={jest.fn()}
        onDismissed={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layout = (testID: string, height: number) =>
    fireEvent(view.getByTestId(testID), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 800, height } },
    })
  layout("finished-game-expand", 56)
  layout("finished-game-actions", 48)
  layout("finished-game-seat-row", 112)

  const scroll = StyleSheet.flatten(view.getByTestId("finished-game-scroll").props.style)
  expect(scroll.maxHeight).toBe(112)
})

function renderCards(count: number, theme: "dark" | "light" = "dark") {
  const palette = ["#C9552D", "#41476E", "#39755C", "#B45309", "#6D4C7D"]
  const created = createLocalGame({
    players: Array.from({ length: count }, (_, i) => ({
      name: `Player ${i + 1}`,
      color: palette[i % palette.length],
    })),
    startingLife: 40,
  })
  const game = {
    ...created,
    status: "finished" as const,
    result: { kind: "win" as const, winnerPlayerIds: [created.players[0].id] },
  }
  const view = render(
    <ThemeProvider initialContext={theme}>
      <FinishedGameSheet
        visible
        game={game}
        model={localSummaryModel(game)}
        expanded={false}
        dismissible
        primary={{ tx: "play:summary.sheet.rematch", testID: "rematch-button", onPress: jest.fn() }}
        onExpandedChange={jest.fn()}
        onClose={jest.fn()}
        onDismissed={jest.fn()}
      />
    </ThemeProvider>,
  )
  return { view, game }
}

it.each([
  [2, 1],
  [4, 1],
  [5, 2],
  [8, 2],
  [9, 2],
  [10, 2],
])("lays out %i players in %i rows of colored cards", (count, expectedRows) => {
  const { view } = renderCards(count)
  expect(view.getAllByTestId("finished-game-seat-row")).toHaveLength(expectedRows)
})

it("tints the winner card stronger and adjusts seat text for dark and light contrast", () => {
  const { view, game } = renderCards(2, "dark")
  const winnerCard = StyleSheet.flatten(
    view.getByTestId(`finished-game-seat-${game.players[0].id}`).props.style,
  )
  const otherCard = StyleSheet.flatten(
    view.getByTestId(`finished-game-seat-${game.players[1].id}`).props.style,
  )
  expect(winnerCard.backgroundColor).toBe("#C9552D57")
  expect(otherCard.backgroundColor).toBe("#41476E24")
  expect(StyleSheet.flatten(view.getByText("Player 2").props.style).color).toBe("#979aaf")

  const light = renderCards(2, "light")
  expect(StyleSheet.flatten(light.view.getByText("Player 1").props.style).color).toBe("#913d20")
})

it("wraps to 2 columns at large accessibility text sizes", () => {
  mockFontScale = 1.5
  const { view } = renderCards(4)
  expect(view.getAllByTestId("finished-game-seat-row")).toHaveLength(2)
})
