import { deckIssueLines, summarizeDeckIssues, type IssueLabels } from "./DeckIssues"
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

it("prioritizes deck-level issues first, groups repeating per-card issues inline, and exposes all details for the sheet", () => {
  const issues: DeckIssue[] = [
    { code: "copies", name: "Soul Warden", count: 2, max: 1 },
    { code: "copies", name: "Tidehollow Sculler", count: 3, max: 1 },
    { code: "copies", name: "Path to Exile", count: 4, max: 1 },
    { code: "size", sections: ["commander"], count: 0, target: 1, exact: false },
    size,
    { code: "colorIdentity", name: "Lightning Bolt", colors: "R", identity: "WU" },
  ]
  const summary = summarizeDeckIssues(issues, {
    section: (id) => (id === "commander" ? "Commander" : "Main deck"),
    format: () => "Commander",
  })

  expect(summary.inline).toEqual([
    "Commander: 0, at least 1. Add 1.",
    "Commander + Main deck: 99 of 100. Add 1.",
    "3 cards exceed the 1-copy limit.",
  ])
  expect(summary.hasMore).toBe(true)
  expect(summary.totalCount).toBe(6)
  expect(summary.groups.map((group) => [group.title, group.count])).toEqual([
    ["Deck", 2],
    ["Too many copies", 3],
    ["Outside color identity", 1],
  ])
  expect(summary.groups[1].items).toEqual([
    { key: "copies:Soul Warden:0", primary: "Soul Warden", detail: "2 → 1" },
    { key: "copies:Tidehollow Sculler:1", primary: "Tidehollow Sculler", detail: "3 → 1" },
    { key: "copies:Path to Exile:2", primary: "Path to Exile", detail: "4 → 1" },
  ])
})

it("shows 1-3 distinct ungrouped issues directly inline with no sheet trigger", () => {
  const summary = summarizeDeckIssues(
    [
      size,
      { code: "copies", name: "Soul Warden", count: 2, max: 1 },
      { code: "legality", name: "Mana Crypt", format: "commander", status: "banned" },
    ],
    labels,
  )

  expect(summary.inline).toEqual([
    "commander + maindeck: 99 of 100. Add 1.",
    "Soul Warden has 2 copies. Remove 1 to get to 1.",
    "Mana Crypt is banned in Commander. Remove it.",
  ])
  expect(summary.hasMore).toBe(false)
})
