import type { ComponentProps } from "react"
import { StyleSheet, View } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import * as Reanimated from "react-native-reanimated"

import { WHO_MS } from "@/features/game/commanderWho"
import { ThemeProvider } from "@/theme/context"
import * as reducedMotion from "@/utils/useReducedMotion"

import { CommanderMarks, wakeRingOverhang, WakingMark } from "./CommanderMarks"
import { seatMarkArt } from "./SeatIdentity"

type MarkProps = ComponentProps<typeof WakingMark>

function mark(props: Partial<MarkProps>, onPress = jest.fn()) {
  return (
    <ThemeProvider initialContext="light">
      <WakingMark
        testID="mark"
        tappable
        asking
        ringSize={64}
        selected={false}
        accessibilityLabel="Assign commander damage"
        ink="#000000"
        onPress={onPress}
        {...props}
      >
        <View />
      </WakingMark>
    </ThemeProvider>
  )
}

/** why: a drain starts with a withTiming to 0 over the time left; the scale tweens never target 0. */
function drainCalls(spy: jest.SpyInstance) {
  return spy.mock.calls.filter(([toValue]) => toValue === 0)
}

describe("WakingMark ring", () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("draws the ring only on an awake mark whose state has a timer", () => {
    const view = render(mark({ asking: false }))
    expect(view.queryByTestId("mark-ring")).toBeNull()

    view.rerender(mark({ asking: true }))
    expect(view.queryByTestId("mark-ring")).toBeNull()

    view.rerender(mark({ asking: true, ring: { ms: WHO_MS, startedAt: Date.now() } }))
    expect(view.getByTestId("mark-ring")).toBeTruthy()

    view.rerender(mark({ asking: false, ring: { ms: WHO_MS, startedAt: Date.now() } }))
    expect(view.queryByTestId("mark-ring")).toBeNull()
  })

  it("drains the ring over the time left in its window", () => {
    jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(false)
    const withTiming = jest.spyOn(Reanimated, "withTiming")
    const startedAt = Date.now() - 1000
    render(mark({ asking: true, ring: { ms: WHO_MS, startedAt } }))
    const [drain] = drainCalls(withTiming)
    // why: the test's own clock runs a few ms between the window and the effect.
    expect(drain?.[1].duration).toBeLessThanOrEqual(WHO_MS - 1000)
    expect(drain?.[1].duration).toBeGreaterThan(WHO_MS - 1100)
  })

  it("keeps the ring static under reduced motion, with no drain", () => {
    jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(true)
    const withTiming = jest.spyOn(Reanimated, "withTiming")
    const view = render(mark({ asking: true, ring: { ms: WHO_MS, startedAt: Date.now() } }))
    expect(view.getByTestId("mark-ring")).toBeTruthy()
    expect(drainCalls(withTiming)).toEqual([])
  })

  it("still takes a tap, so tapping an awake mark again can cancel it", () => {
    const onPress = jest.fn()
    const view = render(
      mark({ asking: true, ring: { ms: WHO_MS, startedAt: Date.now() } }, onPress),
    )
    fireEvent.press(view.getByTestId("mark"))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it("fades the ring out when the timer ends while armed instead of snapping away", () => {
    jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(false)
    let finishFade: ((finished?: boolean) => void) | undefined
    const withTiming = jest
      .spyOn(Reanimated, "withTiming")
      .mockImplementation((toValue, _config, callback) => {
        if (toValue === 0 && callback) finishFade = callback
        return toValue
      })
    const view = render(mark({ asking: true, ring: { ms: WHO_MS, startedAt: Date.now() } }))
    expect(view.getByTestId("mark-ring")).toBeTruthy()

    withTiming.mockClear()
    finishFade = undefined
    view.rerender(mark({ asking: true, ring: undefined }))
    const fadeOut = withTiming.mock.calls.find(([toValue]) => toValue === 0)
    expect(fadeOut?.[1]).toMatchObject({ duration: 180 })
    expect(view.getByTestId("mark-ring")).toBeTruthy()

    act(() => finishFade?.(true))
    expect(view.queryByTestId("mark-ring")).toBeNull()
  })

  it("keeps partner labels clear of a compact narrow mark's grown ring", () => {
    const art = seatMarkArt("hourglass", true)
    const view = render(
      <ThemeProvider initialContext="light">
        <CommanderMarks
          seatNumber={1}
          playerName="Ada"
          shape="hourglass"
          ink="#FFFFFF"
          swordColor="#39755C"
          compact
          partners
          names={["Tymna", "Kraum"]}
          who={{
            elsewhere: false,
            idle: false,
            singleCommander: false,
            window: { ms: WHO_MS, startedAt: Date.now() },
            onPress: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    const leadLabel = StyleSheet.flatten(view.getByTestId("commander-mark-seat-1-name").props.style)
    const partnerLabel = StyleSheet.flatten(
      view.getByTestId("commander-mark-seat-1-partner-name").props.style,
    )
    expect(leadLabel.marginRight).toBeGreaterThan(wakeRingOverhang(art).x)
    expect(partnerLabel.marginLeft).toBeGreaterThan(wakeRingOverhang(art).x)
  })

  it("centers a uniform square ring sized from the mark's height even on narrow shapes", () => {
    const art = seatMarkArt("hourglass")
    const view = render(
      <ThemeProvider initialContext="light">
        <CommanderMarks
          seatNumber={1}
          playerName="Ada"
          shape="hourglass"
          ink="#FFFFFF"
          swordColor="#39755C"
          names={[]}
          who={{
            chosen: { commander: undefined, armed: true },
            elsewhere: false,
            idle: false,
            singleCommander: true,
            window: { ms: WHO_MS, startedAt: Date.now() },
            onPress: jest.fn(),
          }}
        />
      </ThemeProvider>,
    )
    const ringStyle = StyleSheet.flatten(view.getByTestId("commander-mark-seat-1-ring").props.style)
    expect(ringStyle).toMatchObject({
      width: art.height * 2,
      height: art.height * 2,
      left: "50%",
      top: "50%",
      marginLeft: -art.height,
      marginTop: -art.height,
    })
  })
})
