import { useSyncExternalStore } from "react"
import { View } from "react-native"
import { act, render } from "@testing-library/react-native"
import * as Reanimated from "react-native-reanimated"

import { LIFE_BURST_MS } from "@/features/game/LifeLog"
import * as reducedMotion from "@/utils/useReducedMotion"

import {
  CommanderFling,
  DELTA_AFTER_LAND_MS,
  flingKey,
  TAP_SETTLE_MS,
  useFlingAnchors,
  useHoldingDelta,
  useLandedValue,
  useThrowingAttacker,
  WIND_HOLD_MS,
  type Flight,
} from "./CommanderFling"
import { useRecentDelta } from "./LifeControls"

function Seat({
  defender,
  live,
  life = 40 - live,
}: {
  defender: string
  live: number
  life?: number
}) {
  const anchors = useFlingAnchors()
  const shown = useLandedValue(defender, live)
  const hold = useHoldingDelta(defender)
  const deltaStore = useRecentDelta(life, defender, hold, 0)
  const recentDelta = useSyncExternalStore(deltaStore.subscribe, deltaStore.get)
  return (
    <View>
      <View ref={anchors?.(flingKey.cell(defender, "ada"))} />
      <View testID={`shown-${defender}`} accessibilityLabel={String(shown)} />
      <View testID={`hold-${defender}`} accessibilityLabel={String(hold)} />
      <View testID={`delta-${defender}`} accessibilityLabel={String(recentDelta)} />
    </View>
  )
}

function Board({ seats }: { seats: readonly { defender: string; live: number; life?: number }[] }) {
  const anchors = useFlingAnchors()
  const throwing = useThrowingAttacker("ada")
  const mark = flingKey.seat("ada")
  return (
    <View>
      <View ref={anchors?.(mark)} />
      <View ref={anchors?.(flingKey.tip(mark))} />
      <View ref={anchors?.(flingKey.pivot(mark))} />
      <View testID="throwing-ada" accessibilityLabel={String(throwing)} />
      {seats.map((seat) => (
        <Seat key={seat.defender} {...seat} />
      ))}
    </View>
  )
}

const hit = (amount: number, wait?: boolean): Flight => ({
  attacker: "ada",
  partner: false,
  color: "#41476E",
  targets: [{ defender: "grace", cells: ["ada"], amount }],
  wait,
})

const volley = (targets: readonly { defender: string; amount: number }[]): Flight => ({
  attacker: "ada",
  partner: false,
  color: "#41476E",
  targets: targets.map(({ defender, amount }) => ({ defender, cells: ["ada"], amount })),
  wait: true,
})

describe("CommanderFling", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(false)
    jest
      .spyOn(View.prototype, "measureInWindow")
      .mockImplementation((callback) => callback(0, 0, 24, 24))
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  async function flush() {
    await act(async () => {
      await Promise.resolve()
    })
  }

  function deferTimingCallbacks() {
    const callbacks: ((finished?: boolean) => void)[] = []
    jest.spyOn(Reanimated, "cancelAnimation").mockImplementation(() => {
      callbacks.length = 0
    })
    jest.spyOn(Reanimated, "withTiming").mockImplementation(((
      toValue: unknown,
      _config?: unknown,
      callback?: (finished?: boolean) => void,
    ) => {
      if (callback) callbacks.push(callback)
      return toValue
    }) as typeof Reanimated.withTiming)
    return {
      runNext: () => {
        const next = callbacks.shift()
        act(() => next?.(true))
      },
    }
  }

  const label = (view: ReturnType<typeof render>, testID: string) =>
    view.getByTestId(testID).props.accessibilityLabel

  it("throws right away on a mark tap without waiting to settle, ignores partial + mid-flight, and unmounts blades at END_MS", async () => {
    const timing = deferTimingCallbacks()
    const view = render(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(3)}>
        <Board seats={[{ defender: "grace", live: 3 }]} />
      </CommanderFling>,
    )
    await flush()

    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()
    expect(label(view, "shown-grace")).toBe("0")

    view.rerender(
      <CommanderFling flight={hit(2, true)}>
        <Board seats={[{ defender: "grace", live: 2 }]} />
      </CommanderFling>,
    )
    await flush()
    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()

    timing.runNext()
    expect(label(view, "shown-grace")).toBe("2")

    timing.runNext()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS + WIND_HOLD_MS))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
  })

  it("cancels a superseded unarmed throw when another − arrives before contact", async () => {
    const timing = deferTimingCallbacks()
    const view = render(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(2)}>
        <Board seats={[{ defender: "grace", live: 2 }]} />
      </CommanderFling>,
    )
    await flush()
    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()

    view.rerender(
      <CommanderFling flight={hit(3, true)}>
        <Board seats={[{ defender: "grace", live: 3 }]} />
      </CommanderFling>,
    )
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(label(view, "shown-grace")).toBe("0")

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    act(() => jest.advanceTimersByTime(WIND_HOLD_MS))
    await flush()
    expect(view.getAllByTestId("commander-fling-blade")).toHaveLength(1)
    timing.runNext()
    timing.runNext()
    expect(label(view, "shown-grace")).toBe("3")
  })

  it("waits for settle + wind-up, holds on another tap, throws simultaneously, keeps marks split and totals/deltas held while airborne, then lands and lingers deltas", async () => {
    const timing = deferTimingCallbacks()
    const onRelease = jest.fn()
    const view = render(
      <CommanderFling onRelease={onRelease}>
        <Board
          seats={[
            { defender: "grace", live: 0, life: 40 },
            { defender: "katherine", live: 0, life: 40 },
          ]}
        />
      </CommanderFling>,
    )

    view.rerender(
      <CommanderFling flight={volley([{ defender: "grace", amount: 3 }])} onRelease={onRelease}>
        <Board
          seats={[
            { defender: "grace", live: 3, life: 37 },
            { defender: "katherine", live: 0, life: 40 },
          ]}
        />
      </CommanderFling>,
    )
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(label(view, "shown-grace")).toBe("0")
    expect(label(view, "hold-grace")).toBe("true")
    expect(label(view, "delta-grace")).toBe("-3")

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    act(() => jest.advanceTimersByTime(WIND_HOLD_MS - 50))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(onRelease).not.toHaveBeenCalled()

    view.rerender(
      <CommanderFling
        flight={volley([
          { defender: "grace", amount: 3 },
          { defender: "katherine", amount: 3 },
        ])}
        onRelease={onRelease}
      >
        <Board
          seats={[
            { defender: "grace", live: 3, life: 37 },
            { defender: "katherine", live: 3, life: 37 },
          ]}
        />
      </CommanderFling>,
    )
    await flush()
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 1))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(TAP_SETTLE_MS + WIND_HOLD_MS + TAP_SETTLE_MS).toBeGreaterThan(LIFE_BURST_MS)
    expect(label(view, "delta-grace")).toBe("-3")
    expect(label(view, "delta-katherine")).toBe("-3")

    act(() => jest.advanceTimersByTime(1))
    await flush()
    act(() => jest.advanceTimersByTime(WIND_HOLD_MS))
    await flush()

    expect(onRelease).toHaveBeenCalledTimes(1)
    view.rerender(
      <CommanderFling onRelease={onRelease}>
        <Board
          seats={[
            { defender: "grace", live: 3, life: 37 },
            { defender: "katherine", live: 3, life: 37 },
          ]}
        />
      </CommanderFling>,
    )
    expect(view.getAllByTestId("commander-fling-blade")).toHaveLength(2)
    expect(label(view, "throwing-ada")).toBe("true")
    expect(label(view, "shown-grace")).toBe("0")
    expect(label(view, "shown-katherine")).toBe("0")
    expect(label(view, "delta-grace")).toBe("-3")
    expect(label(view, "delta-katherine")).toBe("-3")

    timing.runNext()
    expect(label(view, "shown-grace")).toBe("3")
    expect(label(view, "shown-katherine")).toBe("3")
    expect(label(view, "hold-grace")).toBe("true")
    expect(label(view, "delta-grace")).toBe("-3")
    expect(label(view, "delta-katherine")).toBe("-3")
    expect(label(view, "throwing-ada")).toBe("true")

    timing.runNext()
    expect(label(view, "throwing-ada")).toBe("false")

    act(() => jest.advanceTimersByTime(DELTA_AFTER_LAND_MS - 1))
    expect(label(view, "delta-grace")).toBe("-3")
    expect(label(view, "delta-katherine")).toBe("-3")

    act(() => jest.advanceTimersByTime(1))
    expect(label(view, "hold-grace")).toBe("false")
    expect(label(view, "delta-grace")).toBe("0")
    expect(label(view, "delta-katherine")).toBe("0")
  })

  it("retires previous landed blades before a later wind-up reuses the clock", async () => {
    const timing = deferTimingCallbacks()
    const view = render(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(2)}>
        <Board seats={[{ defender: "grace", live: 2 }]} />
      </CommanderFling>,
    )
    await flush()
    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()
    timing.runNext()

    view.rerender(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 2 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={volley([{ defender: "grace", amount: 1 }])}>
        <Board seats={[{ defender: "grace", live: 3 }]} />
      </CommanderFling>,
    )
    await flush()
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
  })

  it("reveals an airborne volley's total on impact even when a second armed attack already tapped the same defender", async () => {
    const timing = deferTimingCallbacks()
    const view = render(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={volley([{ defender: "grace", amount: 3 }])}>
        <Board seats={[{ defender: "grace", live: 3 }]} />
      </CommanderFling>,
    )
    await flush()
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    act(() => jest.advanceTimersByTime(WIND_HOLD_MS))
    await flush()

    view.rerender(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 3 }]} />
      </CommanderFling>,
    )
    expect(label(view, "shown-grace")).toBe("0")

    view.rerender(
      <CommanderFling flight={volley([{ defender: "grace", amount: 2 }])}>
        <Board seats={[{ defender: "grace", live: 5 }]} />
      </CommanderFling>,
    )
    await flush()
    expect(label(view, "shown-grace")).toBe("0")

    timing.runNext()
    expect(label(view, "shown-grace")).toBe("3")

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    act(() => jest.advanceTimersByTime(WIND_HOLD_MS))
    await flush()
    timing.runNext()
    timing.runNext()
    expect(label(view, "shown-grace")).toBe("5")
  })

  it("cancels a pending throw when the hit is cleared before settling", async () => {
    const view = render(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(1, true)}>
        <Board seats={[{ defender: "grace", live: 1 }]} />
      </CommanderFling>,
    )
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 1))
    view.rerender(
      <CommanderFling>
        <Board seats={[{ defender: "grace", live: 0 }]} />
      </CommanderFling>,
    )
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS + WIND_HOLD_MS))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(label(view, "shown-grace")).toBe("0")
  })
})
