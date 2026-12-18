import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { RulesSheet } from "./RulesSheet"

jest.mock("@/utils/useReducedMotion", () => ({ useReducedMotion: () => true }))

it("closes the whole sheet from the close button", () => {
  const onDismiss = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <RulesSheet
        layers={[
          { key: "root", render: () => null },
          { key: "702.19", render: () => null },
        ]}
        onRequestPop={jest.fn()}
        onPopped={jest.fn()}
        onDismiss={onDismiss}
      />
    </ThemeProvider>,
  )

  fireEvent.press(view.getByTestId("rules-sheet-close"))
  expect(onDismiss).toHaveBeenCalledTimes(1)
})
