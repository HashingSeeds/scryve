import assert from "node:assert/strict"
import { test } from "node:test"

import { pairedChange, rankScores } from "./metrics"

test("a missing answer scores zero at every depth", () => {
  assert.deepEqual(rankScores([0, 2, 20, -1]), {
    first: [1, 0, 0, 0],
    top3: [1, 1, 0, 0],
    mrr10: [1, 1 / 3, 0, 0],
    recall50: [1, 1, 1, 0],
  })
})

test("a handful of wins is unclear, a consistent gain is better", () => {
  const before = Array.from({ length: 200 }, (_, at) => (at < 80 ? 1 : 0))
  const lucky = before.map((score, at) => (at >= 80 && at < 83 ? 1 : at < 1 ? 0 : score))
  const strong = before.map((score, at) => (at >= 80 && at < 120 ? 1 : score))
  assert.equal(pairedChange(before, lucky).verdict, "unclear")
  assert.equal(pairedChange(before, strong).verdict, "better")
  assert.equal(pairedChange(strong, before).verdict, "worse")
})

test("wordings of one need count as one piece of evidence", () => {
  const before = Array.from({ length: 40 }, () => 0)
  const after = before.map((_, at) => (at < 10 ? 1 : 0))
  const oneNeed = before.map((_, at) => (at < 10 ? "same" : String(at)))
  assert.equal(pairedChange(before, after).verdict, "better")
  assert.equal(pairedChange(before, after, oneNeed).verdict, "unclear")
})
