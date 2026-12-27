import {
  isHeadingOnlyRule,
  normalizeRuleNumber,
  openedScreen,
  type ComprehensiveRules,
  type Rule,
  type RuleSearchResult,
} from "./comprehensiveRules"
import type { Sliced } from "./slices"

const DIMENSIONS = 384
const SCALE = 254
const NEAREST = 100
// why: tuned on the practice searches. Higher lets word matches override meaning; the list keeps today's order where meaning is close to a tie.
const WORD_WEIGHT = 0.3
const WORD_OFFSET = 5
const UNSEEN_GAP = 0.05

/** why: the model was trained on this exact wording, and the vector files are keyed by it. A rule whose text changed finds no vector and keeps its word-matching place until the files are rebuilt. */
export function ruleStatements(rules: ComprehensiveRules) {
  return rules.chapters
    .flatMap((chapter) => chapter.sections)
    .flatMap((section) => {
      const texts = new Map(section.rules.map((rule) => [rule.id, rule.text]))
      return section.rules.flatMap((rule) => {
        if (isHeadingOnlyRule(rule)) return []
        const parent = texts.get(openedScreen(rule.id))
        const lead = parent && parent !== rule.text ? `${parent.slice(0, 200)} / ` : ""
        return [{ rule, text: `${section.title}: ${lead}${rule.text.slice(0, 700)}` }]
      })
    })
}

export function statementHash(text: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash | 0
}

export type RuleVectors = { rules: Rule[]; rows: number[]; vectors: Int8Array }

/** why: a file is a count, then one hash per statement, then one 384-byte vector per statement. */
export function* readRuleVectors(
  rules: ComprehensiveRules,
  bytes: ArrayBuffer,
): Sliced<RuleVectors> {
  const [count] = new Int32Array(bytes, 0, 1)
  const rowOf = new Map([...new Int32Array(bytes, 4, count)].map((hash, row) => [hash, row]))
  yield
  const found: RuleVectors = { rules: [], rows: [], vectors: new Int8Array(bytes, 4 + count * 4) }
  for (const { rule, text } of ruleStatements(rules)) {
    const row = rowOf.get(statementHash(text))
    if (row !== undefined) {
      found.rules.push(rule)
      found.rows.push(row)
    }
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

export function* rankByMeaning(
  { rules, rows, vectors }: RuleVectors,
  search: ArrayLike<number>,
  byWords: readonly RuleSearchResult[],
  opened: (result: RuleSearchResult) => string | undefined,
): Sliced<RuleSearchResult[]> {
  const closeness: { rule: Rule; score: number }[] = []
  for (const [at, rule] of rules.entries()) {
    const start = rows[at] * DIMENSIONS
    let score = 0
    for (let i = 0; i < DIMENSIONS; i++) score += vectors[start + i] * search[i]
    closeness.push({ rule, score: score / SCALE })
    yield
  }
  const nearest = closeness.sort((a, b) => b.score - a.score).slice(0, NEAREST)
  const screens = new Map<string, { result: RuleSearchResult; score: number }>()
  for (const { rule, score } of nearest) {
    const screen = openedScreen(rule.id)
    if (!screens.has(screen)) screens.set(screen, { result: { kind: "rule", rule }, score })
  }
  const floor = (nearest.at(-1)?.score ?? 0) - UNSEEN_GAP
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
