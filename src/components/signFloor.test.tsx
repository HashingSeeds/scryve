import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import type { PlayerId } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

import { LifeCard, stackedReadoutPlacement } from "./LifeCard"
import { LifeControls, plantedHalves, signFloor } from "./LifeControls"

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

describe("a commander grid on a short wide seat", () => {
  const seat = { width: 427, height: 157 }
  const grid = { x: 12, y: 23, width: 50, height: 122 }
  const inset = (contentRotation: 0 | 180, gridBounds: typeof grid, cardSize = seat) => {
    const screen = render(
      <ThemeProvider>
        <LifeControls
          playerName="Riley"
          compact
          contentRotation={contentRotation}
          cardSize={cardSize}
          lifeFontSize={64}
          lifeDigits={2}
          gridBounds={gridBounds}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const style = (delta: number) =>
      StyleSheet.flatten(screen.getByTestId(`life-seat-1-${delta}`).props.style)
    return { minus: style(-1).paddingLeft, plus: style(1).paddingRight }
  }

  it("moves the sign it covers past it", () => {
    expect(inset(0, grid)).toEqual({ minus: 70, plus: 8 })
    const upsideDown = { ...grid, x: seat.width - 62, y: 12 }
    expect(inset(180, upsideDown)).toEqual({ minus: 8, plus: 70 })
  })

  it("leaves the signs alone when it sits below them or under the total", () => {
    const tall = { width: 427, height: 317 }
    expect(inset(0, { ...grid, y: 183 }, tall)).toEqual({ minus: 8, plus: 8 })
    expect(inset(0, { ...grid, x: 188 })).toEqual({ minus: 8, plus: 8 })
  })

  it("starts the first player chip past the grid", () => {
    const screen = render(
      <ThemeProvider>
        <LifeCard
          playerName="Riley"
          seatNumber={1}
          life={40}
          color="#41476E"
          compact
          commanderDamage={{
            ownerPlayerId: "p1" as PlayerId,
            seats: [],
            incoming: {},
            lethal: 21,
          }}
          dice={{
            view: undefined,
            chips: [{ kind: "first" }],
            onPress: jest.fn(),
            onChoose: jest.fn(),
            onPressChip: jest.fn(),
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const layout = (testID: string, box: typeof grid) =>
      fireEvent(screen.getByTestId(testID), "layout", { nativeEvent: { layout: box } })
    layout("life-card-seat-1", { x: 0, y: 0, ...seat })
    layout("commander-strip-seat-1", grid)
    const chip = StyleSheet.flatten(screen.getByTestId("first-player-slot-seat-1").props.style)
    expect(chip.left).toBeGreaterThanOrEqual(grid.x + grid.width)
  })
})

describe("planted commander attack", () => {
  it.each([
    { name: "row", stacked: false, flipped: false },
    { name: "stacked", stacked: true, flipped: false },
    { name: "stacked upside down", stacked: true, flipped: true },
  ])("keeps each $name touch target on its own side of the line", ({ stacked, flipped }) => {
    const pill = stacked
      ? { left: 4, top: 60, width: 33, height: 74 }
      : { left: 4, top: 80, width: 80, height: 34 }
    const { dismiss, hit } = plantedHalves({ pill, split: 26, stacked, flipped })
    const [start, size] = stacked ? (["top", "height"] as const) : (["left", "width"] as const)
    const [first, second] = flipped ? [hit, dismiss] : [dismiss, hit]
    expect(first.target[start] + first.target[size]).toBe(second.target[start])
    expect(dismiss.part[size]).toBe(26)
    expect(dismiss.target.left).toBe(0)
    expect(dismiss.target.height).toBeGreaterThanOrEqual(44)
  })

  it("keeps a fast run of taps dealing damage when the × lands under the finger", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(10_000)
    const onHit = jest.fn()
    const onDismiss = jest.fn()
    const controls = (flying: boolean) => (
      <ThemeProvider>
        <LifeControls
          playerName="Riley"
          cardSize={{ width: 390, height: 200 }}
          plantedAttack={{ attackerColor: "#C84E2B", flying, onHit, onDismiss }}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const screen = render(controls(true))
    fireEvent.press(screen.getByTestId("life-seat-1--1"))
    screen.rerender(controls(false))
    const pressDismissAt = (time: number) => {
      now.mockReturnValue(time)
      fireEvent.press(screen.getByTestId("life-seat-1-planted-dismiss"))
    }

    now.mockReturnValue(10_200)
    fireEvent.press(screen.getByTestId("life-seat-1-planted-primary"))
    pressDismissAt(10_300)
    pressDismissAt(10_600)
    expect(onHit).toHaveBeenCalledTimes(4)
    expect(onDismiss).not.toHaveBeenCalled()

    fireEvent.press(screen.getByTestId("life-seat-1-planted-primary"))
    pressDismissAt(10_700)
    expect(onHit).toHaveBeenCalledTimes(5)
    expect(onDismiss).toHaveBeenCalledTimes(1)

    now.mockReturnValue(20_000)
    screen.rerender(controls(true))
    fireEvent.press(screen.getByTestId("life-seat-1--1"))
    screen.rerender(controls(false))
    pressDismissAt(20_500)
    expect(onDismiss).toHaveBeenCalledTimes(2)
    now.mockRestore()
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
