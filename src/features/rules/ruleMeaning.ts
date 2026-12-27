import {
  isHeadingOnlyRule,
  normalizeRuleNumber,
  openedScreen,
  type ComprehensiveRules,
  type Rule,
  type RuleSearchResult,
} from "./comprehensiveRules"
import { glossaryTerms, normalizeApostrophes } from "./keywords"
import type { Sliced } from "./slices"

const SCALE = 254
export const NEAREST_STATEMENTS = 100
const WORD_WEIGHT = 0.3
const WORD_OFFSET = 5
const UNSEEN_GAP = 0.05

/** why: the model was trained on this exact wording, and the vector files are keyed by it. A rule whose text changed finds no vector and keeps its word-matching place until the files are rebuilt. */
export function* ruleStatements(rules: ComprehensiveRules) {
  for (const section of rules.chapters.flatMap((chapter) => chapter.sections)) {
    const texts = new Map(section.rules.map((rule) => [rule.id, rule.text]))
    for (const rule of section.rules) {
      if (isHeadingOnlyRule(rule)) continue
      const parent = texts.get(openedScreen(rule.id))
      const lead = parent && parent !== rule.text ? `${parent.slice(0, 200)} / ` : ""
      yield { rule, text: `${section.title}: ${lead}${rule.text.slice(0, 700)}` }
    }
  }
}

export function statementHash(text: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash | 0
}

export type RulesByHash = ReadonlyMap<number, Rule>

export function* rulesByHash(rules: ComprehensiveRules): Sliced<RulesByHash> {
  const found = new Map<number, Rule>()
  for (const { rule, text } of ruleStatements(rules)) {
    found.set(statementHash(text), rule)
    yield
  }
  return found
}

export function searchesByMeaning(query: string, byWords: readonly RuleSearchResult[]) {
  const needle = normalizeApostrophes(query.trim().toLowerCase())
  const [first] = byWords
  if (first?.kind === "term") {
    const heading = normalizeApostrophes(first.entry.term.toLowerCase())
    if ([heading, ...glossaryTerms(heading)].includes(needle)) return false
  }
  return needle.length > 2 && !normalizeRuleNumber(needle)
}

export function rankByMeaning(
  rules: RulesByHash,
  nearest: readonly number[],
  byWords: readonly RuleSearchResult[],
  opened: (result: RuleSearchResult) => string | undefined,
) {
  const closest = new Map<string, { rule: Rule; score: number }>()
  for (let at = 0; at < nearest.length; at += 2) {
    const rule = rules.get(nearest[at])
    if (!rule) continue
    const screen = openedScreen(rule.id)
    if (!closest.has(screen)) closest.set(screen, { rule, score: nearest[at + 1] / SCALE })
  }
  const floor = (nearest.at(-1) ?? 0) / SCALE - UNSEEN_GAP
  const ranked = byWords.map((result, at) => {
    const screen = opened(result) ?? ""
    return {
      result,
      screen,
      score: (closest.get(screen)?.score ?? floor) + WORD_WEIGHT / (WORD_OFFSET + at),
    }
  })
  const listed = new Set(ranked.map(({ screen }) => screen))
  for (const [screen, { rule, score }] of closest)
    if (!listed.has(screen)) ranked.push({ result: { kind: "rule", rule }, screen, score })
  return ranked.sort((a, b) => b.score - a.score).map(({ result }) => result)
}
