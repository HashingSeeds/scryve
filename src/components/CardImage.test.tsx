import { Profiler } from "react"
import { StyleSheet } from "react-native"
import type { ImageStyle } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { CardImage, resolveCardImageWidth } from "./CardImage"

const mockAction = jest.fn()

jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction }),
}))

jest.mock("expo-image", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react")
  const { View } = jest.requireActual<typeof import("react-native")>("react-native")
  return {
    Image: function MockExpoImage(props: Record<string, unknown>) {
      return createElement(View, props)
    },
  }
})

describe("resolveCardImageWidth", () => {
  it("resolves exact widths from numeric width or height + aspectRatio", () => {
    expect(resolveCardImageWidth({ width: 40, height: 56 })).toEqual({ exactWidth: 40 })
    expect(resolveCardImageWidth({ height: 68, aspectRatio: 488 / 680 })).toEqual({
      exactWidth: 48.8,
    })
  })

  it("derives initial widths from estimatedWidth, percentage widths, and maxWidth", () => {
    expect(resolveCardImageWidth({ width: "100%", aspectRatio: 488 / 680 }, 172, 390)).toEqual({
      initialWidth: 172,
    })
    expect(
      resolveCardImageWidth(
        { width: "70%", maxWidth: 300, aspectRatio: 488 / 680 },
        undefined,
        390,
      ),
    ).toEqual({
      initialWidth: 273,
    })
    expect(
      resolveCardImageWidth(
        { width: "100%", maxWidth: 420, aspectRatio: 488 / 680 },
        undefined,
        1024,
      ),
    ).toEqual({
      initialWidth: 420,
    })
  })
})

describe("CardImage", () => {
  beforeEach(() => {
    mockAction.mockReset()
  })

  it("paints rounded corners on frame 1 and avoids redundant onLayout re-renders", () => {
    let gridRenders = 0
    let rulesRenders = 0

    const view = render(
      <ThemeProvider initialContext="dark">
        <Profiler id="grid-tile" onRender={() => (gridRenders += 1)}>
          <CardImage
            game="mtg"
            cardId="corner-grid-card"
            source="https://cards.example/grid.jpg"
            accessibilityLabel="Grid Card"
            testID="grid-card"
            estimatedWidth={172}
            style={$gridStyle}
          />
        </Profiler>
        <Profiler id="rules-thumb" onRender={() => (rulesRenders += 1)}>
          <CardImage
            game="mtg"
            cardId="corner-rules-card"
            source="https://cards.example/rules.jpg"
            accessibilityLabel="Rules Card"
            testID="rules-card"
            style={$rulesStyle}
          />
        </Profiler>
      </ThemeProvider>,
    )

    const rulesImage = view.getByTestId("rules-card")
    const rulesStyle = StyleSheet.flatten(rulesImage.props.style)
    expect(rulesStyle.borderRadius).toBeCloseTo(4.88, 2)
    expect(rulesStyle.overflow).toBe("hidden")
    expect(rulesImage.props.onLayout).toBeUndefined()
    expect(rulesRenders).toBe(1)

    const gridImage = view.getByTestId("grid-card")
    const initialGridStyle = StyleSheet.flatten(gridImage.props.style)
    expect(initialGridStyle.borderRadius).toBeCloseTo(17.2, 2)
    expect(initialGridStyle.overflow).toBe("hidden")
    expect(gridRenders).toBe(1)

    fireEvent(gridImage, "layout", { nativeEvent: { layout: { width: 174, height: 242 } } })
    expect(gridRenders).toBe(1)

    fireEvent(gridImage, "layout", { nativeEvent: { layout: { width: 240, height: 334 } } })
    expect(gridRenders).toBe(2)
    const resizedStyle = StyleSheet.flatten(view.getByTestId("grid-card").props.style)
    expect(resizedStyle.borderRadius).toBeCloseTo(24, 2)
  })
})

const $gridStyle: ImageStyle = { width: "100%", aspectRatio: 488 / 680 }
const $rulesStyle: ImageStyle = { height: 68, aspectRatio: 488 / 680 }
