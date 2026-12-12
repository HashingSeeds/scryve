import { deckIssueLines, type IssueLabels } from "./DeckIssues"
import type { DeckIssue } from "../../../convex/lib/deckRules"

const labels: IssueLabels = {
  section: (id) => id,
  format: () => "Commander",
}

const notLegal = (name: string): DeckIssue => ({
  code: "legality",
  name,
  format: "commander",
  status: "not_legal",
})

const size: DeckIssue = {
  code: "size",
  sections: ["commander", "maindeck"],
  count: 99,
  target: 100,
  exact: true,
}

it("joins cards sharing one not-legal reason into a single line", () => {
  expect(
    deckIssueLines([notLegal("Tactical Officer"), notLegal("Free Borg Revolutionaries")], labels),
  ).toEqual(["Tactical Officer, Free Borg Revolutionaries aren't legal in Commander. Remove them."])
})

it("keeps a single card on the per-card line, and other reasons on their own", () => {
  const banned: DeckIssue = {
    code: "legality",
    name: "Mana Crypt",
    format: "commander",
    status: "banned",
  }
  expect(deckIssueLines([notLegal("Tactical Officer")], labels)).toEqual([
    "Tactical Officer isn't legal in Commander. Remove it.",
  ])
  expect(deckIssueLines([banned, notLegal("Tactical Officer")], labels)).toEqual([
    "Mana Crypt is banned in Commander. Remove it.",
    "Tactical Officer isn't legal in Commander. Remove it.",
  ])
})

it("leaves size and other issues one per line", () => {
  expect(deckIssueLines([size], labels)).toEqual(["commander + maindeck: 99 of 100. Add 1."])
})
