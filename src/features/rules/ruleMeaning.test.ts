import type { ComprehensiveRules, RuleSearchResult } from "./comprehensiveRules"
import {
  rankByMeaning,
  readRuleVectors,
  ruleStatements,
  searchesByMeaning,
  statementHash,
} from "./ruleMeaning"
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
const axis = (at: number) => Array.from({ length: 384 }, (_, i) => (i === at ? 127 : 0))

function vectorFile(rows: { text: string; vector: number[] }[]) {
  const hashes = Int32Array.from([rows.length, ...rows.map(({ text }) => statementHash(text))])
  const bytes = new Uint8Array(hashes.byteLength + rows.length * 384)
  bytes.set(new Uint8Array(hashes.buffer))
  bytes.set(
    new Uint8Array(Int8Array.from(rows.flatMap(({ vector }) => vector)).buffer),
    hashes.byteLength,
  )
  return bytes.buffer
}

const opened = (found: RuleSearchResult) =>
  found.kind === "rule" ? found.rule.id.replace(/[a-z]$/, "") : undefined
const ids = (results: RuleSearchResult[]) =>
  results.map((found) => (found.kind === "rule" ? found.rule.id : found.entry.term))

describe("rules search by meaning", () => {
  const file = vectorFile(
    ruleStatements(rules).map(({ rule: { id }, text }, at) => ({
      text: id === "702.9a" ? "wording from an older release" : text,
      vector: axis(at),
    })),
  )
  const vectors = finish(readRuleVectors(rules, file))

  it("skips title-only rules and rules whose wording changed", () => {
    expect(vectors.rules.map(({ id }) => id)).toEqual(["702.2a", "702.9b"])
  })

  it("puts the closest rule first and lists each screen once", () => {
    const search = axis(2).map((value) => value / 127)
    const ranked = finish(
      rankByMeaning(vectors, search, [result("702.2a"), result("702.9a")], opened),
    )
    expect(ids(ranked)).toEqual(["702.9a", "702.2a"])
  })

  it("keeps the word order when nothing is closer", () => {
    const ranked = finish(
      rankByMeaning(vectors, axis(300), [result("702.9a"), result("702.2a")], opened),
    )
    expect(ids(ranked)).toEqual(["702.9a", "702.2a"])
  })

  it("leaves rule numbers and whole glossary terms alone", () => {
    const term: RuleSearchResult = { kind: "term", entry: { term: "Ward", text: "" } }
    expect(searchesByMeaning("702.9b", [])).toBe(false)
    expect(searchesByMeaning("ward", [term])).toBe(false)
    expect(searchesByMeaning("does ward stop it", [term])).toBe(true)
  })

  it("splits text the way the model was trained on", () => {
    expect(ruleTokens("Zoë's 2/2?", 14)).toEqual(ruleTokens("zoe ' s 2 / 2 ?", 14))
    expect(ruleTokens("flying", 5)).toHaveLength(5)
    expect(ruleTokens("a ".repeat(90))).toHaveLength(32)
  })
})
