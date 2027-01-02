import { act, renderHook } from "@testing-library/react-native"

import type { ComprehensiveRules, RuleSearchResult } from "./comprehensiveRules"
import { GAME_RULES, type TextRules } from "./gameRules"
import { rulesByHash } from "./ruleMeaning"
import { finish } from "./slices"
import { useRuleSearch } from "./useRuleSearch"

const mockNearest = jest.fn<Promise<number[]>, unknown[]>()
jest.mock("../../../modules/rule-encoder", () => ({
  ruleEncoder: { nearest: (...args: unknown[]) => mockNearest(...args) },
}))
let mockInstalled: boolean
const mockOpened = jest.fn()
const mockManifest = {}
jest.mock("./rulesSearchFiles", () => ({
  rulesSearchFiles: {
    opened: (game: string) => mockOpened(game),
    useInstalled: () => (mockInstalled ? mockManifest : undefined),
    uris: (_installed: unknown, game: string) => ({
      model: "file:///model",
      file: `file:///${game}`,
    }),
  },
}))

const rule = (id: string, text: string) => ({ id, text, examples: [] })
const rules: ComprehensiveRules = {
  chapters: [
    {
      id: "7",
      title: "Additional Rules",
      sections: [
        {
          id: "702",
          title: "Keyword Abilities",
          rules: [
            rule("702.2a", "Deathtouch destroys a creature."),
            rule("702.9a", "Flying evades a blocker."),
          ],
        },
      ],
    },
  ],
  glossary: [],
  notice: [],
}
const source = GAME_RULES.mtg as TextRules
const ids = (results: readonly RuleSearchResult[]) =>
  results.map((found) => (found.kind === "rule" ? found.rule.id : found.entry.term))
const pause = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms))
const flying = [...finish(rulesByHash(rules))].find(([, { id }]) => id === "702.9a")![0]

beforeEach(() => {
  jest.useFakeTimers()
  mockNearest.mockReset()
  mockInstalled = true
})

it("reorders by meaning only once typing pauses", async () => {
  mockNearest.mockResolvedValue([flying, 240, 0, 60])
  const { result } = await renderHook(() =>
    useRuleSearch("mtg", source, rules, "deathtouch creature"),
  )
  await pause(150)
  expect(mockNearest).not.toHaveBeenCalled()
  expect(ids(result.current)).toEqual(["702.2a"])
  expect(mockOpened).toHaveBeenCalledWith("mtg")
  await pause(1000)
  expect(ids(result.current)).toEqual(["702.9a", "702.2a"])
})

it("takes over the current search when the download finishes", async () => {
  mockInstalled = false
  mockNearest.mockResolvedValue([flying, 240, 0, 60])
  const { result, rerender } = await renderHook(() =>
    useRuleSearch("mtg", source, rules, "deathtouch creature"),
  )
  await pause(1000)
  expect(mockNearest).not.toHaveBeenCalled()
  expect(ids(result.current)).toEqual(["702.2a"])
  mockInstalled = true
  await rerender({})
  await pause(1000)
  expect(mockNearest).toHaveBeenCalledWith(
    expect.any(Array),
    "file:///model",
    "file:///mtg",
    expect.any(Number),
  )
  expect(ids(result.current)).toEqual(["702.9a", "702.2a"])
  mockInstalled = false
  await rerender({})
  expect(ids(result.current)).toEqual(["702.2a"])
})

it("keeps the ranking while the same search reruns on reloaded rules", async () => {
  mockNearest.mockResolvedValue([flying, 240, 0, 60])
  const { result, rerender } = await renderHook(
    (loaded: ComprehensiveRules) => useRuleSearch("mtg", source, loaded, "deathtouch creature"),
    { initialProps: rules },
  )
  await pause(1000)
  await rerender({ ...rules })
  expect(ids(result.current)).toEqual(["702.9a", "702.2a"])
  mockNearest.mockRejectedValue(new Error("no model"))
  await pause(1000)
  expect(mockNearest).toHaveBeenCalledTimes(2)
  expect(ids(result.current)).toEqual(["702.2a"])
})

it("keeps the word matches when the model fails", async () => {
  mockNearest.mockRejectedValue(new Error("no model"))
  const { result } = await renderHook(() =>
    useRuleSearch("mtg", source, rules, "deathtouch creature"),
  )
  await pause(1000)
  expect(mockNearest).toHaveBeenCalled()
  expect(ids(result.current)).toEqual(["702.2a"])
})
