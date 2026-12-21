import { StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { State, type LegacyPanGesture } from "react-native-gesture-handler"
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils"

import { Text } from "@/components/Text"
import { ThemeProvider } from "@/theme/context"

import { SwipeActionRow } from "./SwipeActionRow"

function renderRow(props: Partial<React.ComponentProps<typeof SwipeActionRow>> = {}) {
  const onAction = props.onAction ?? jest.fn()
  const onOpenChange = props.onOpenChange ?? jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <SwipeActionRow
        resetKey={props.resetKey ?? 1}
        enabled={props.enabled ?? true}
        isOpen={props.isOpen}
        onOpenChange={onOpenChange}
        actionLabel={props.actionLabel ?? "Remove"}
        actionIcon={props.actionIcon}
        actionAccessibilityLabel={props.actionAccessibilityLabel ?? "Remove Sol Ring"}
        onAction={onAction}
        testID="swipe-row"
      >
        <Text text="Sol Ring" />
      </SwipeActionRow>
    </ThemeProvider>,
  )
  return { view, onAction, onOpenChange }
}

describe("SwipeActionRow", () => {
  it("reveals the Remove action on swipe left without auto-deleting, and triggers on tap", () => {
    const { view, onAction, onOpenChange } = renderRow()

    act(() => {
      fireGestureHandler<LegacyPanGesture>(getByGestureTestId("swipe-row-pan"), [
        { state: State.BEGAN, translationX: 0 },
        { state: State.ACTIVE, translationX: -60 },
        { state: State.END, translationX: -60, velocityX: -100 },
      ])
    })

    expect(onAction).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(true)
    expect(view.getByTestId("swipe-row-action").props.accessible).toBe(true)

    fireEvent.press(view.getByTestId("swipe-row-action"))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId("swipe-row-action")).toBeNull()
  })

  it("resets revealed state when resetKey changes for recycled list rows", () => {
    const { view, onOpenChange } = renderRow({ resetKey: 10 })

    act(() => {
      fireGestureHandler<LegacyPanGesture>(getByGestureTestId("swipe-row-pan"), [
        { state: State.BEGAN, translationX: 0 },
        { state: State.ACTIVE, translationX: -70 },
        { state: State.END, translationX: -70, velocityX: 0 },
      ])
    })
    expect(view.getByTestId("swipe-row-action").props.accessible).toBe(true)

    view.rerender(
      <ThemeProvider initialContext="dark">
        <SwipeActionRow
          resetKey={11}
          enabled
          onOpenChange={onOpenChange}
          actionLabel="Remove"
          onAction={jest.fn()}
          testID="swipe-row"
        >
          <Text text="Arcane Signet" />
        </SwipeActionRow>
      </ThemeProvider>,
    )

    expect(view.queryByTestId("swipe-row-action")).toBeNull()
  })

  it("omits the action button when disabled", () => {
    const { view } = renderRow({ enabled: false })
    expect(view.queryByTestId("swipe-row-action")).toBeNull()
  })

  it("pins the revealed action slot to the trailing edge without a conflicting left: 0", () => {
    const { view } = renderRow()
    const slot = view.getByTestId("swipe-row").children[0]
    expect(typeof slot).toBe("object")
    if (typeof slot === "object" && slot !== null) {
      const style = StyleSheet.flatten(slot.props.style)
      expect(style.end).toBe(0)
      expect(style.left).toBeUndefined()
    }
  })

  it("renders a circular icon button with accessible label when actionIcon is set", () => {
    const { view, onAction } = renderRow({ actionIcon: "minus" })

    act(() => {
      fireGestureHandler<LegacyPanGesture>(getByGestureTestId("swipe-row-pan"), [
        { state: State.BEGAN, translationX: 0 },
        { state: State.ACTIVE, translationX: -60 },
        { state: State.END, translationX: -60, velocityX: -100 },
      ])
    })

    const button = view.getByTestId("swipe-row-action")
    expect(button.props.accessibilityLabel).toBe("Remove Sol Ring")
    expect(view.queryByText("Remove")).toBeNull()
    const style = StyleSheet.flatten(button.props.style)
    expect(style.width).toBe(40)
    expect(style.height).toBe(40)

    fireEvent.press(button)
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})
