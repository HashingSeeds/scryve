import { View } from "react-native"
import { act, render } from "@testing-library/react-native"

import * as reducedMotion from "@/utils/useReducedMotion"

import {
  CommanderFling,
  flingKey,
  TAP_SETTLE_MS,
  useFlingAnchors,
  useLandedValue,
} from "./CommanderFling"

function Board({ defender, live }: { defender: string; live: number }) {
  const anchors = useFlingAnchors()
  const shown = useLandedValue(defender, live)
  const mark = flingKey.seat("ada")
  return (
    <View>
      <View ref={anchors?.(mark)} />
      <View ref={anchors?.(flingKey.tip(mark))} />
      <View ref={anchors?.(flingKey.pivot(mark))} />
      <View ref={anchors?.(flingKey.cell(defender, "ada"))} />
      <View testID="shown" accessibilityLabel={String(shown)} />
    </View>
  )
}

const hit = (amount: number, wait?: boolean) => ({
  attacker: "ada",
  partner: false,
  defender: "grace",
  cells: ["ada"],
  color: "#41476E",
  amount,
  wait,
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

  const shown = (view: ReturnType<typeof render>) =>
    view.getByTestId("shown").props.accessibilityLabel

  it("throws right away on a mark tap without waiting to settle", async () => {
    const view = render(
      <CommanderFling>
        <Board defender="grace" live={0} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(3)}>
        <Board defender="grace" live={3} />
      </CommanderFling>,
    )
    await flush()

    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()
    expect(shown(view)).toBe("3")
  })

  it("waits until armed − taps settle before throwing, holds the grid until contact, and skips throwing on + after landing", async () => {
    const view = render(
      <CommanderFling>
        <Board defender="grace" live={0} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(1, true)}>
        <Board defender="grace" live={1} />
      </CommanderFling>,
    )
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(shown(view)).toBe("0")

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 100))
    view.rerender(
      <CommanderFling flight={hit(2, true)}>
        <Board defender="grace" live={2} />
      </CommanderFling>,
    )
    await flush()
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 1))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(shown(view)).toBe("0")

    view.rerender(
      <CommanderFling flight={hit(1, true)}>
        <Board defender="grace" live={1} />
      </CommanderFling>,
    )
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 1))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()

    act(() => jest.advanceTimersByTime(1))
    await flush()
    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()
    expect(shown(view)).toBe("1")

    view.rerender(
      <CommanderFling flight={hit(2, true)}>
        <Board defender="grace" live={2} />
      </CommanderFling>,
    )
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(shown(view)).toBe("1")

    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    expect(view.getByTestId("commander-fling-blade")).toBeTruthy()
    expect(shown(view)).toBe("2")

    view.rerender(
      <CommanderFling flight={hit(1, true)}>
        <Board defender="grace" live={1} />
      </CommanderFling>,
    )
    await flush()
    expect(shown(view)).toBe("1")
  })

  it("cancels a pending throw when the hit is cleared before settling", async () => {
    const view = render(
      <CommanderFling>
        <Board defender="grace" live={0} />
      </CommanderFling>,
    )
    view.rerender(
      <CommanderFling flight={hit(1, true)}>
        <Board defender="grace" live={1} />
      </CommanderFling>,
    )
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS - 1))
    view.rerender(
      <CommanderFling>
        <Board defender="grace" live={0} />
      </CommanderFling>,
    )
    act(() => jest.advanceTimersByTime(TAP_SETTLE_MS))
    await flush()
    expect(view.queryByTestId("commander-fling-blade")).toBeNull()
    expect(shown(view)).toBe("0")
  })
})
