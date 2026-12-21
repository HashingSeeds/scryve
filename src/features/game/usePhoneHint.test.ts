import { act, renderHook } from "@testing-library/react-native"

import { PHONE_HINT_FOLD_MS, usePhoneHint } from "./usePhoneHint"

describe("usePhoneHint", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms))

  it("keeps a fresh game's hint up until the board is played", () => {
    const { result } = renderHook(() => usePhoneHint("game-1", true))
    expect(result.current.phase).toBe("shown")
    advance(60_000)
    expect(result.current.phase).toBe("shown")
  })

  it("folds at the first life change, then clears once the fold has played, and stays gone", () => {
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

  it("shows again for the next fresh game", () => {
    const { result, rerender } = renderHook(
      ({ id, fresh }: { id: string; fresh: boolean }) => usePhoneHint(id, fresh),
      { initialProps: { id: "game-1", fresh: true } },
    )
    rerender({ id: "game-1", fresh: false })
    advance(PHONE_HINT_FOLD_MS)
    expect(result.current.phase).toBe("gone")
    rerender({ id: "game-2", fresh: true })
    expect(result.current.phase).toBe("shown")
  })
})
