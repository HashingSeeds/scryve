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

it("formats Lorcana ink limits, FaB hero checks, and groups hyphenated not-legal cards", () => {
  expect(
    deckIssueLines(
      [
        { code: "inkColors", inks: ["Amber", "Ruby", "Steel"], max: 2 },
        { code: "fabHero", name: "Bravo", expected: "adult" },
        { code: "fabHero", name: "Bravo, Showstopper", expected: "young" },
        { code: "fabHeroClass", name: "Surging Strike (red)", hero: "Bravo, Showstopper" },
        { code: "fabSection", name: "Crown of Providence", expected: "arena" },
        { code: "legality", name: "Card A", format: "core", status: "not-legal" },
        { code: "legality", name: "Card B", format: "core", status: "not-legal" },
      ],
      { section: (id) => (id === "arena" ? "Arena" : id), format: () => "Core Constructed" },
    ),
  ).toEqual([
    "3 ink colors (Amber, Ruby, Steel), at most 2.",
    "Bravo isn't an adult hero. Choose one that is.",
    "Bravo, Showstopper isn't a young hero. Choose one that is.",
    "Surging Strike (red) doesn't match Bravo, Showstopper. Remove it.",
    "Crown of Providence belongs in Arena. Move it there.",
    "Card A, Card B aren't legal in Core Constructed. Remove them.",
  ])
})
