import { StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { State } from "react-native-gesture-handler"
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils"

import { Text } from "@/components/Text"
import { ThemeProvider } from "@/theme/context"

import { SwipeActionRow } from "./SwipeActionRow"

const onOpenChange = jest.fn()
const onAction = jest.fn()

const row = (isOpen: boolean, resetKey = "a") => (
  <ThemeProvider>
    <SwipeActionRow
      resetKey={resetKey}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      actionLabel="Remove"
      onAction={onAction}
      testID="row"
    >
      <Text text="Sol Ring" />
    </SwipeActionRow>
  </ThemeProvider>
)

function swipe(translationX: number) {
  act(() =>
    fireGestureHandler(getByGestureTestId("row-pan"), [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX },
      { state: State.END, translationX },
    ]),
  )
}

beforeEach(() => jest.clearAllMocks())

it("stays open when the list redraws the row before passing isOpen", () => {
  const view = render(row(false))
  const offset = () => {
    let node = view.getByText("Sol Ring").parent
    while (node) {
      const transform = StyleSheet.flatten(node.props.style)?.transform
      if (transform) return transform[0].translateX
      node = node.parent
    }
  }
  swipe(-80)
  view.rerender(row(false))
  expect(onOpenChange.mock.calls).toEqual([[true]])
  expect(offset()).toBe(-88)

  view.rerender(row(true))
  expect(offset()).toBe(-88)
  fireEvent.press(view.getByTestId("row-action"))
  expect(onAction).toHaveBeenCalledTimes(1)
})
