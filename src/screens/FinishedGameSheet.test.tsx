import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

import { FinishedGameSheet } from "./FinishedGameSheet"
import { localSummaryModel } from "./gameSummary"

jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 852, height: 393, scale: 3, fontScale: 1 }),
}))
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 21, left: 0 }),
}))

it("keeps a row of seats in view when landscape leaves no room under half the screen", () => {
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

  const scroll = StyleSheet.flatten(view.getByTestId("finished-game-scroll").props.style)
  expect(scroll.maxHeight).toBeGreaterThanOrEqual(40)
})
