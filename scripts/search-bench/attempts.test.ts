import assert from "node:assert/strict"
import { test } from "node:test"

import { searchAttempts, type SearchEvent } from "./attempts"

const event = (seconds: number, query: string, change: Partial<SearchEvent> = {}): SearchEvent => ({
  event: "rules_search",
  person: "a",
  at: seconds * 1000,
  system: "mtg",
  surface: "board",
  query,
  rank: 0,
  opened: "",
  results: 5,
  ...change,
})

test("typing on, a board's two searches and the opens are one attempt", () => {
  const attempts = searchAttempts([
    event(0, "deat"),
    event(3, "deathtouch"),
    event(3, "deathtouch", { event: "card_search", results: 2 }),
    event(5, "deathtouch", { event: "rules_opened", rank: 2, opened: "704.5h" }),
    event(90, "deathtouch", { event: "rules_opened", rank: 1, opened: "702.2" }),
  ])
  assert.equal(attempts.length, 1)
  assert.deepEqual(
    [...attempts[0].results],
    [
      ["rules_search", 5],
      ["card_search", 2],
    ],
  )
  assert.deepEqual(
    attempts[0].opens.map(({ rank }) => rank),
    [2, 1],
  )
})

test("searching the same words again after an open is a new attempt", () => {
  const attempts = searchAttempts([
    event(0, "ward"),
    event(1, "ward", { event: "rules_opened", rank: 1 }),
    event(60, "ward"),
    event(61, "ward", { event: "rules_opened", rank: 1 }),
  ])
  assert.equal(attempts.length, 2)
})

test("a new need, or another player, starts a new attempt", () => {
  const attempts = searchAttempts([
    event(0, "ward"),
    event(4, "hexproof"),
    event(5, "hexproof", { person: "b" }),
    event(9_000, "hexproof"),
  ])
  assert.equal(attempts.length, 4)
})
