import { StyleSheet } from "react-native"
import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { Sheet } from "./Sheet.ios"
import { Text } from "./Text"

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
