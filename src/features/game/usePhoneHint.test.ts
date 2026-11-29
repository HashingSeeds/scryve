import { act, renderHook } from "@testing-library/react-native"

import { PHONE_HINT_FOLD_MS, PHONE_HINT_MS, usePhoneHint } from "./usePhoneHint"

describe("usePhoneHint", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms))

  it("folds a fresh game's hint after four seconds, then clears it once the fold has played", () => {
    const { result } = renderHook(() => usePhoneHint("game-1", true))
    expect(result.current.phase).toBe("shown")
    advance(PHONE_HINT_MS - 1)
    expect(result.current.phase).toBe("shown")
    advance(1)
    expect(result.current.phase).toBe("folding")
    advance(PHONE_HINT_FOLD_MS)
    expect(result.current.phase).toBe("gone")
  })

  it("folds at the first life change, before four seconds, and stays gone", () => {
    const { result, rerender } = renderHook(
      ({ fresh }: { fresh: boolean }) => usePhoneHint("game-1", fresh),
      { initialProps: { fresh: true } },
    )
    advance(1_000)
    rerender({ fresh: false })
    expect(result.current.phase).toBe("folding")
    advance(PHONE_HINT_FOLD_MS)
    expect(result.current.phase).toBe("gone")
    rerender({ fresh: true })
    expect(result.current.phase).toBe("gone")
  })

  it("never shows on a game that was already under way", () => {
    const { result } = renderHook(() => usePhoneHint("game-1", false))
    expect(result.current.phase).toBe("gone")
  })

  it("goes at once when a seat panel opens, and shows again for the next fresh game", () => {
    const { result, rerender } = renderHook(({ id }: { id: string }) => usePhoneHint(id, true), {
      initialProps: { id: "game-1" },
    })
    act(() => result.current.dismiss())
    expect(result.current.phase).toBe("gone")
    rerender({ id: "game-2" })
    expect(result.current.phase).toBe("shown")
  })
})
