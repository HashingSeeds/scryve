import assert from "node:assert/strict"
import { test } from "node:test"

import { answerRank } from "./corpus"

const screens = (...ids: string[]) => ids.map((id) => new Set([id]))

test("a question needing two rules ranks at the last of them, and leads only when nothing else is above", () => {
  const both = ["1.1", "2.2"]
  assert.deepEqual(answerRank(screens("1.1", "2.2"), both, -1), { rank: 1, first: true })
  assert.deepEqual(answerRank(screens("1.1", "9.9", "2.2"), both, -1), { rank: 2, first: false })
  assert.deepEqual(answerRank(screens("1.1", "9.9"), both, -1), { rank: -1, first: false })
})

test("a rule the judge accepted counts like the labelled one", () => {
  assert.deepEqual(answerRank(screens("9.9", "1.1"), ["1.1"], 0), { rank: 0, first: true })
  assert.deepEqual(answerRank(screens("8.8", "9.9"), ["1.1"], 1), { rank: 1, first: false })
})
