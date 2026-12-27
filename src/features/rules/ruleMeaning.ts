import {
  isHeadingOnlyRule,
  normalizeRuleNumber,
  openedScreen,
  type ComprehensiveRules,
  type Rule,
  type RuleSearchResult,
} from "./comprehensiveRules"
import type { Sliced } from "./slices"

const SCALE = 254
export const NEAREST_STATEMENTS = 100
// why: tuned on the practice searches. Higher lets word matches override meaning; the list keeps today's order where meaning is close to a tie.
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

/** why: a rule number or a glossary term typed in full names exactly what it wants, so meaning must not move it. */
export function searchesByMeaning(query: string, byWords: readonly RuleSearchResult[]) {
  const needle = query.trim().toLowerCase()
  const [first] = byWords
  if (first?.kind === "term" && first.entry.term.toLowerCase() === needle) return false
  return needle.length > 2 && !normalizeRuleNumber(needle)
}

/** why: `nearest` alternates a statement's hash and its score, closest first, as the native module returns it. */
export function rankByMeaning(
  rules: RulesByHash,
  nearest: readonly number[],
  byWords: readonly RuleSearchResult[],
  opened: (result: RuleSearchResult) => string | undefined,
) {
  const screens = new Map<string, { result: RuleSearchResult; score: number }>()
  for (let at = 0; at < nearest.length; at += 2) {
    const rule = rules.get(nearest[at])
    if (!rule) continue
    const screen = openedScreen(rule.id)
    if (!screens.has(screen))
      screens.set(screen, { result: { kind: "rule", rule }, score: nearest[at + 1] / SCALE })
  }
  const floor = (nearest.at(-1) ?? 0) / SCALE - UNSEEN_GAP
  for (const [at, result] of byWords.entries()) {
    const bonus = WORD_WEIGHT / (WORD_OFFSET + at)
    const screen = opened(result)
    const near = screen === undefined ? undefined : screens.get(screen)
    if (near) {
      near.score += bonus
      near.result = result
    } else screens.set(screen ?? `term ${at}`, { result, score: floor + bonus })
  }
  return [...screens.values()].sort((a, b) => b.score - a.score).map(({ result }) => result)
}
