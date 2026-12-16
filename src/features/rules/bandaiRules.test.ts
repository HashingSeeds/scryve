import { BANDAI_RULE_REFERENCE, parseBandaiRules } from "./bandaiRules"
import { findRules, normalizeRuleNumber, searchRules } from "./comprehensiveRules"
import { onePieceKeyword } from "./keywords"
import { finish } from "./slices"

const SAMPLE_ONE_PIECE_RULES = [
  "ONE PIECE CARD GAME Comprehensive Rules",
  "Version 1.2.1",
  "Last updated: 8/28/2026",
  "Table of Contents",
  "1. Game Overview ............................................... 1",
  "10. Keyword Effects and Keywords .............................. 19",
  "Contents of Comprehensive Rules",
  "1. Game Overview",
  "1-1. Number of Players",
  "1-1-1. Fundamentally, this game is intended to be played by two players,",
  "head-to-head.",
  "1-2. Ending the Game",
  "1-2-1. The game ends when either player loses the game.",
  "1-2-1-1. The two defeat conditions are as follows:",
  "1-2-1-1-1. When you have 0 Life cards and your Leader takes damage.",
  "1-2-1-1-2. When you have 0 cards in your deck.",
  "2. Card Information",
  "2-13 Rarity",
  "2-13-1. A card's rarity is printed at the bottom right.",
  "10. Keyword Effects and Keywords",
  "10-1. Keyword Effects",
  "10-1-1. [Rush]",
  "10-1-1-1. [Rush] is a keyword effect that allows a Character card to attack during the",
  "same turn in which it is played.",
  "10-1-4. [Blocker]",
  "10-1-4-1. [Blocker] is a keyword effect that lets a Character block an attack (see 7-1-2).",
  "10-2. Keywords",
  "10-2-1. K.O..",
  "10-2-1-1. “K.O.” is a keyword that refers to a Character card being trashed.",
  "10-2-11. [On K.O.]",
  "10-2-11-1. [On K.O.] triggers when a Character is K.O.’d.",
  "10-2-12. [On Your Opponent’s Attack]",
  "10-2-12-1. [On Your Opponent’s Attack] triggers when the opponent attacks.",
  "10-2-15. [On Block]",
  "10-2-15-1. [On Block] triggers during the Block Step (see 1-2-1-1-1).",
].join("\n")

describe("parseBandaiRules", () => {
  const parsed = finish(parseBandaiRules(SAMPLE_ONE_PIECE_RULES))
  if (!parsed) throw new Error("Expected sample Bandai rules to parse")
  const rules = { ...parsed, references: BANDAI_RULE_REFERENCE }

  it("extracts effective date, skips TOC lines, and joins wrapped lines", () => {
    expect(rules.effectiveDate).toBe("8/28/2026")
    expect(rules.chapters.map((chapter) => `${chapter.id}:${chapter.title}`)).toEqual([
      "1:Game Overview",
      "2:Card Information",
      "10:Keyword Effects and Keywords",
    ])
    expect(rules.chapters[1].sections[0]).toMatchObject({ id: "2-13", title: "Rarity" })
    expect(rules.chapters[0].sections[0].rules[0]).toEqual({
      id: "1-1-1",
      text: "Fundamentally, this game is intended to be played by two players, head-to-head.",
      examples: [],
    })
  })

  it("supports hyphenated rule numbers, grouping, and search", () => {
    expect(normalizeRuleNumber("1-2-1-1-1")).toBe("1-2-1-1-1")
    expect(findRules(rules, "1-2-1-1-1")?.rules.map((rule) => rule.id)).toEqual([
      "1-2-1",
      "1-2-1-1",
      "1-2-1-1-1",
      "1-2-1-1-2",
    ])
    const hit = searchRules(rules, "1-2-1-1-1")[0]
    expect(hit).toMatchObject({
      kind: "rule",
      rule: { id: "1-2-1-1-1" },
    })
  })

  it("builds glossary entries and links keywords including K.O. and On K.O.", () => {
    expect(rules.glossary.map((entry) => entry.term)).toEqual([
      "Rush",
      "Blocker",
      "K.O.",
      "On K.O.",
      "On Your Opponent’s Attack",
      "On Block",
    ])
    expect(rules.glossary.find((entry) => entry.term === "On Block")?.ruleId).toBe("10-2-15")
    expect(onePieceKeyword(rules, "Blocker")).toMatchObject({ id: "10-1-4" })
    expect(onePieceKeyword(rules, "[On K.O.]")).toMatchObject({ id: "10-2-11" })
    expect(onePieceKeyword(rules, "K.O.")).toMatchObject({ id: "10-2-1" })
    expect(onePieceKeyword(rules, "On Your Opponent's Attack")).toMatchObject({
      id: "10-2-12",
      definition: "[On Your Opponent’s Attack] triggers when the opponent attacks.",
    })
    const label = (result: ReturnType<typeof searchRules>[number]) =>
      result.kind === "term" ? result.entry.term : result.rule.id
    const rushResults = searchRules({ ...rules, references: BANDAI_RULE_REFERENCE }, "Rush")
    expect(rushResults.map(label)).toEqual(["Rush"])
    const onBlockResults = searchRules({ ...rules, references: BANDAI_RULE_REFERENCE }, "On Block")
    expect(onBlockResults[0]).toMatchObject({
      kind: "term",
      entry: { term: "On Block", ruleId: "10-2-15" },
    })
    expect(onBlockResults.filter((result) => result.kind === "rule")).toEqual([])
    const defeatResults = searchRules({ ...rules, references: BANDAI_RULE_REFERENCE }, "defeat")
    expect(defeatResults.filter((result) => result.kind === "rule")).toHaveLength(1)
  })
})

// why: Gundam's PDF lists its TOC without page numbers, so each TOC line is identical to its body heading.
const SAMPLE_GUNDAM_RULES = [
  "Gundam Card Game Comprehensive Rules",
  "Ver. 1.10.0",
  "Updated Oct 16, 2026",
  "Table of Contents",
  "1. Game Overview",
  "13. Keyword Effects and Keywords",
  "1. Game Overview",
  "1-1. Number of Players",
  "1-1-1. Gundam Card Game is a competitive game between two players. Refer to",
  "the multiplayer rules for rules that apply to games conducted with other",
  "player counts.",
  "13. Keyword Effects and Keywords",
  "13-1. Keyword Effects",
  "13-1-1. 【Support】",
  "13-1-1-1. <Support> is a keyword that lets a Unit deal its damage to the",
  "attacking player’s shields.",
].join("\n")

describe("parseBandaiRules (Gundam)", () => {
  const parsed = finish(parseBandaiRules(SAMPLE_GUNDAM_RULES))
  if (!parsed) throw new Error("Expected sample Gundam rules to parse")
  const rules = { ...parsed, references: BANDAI_RULE_REFERENCE }

  it("reads the un-dotted TOC once and the body chapters after it", () => {
    expect(rules.chapters.map((chapter) => `${chapter.id}:${chapter.title}`)).toEqual([
      "1:Game Overview",
      "13:Keyword Effects and Keywords",
    ])
    expect(rules.chapters[0].sections[0].rules[0]).toEqual({
      id: "1-1-1",
      text: "Gundam Card Game is a competitive game between two players. Refer to the multiplayer rules for rules that apply to games conducted with other player counts.",
      examples: [],
    })
    expect(rules.glossary.map((entry) => entry.term)).toEqual(["Support"])
  })
})
