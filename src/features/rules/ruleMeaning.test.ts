import type { ComprehensiveRules, RuleSearchResult } from "./comprehensiveRules"
import { rankByMeaning, rulesByHash, searchesByMeaning, statementHash } from "./ruleMeaning"
import { ruleTokens } from "./ruleTokens"
import { finish } from "./slices"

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
            rule("702.2", "Deathtouch"),
            rule("702.2a", "Deathtouch is a static ability."),
            rule("702.9", "Flying"),
            rule("702.9a", "Flying is an evasion ability."),
            rule("702.9b", "Creatures with flying can be blocked only by flying or reach."),
          ],
        },
      ],
    },
  ],
  glossary: [],
  notice: [],
}
const result = (id: string): RuleSearchResult => ({
  kind: "rule",
  rule: rules.chapters[0].sections[0].rules.find((candidate) => candidate.id === id)!,
})
const opened = (found: RuleSearchResult) =>
  found.kind === "rule" ? found.rule.id.replace(/[a-z]$/, "") : undefined
const ids = (results: RuleSearchResult[]) =>
  results.map((found) => (found.kind === "rule" ? found.rule.id : found.entry.term))

describe("rules search by meaning", () => {
  const byHash = finish(rulesByHash(rules))
  const hashOf = (id: string) => [...byHash].find(([, rule]) => rule.id === id)![0]

  it("skips title-only rules", () => {
    expect([...byHash.values()].map(({ id }) => id)).toEqual(["702.2a", "702.9a", "702.9b"])
  })

  it("puts the closest rule first, lists each screen once and ignores outdated wording", () => {
    const outdated = statementHash("wording from an older release")
    const nearest = [
      outdated,
      240,
      hashOf("702.9b"),
      230,
      hashOf("702.9a"),
      220,
      hashOf("702.2a"),
      60,
    ]
    const ranked = rankByMeaning(byHash, nearest, [result("702.2a"), result("702.9a")], opened)
    expect(ids(ranked)).toEqual(["702.9a", "702.2a"])
  })

  it("keeps the word order when nothing is closer", () => {
    const ranked = rankByMeaning(byHash, [], [result("702.9a"), result("702.2a")], opened)
    expect(ids(ranked)).toEqual(["702.9a", "702.2a"])
  })

  it("keeps every glossary term when several cite the same rule", () => {
    const term = (name: string): RuleSearchResult => ({
      kind: "term",
      entry: { term: name, text: "" },
    })
    const ranked = rankByMeaning(
      byHash,
      [hashOf("702.9a"), 220],
      [term("Flying"), term("Evasion")],
      () => "702.9",
    )
    expect(ids(ranked)).toEqual(["Flying", "Evasion"])
  })

  it("leaves rule numbers and whole glossary terms alone", () => {
    const term: RuleSearchResult = { kind: "term", entry: { term: "Ward", text: "" } }
    expect(searchesByMeaning("702.9b", [])).toBe(false)
    expect(searchesByMeaning("ward", [term])).toBe(false)
    const variants: RuleSearchResult = {
      kind: "term",
      entry: { term: "Kicker, Kicked", text: "" },
    }
    expect(searchesByMeaning("kicked", [variants])).toBe(false)
    expect(searchesByMeaning("Kicker, Kicked", [variants])).toBe(false)
    expect(searchesByMeaning("does ward stop it", [term])).toBe(true)
  })

  it("splits text the way the model was trained on", () => {
    expect(ruleTokens("Zoë's 2/2?", 14)).toEqual(ruleTokens("zoe ' s 2 / 2 ?", 14))
    expect(ruleTokens("flying", 5)).toHaveLength(5)
    expect(ruleTokens("a ".repeat(90))).toHaveLength(32)
  })
})
