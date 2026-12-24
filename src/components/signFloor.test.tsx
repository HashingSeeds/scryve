import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { stackedReadoutPlacement } from "./LifeCard"
import { LifeControls, signFloor } from "./LifeControls"

const compactSidewaysReach = (34 + 0.72 * 30) / 2

describe("signFloor", () => {
  it("clears the camera cutout when the seat has room", () => {
    expect(
      signFloor({
        minimum: 8,
        gap: 4,
        signLength: compactSidewaysReach,
        edgeInset: 62,
        run: 316,
        lifeWidth: 128,
      }),
    ).toBe(66)
  })

  it("keeps a six-player seat clear of the home bar at 1.3x text scale", () => {
    const scaledReach = (34 * 1.3 + 0.72 * 30 * 1.3) / 2
    expect(
      signFloor({
        minimum: 8,
        gap: 4,
        signLength: scaledReach,
        edgeInset: 34,
        run: 281.3,
        lifeWidth: 126.5,
      }),
    ).toBe(38)
  })

  it("clamps cleanly to the space beside the total on a ten player seat", () => {
    const run = 187
    const lifeWidth = 104
    const floor = signFloor({
      minimum: 8,
      gap: 4,
      signLength: compactSidewaysReach,
      edgeInset: 62,
      run,
      lifeWidth,
    })
    expect(floor).toBeCloseTo((run - lifeWidth) / 2 - compactSidewaysReach, 5)
    expect(floor + compactSidewaysReach).toBeLessThanOrEqual((run - lifeWidth) / 2)
  })

  it("floors at minimum when even the clamped space is smaller", () => {
    expect(
      signFloor({
        minimum: 8,
        gap: 4,
        signLength: compactSidewaysReach,
        edgeInset: 62,
        run: 140,
        lifeWidth: 100,
      }),
    ).toBe(8)
  })

  it("returns the full inset floor before layout measurements exist", () => {
    expect(
      signFloor({
        minimum: 8,
        gap: 4,
        signLength: compactSidewaysReach,
        edgeInset: 62,
        run: 0,
        lifeWidth: 104,
      }),
    ).toBe(66)
  })
})

describe("LifeControls inset behavior", () => {
  function renderControls(props: Partial<React.ComponentProps<typeof LifeControls>>) {
    return render(
      <ThemeProvider>
        <LifeControls
          playerName="Riley"
          seatNumber={1}
          contentRotation={90}
          contentInsets={{ top: 62, bottom: 34, left: 0, right: 0 }}
          onChange={jest.fn()}
          {...props}
        />
      </ThemeProvider>,
    )
  }

  it("keeps a live delta clear of the cutout by shrinking it instead of dropping into the inset", () => {
    const screen = renderControls({
      cardSize: { width: 200, height: 424 },
      lifeFontSize: 52,
      lifeDigits: 4,
      pendingDelta: -3000,
    })
    const minus = screen.getByTestId("life-seat-1--1")
    const style = StyleSheet.flatten(minus.props.style)
    expect(style.paddingTop).toBe(66)
  })

  it("uses cardSize on mount so a remounted ten-player seat does not flash behind the total", () => {
    const screen = renderControls({
      compact: true,
      cardSize: { width: 213, height: 187 },
      lifeFontSize: 64,
      lifeDigits: 2,
    })
    const minus = screen.getByTestId("life-seat-1--1")
    const style = StyleSheet.flatten(minus.props.style)
    expect(style.paddingTop).toBeLessThan(20)
    fireEvent(screen.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 213, height: 187 } },
    })
    expect(StyleSheet.flatten(screen.getByTestId("life-seat-1--1").props.style).paddingTop).toBe(
      style.paddingTop,
    )
  })
})

describe("stackedReadoutPlacement", () => {
  it("centers the total on the card when the mark above and grid below leave room", () => {
    const result = stackedReadoutPlacement({
      contentHigh: 213,
      headMarkTop: 10,
      markHeight: 22,
      markGap: 8,
      pairBottom: 151,
      inkHeight: 46,
      inkY: -2.8,
    })
    expect(result.inkTop).toBeCloseTo((213 - 46) / 2, 5)
    expect(result.markTop).toBeCloseTo(result.inkTop - 8 - 22, 5)
    expect(result.lifeShift).toBeCloseTo(2.8, 5)
  })

  it("shifts up only enough to clear a tall commander grid below", () => {
    const result = stackedReadoutPlacement({
      contentHigh: 180,
      headMarkTop: 10,
      markHeight: 22,
      markGap: 8,
      pairBottom: 100,
      inkHeight: 46,
      inkY: -2.8,
    })
    expect(result.inkTop).toBe(54)
    expect(result.markTop).toBe(24)
  })

  it("shifts down only enough to clear a deep head mark above", () => {
    const result = stackedReadoutPlacement({
      contentHigh: 180,
      headMarkTop: 48,
      markHeight: 22,
      markGap: 8,
      pairBottom: 160,
      inkHeight: 46,
      inkY: -2.8,
    })
    expect(result.inkTop).toBe(78)
    expect(result.markTop).toBe(48)
  })
})
