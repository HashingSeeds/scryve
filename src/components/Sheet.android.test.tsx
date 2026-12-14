import { useState } from "react"
import { StyleSheet } from "react-native"
import { act, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { Sheet } from "./Sheet.android"
import { Text } from "./Text"

const mockPresented = jest.fn()
const mockModalProps = jest.fn()
const mockExpand = jest.fn(() => Promise.resolve())

jest.mock("@expo/ui/jetpack-compose", () => {
  const { forwardRef, useEffect, useImperativeHandle } =
    jest.requireActual<typeof import("react")>("react")
  const { View } = jest.requireActual<typeof import("react-native")>("react-native")
  const Pass = ({ children }: { children?: React.ReactNode }) => <View>{children}</View>
  return {
    Host: Pass,
    Column: Pass,
    RNHostView: Pass,
    // why: the native sheet presents on mount and stays hidden after hide(), so only a remount shows it again.
    ModalBottomSheet: forwardRef(function ModalBottomSheet(
      { children, ...props }: { children?: React.ReactNode; skipPartiallyExpanded?: boolean },
      ref,
    ) {
      mockModalProps(props)
      useImperativeHandle(ref, () => ({ hide: () => Promise.resolve(), expand: mockExpand }))
      useEffect(() => mockPresented(), [])
      return <View>{children}</View>
    }),
  }
})
jest.mock("@expo/ui/jetpack-compose/modifiers", () => ({ fillMaxHeight: () => ({}) }))

function Menu() {
  const [visible, setVisible] = useState(true)
  const [reopened, setReopened] = useState(false)
  return (
    <ThemeProvider initialContext="dark">
      <Sheet
        visible={visible}
        onClose={() => setVisible(false)}
        onDismissed={() => {
          if (reopened) return
          setReopened(true)
          setVisible(true)
        }}
      >
        <Text
          text={reopened ? "Systems" : "Actions"}
          testID="close"
          onPress={() => setVisible(false)}
        />
      </Sheet>
    </ThemeProvider>
  )
}

it("presents a new native sheet when onDismissed reopens it", async () => {
  const view = render(<Menu />)
  expect(mockPresented).toHaveBeenCalledTimes(1)

  await act(async () => view.getByTestId("close").props.onPress())

  expect(view.getByText("Systems")).toBeTruthy()
  expect(mockPresented).toHaveBeenCalledTimes(2)
})

it("skips the partial stop for a sheet the parent does not collapse", () => {
  render(
    <ThemeProvider initialContext="dark">
      <Sheet visible onClose={jest.fn()}>
        <Text text="Card" />
      </Sheet>
    </ThemeProvider>,
  )
  expect(mockModalProps).toHaveBeenLastCalledWith(
    expect.objectContaining({ skipPartiallyExpanded: true }),
  )
})

it("keeps the partial stop for a sheet whose parent toggles expanded", () => {
  render(
    <ThemeProvider initialContext="dark">
      <Sheet visible onClose={jest.fn()} onExpandedChange={jest.fn()}>
        <Text text="Summary" />
      </Sheet>
    </ThemeProvider>,
  )
  expect(mockModalProps).toHaveBeenLastCalledWith(
    expect.objectContaining({ skipPartiallyExpanded: false }),
  )
})

it("expands an open sheet when asked after it opened", () => {
  const sheet = (expanded: boolean) => (
    <ThemeProvider initialContext="dark">
      <Sheet visible expanded={expanded} onClose={jest.fn()}>
        <Text text="Summary" />
      </Sheet>
    </ThemeProvider>
  )
  const view = render(sheet(false))
  expect(mockExpand).not.toHaveBeenCalled()
  view.rerender(sheet(true))
  expect(mockExpand).toHaveBeenCalledTimes(1)
})

it("keeps section spacing in padded sheets without adding bottom padding", () => {
  const view = render(
    <ThemeProvider initialContext="dark">
      <Sheet visible testID="padded-sheet" onClose={jest.fn()}>
        <Text text="Summary" />
      </Sheet>
    </ThemeProvider>,
  )
  const style = StyleSheet.flatten(view.getByTestId("padded-sheet").props.style)
  expect(style.gap).toBe(spacing.lg)
  expect(style.padding).toBe(spacing.lg)
  expect(style.paddingBottom).toBe(0)
})
