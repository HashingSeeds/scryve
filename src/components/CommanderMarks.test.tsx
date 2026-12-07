import type { ComponentProps } from "react"
import { View } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"
import * as Reanimated from "react-native-reanimated"

import { WHO_MS } from "@/features/game/commanderWho"
import { ThemeProvider } from "@/theme/context"
import * as reducedMotion from "@/utils/useReducedMotion"

import { WakingMark } from "./CommanderMarks"

type MarkProps = ComponentProps<typeof WakingMark>

function mark(props: Partial<MarkProps>, onPress = jest.fn()) {
  return (
    <ThemeProvider initialContext="light">
      <WakingMark
        testID="mark"
        tappable
        asking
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
})
