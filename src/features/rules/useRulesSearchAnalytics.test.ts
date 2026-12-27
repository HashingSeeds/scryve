import { act, renderHook } from "@testing-library/react-native"

import { captureAnalytics } from "@/utils/analytics"

import { useRulesSearchAnalytics } from "./useRulesSearchAnalytics"

jest.mock("@/utils/analytics", () => ({ captureAnalytics: jest.fn() }))

it("counts a search once when its results reorder after an open", async () => {
  jest.useFakeTimers()
  const { result, rerender } = await renderHook(
    ({ results }: { results: string[] }) =>
      useRulesSearchAnalytics("mtg", { query: "flying", results }),
    { initialProps: { results: ["702.9a", "702.2a"] } },
  )
  result.current.openRule(1, "702.9a")
  await rerender({ results: ["702.2a", "702.9a"] })
  await act(async () => jest.runAllTimers())
  result.current.openRule(1, "702.2a")

  const calls = jest.mocked(captureAnalytics).mock.calls
  expect(calls.filter(([event]) => event === "rules_search")).toHaveLength(1)
  expect(calls.at(-1)).toEqual(["rules_opened", expect.objectContaining({ open_count: 2 })])
})
