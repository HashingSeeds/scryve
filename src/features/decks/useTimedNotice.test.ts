import { act, renderHook } from "@testing-library/react-native"

import { useTimedNotice } from "./useTimedNotice"

test("showing a notice again restarts its clock", () => {
  jest.useFakeTimers()
  const { result } = renderHook(() => useTimedNotice<true>())
  act(() => result.current[1](true))
  act(() => jest.advanceTimersByTime(7_000))
  act(() => result.current[1](true))
  act(() => jest.advanceTimersByTime(2_000))
  expect(result.current[0]).toBe(true)
  act(() => jest.advanceTimersByTime(6_000))
  expect(result.current[0]).toBeUndefined()
  jest.useRealTimers()
})
