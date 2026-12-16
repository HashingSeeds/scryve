import { searchCardRulings } from "@/features/rules/cardRulings"
import { searchRules, type ComprehensiveRules } from "@/features/rules/comprehensiveRules"

// why: the ~4K-token on-device window needs room left for the question and the answer, so the grounded context is capped in characters (~4 chars/token).
export const DEFAULT_CONTEXT_BUDGET = 9_000
const RULING_SLICE = 600
const RULE_CITATION = /\b\d{3}\.\d{1,3}[a-z]?\b/g

export type AssistantMessage = { role: "system" | "user"; content: string }

export type GroundedContext = {
  ruleIds: string[]
  contextBlock: string
}

export const ASSISTANT_SYSTEM_PROMPT =
  "You answer Magic: the Gathering rules questions using only the reference rules and card rulings provided. " +
  "Answer briefly and directly, citing the rule numbers (like 404.3) that support the answer. " +
  "If the reference does not settle the question, say so instead of guessing."

export function gatherContext({
  rules,
  game = "mtg",
  question,
  budgetChars = DEFAULT_CONTEXT_BUDGET,
  ruleLimit = 12,
  rulingLimit = 3,
}: {
  rules: ComprehensiveRules
  game?: string
  question: string
  budgetChars?: number
  ruleLimit?: number
  rulingLimit?: number
}): GroundedContext {
  const lines: string[] = []
  const ruleIds: string[] = []
  let used = 0
  const push = (line: string) => {
    if (used + line.length > budgetChars) return false
    lines.push(line)
    used += line.length + 2
    return true
  }
  for (const result of searchRules(rules, question, ruleLimit)) {
    if (result.kind === "rule") {
      if (push(`${result.rule.id} ${result.rule.text}`)) ruleIds.push(result.rule.id)
      else break
    } else if (!push(`${result.entry.term}: ${result.entry.text}`)) break
  }
  for (const hit of searchCardRulings(game, question, { limit: rulingLimit })) {
    if (!push(`${hit.card.name}: ${hit.previewText.slice(0, RULING_SLICE)}`)) break
  }
  return { ruleIds, contextBlock: lines.join("\n\n") }
}

export function assistantMessages({
  question,
  context,
}: {
  question: string
  context: GroundedContext
}): readonly AssistantMessage[] {
  return [
    { role: "system", content: ASSISTANT_SYSTEM_PROMPT },
    { role: "user", content: `Reference:\n\n${context.contextBlock}\n\nQuestion: ${question}` },
  ]
}

export type RulesAnswer = {
  answer: string
  ruleIds: string[]
  citations: string[]
  latencyMs: number
}

export async function answerRulesQuestion({
  rules,
  question,
  searchQuery,
  game,
  budgetChars,
  complete,
}: {
  rules: ComprehensiveRules
  question: string
  /** why: BM25 ranks player-typed keyword forms far better than natural sentences, so callers condense the question to search terms. */
  searchQuery?: string
  game?: string
  budgetChars?: number
  complete: (messages: readonly AssistantMessage[]) => Promise<string>
}): Promise<RulesAnswer> {
  const context = gatherContext({
    rules,
    question: searchQuery ?? question,
    ...(game ? { game } : {}),
    ...(budgetChars !== undefined ? { budgetChars } : {}),
  })
  const started = Date.now()
  const answer = await complete(assistantMessages({ question, context }))
  return {
    answer,
    ruleIds: context.ruleIds,
    citations: [...answer.matchAll(RULE_CITATION)].map((match) => match[0]),
    latencyMs: Date.now() - started,
  }
}

export type HeldoutQuery = { query: string; rules: string[]; asked?: string }

/** why: an expected rule counts as covered by the base rule itself or by its single-letter subrule. */
export function citedRuleMatches(expected: string, cited: string): boolean {
  if (expected === cited) return true
  const [base, sub] = expected.length === cited.length + 1 ? [cited, expected] : [expected, cited]
  return base.length + 1 === sub.length && sub.startsWith(base) && /[a-z]/.test(sub.at(-1) ?? "")
}

export type HeldoutEvalRow = {
  query: string
  expected: string[]
  ruleIds: string[]
  retrievalHit: boolean
  answer: string
  cited: boolean
  latencyMs: number
  error?: string
}

export async function runHeldoutEval({
  queries,
  ask,
}: {
  queries: readonly HeldoutQuery[]
  ask: (question: string, searchQuery?: string) => Promise<RulesAnswer>
}): Promise<HeldoutEvalRow[]> {
  const rows: HeldoutEvalRow[] = []
  for (const query of queries) {
    let answer: RulesAnswer
    try {
      answer = await ask(query.asked ?? query.query, query.query)
    } catch (failure) {
      // why: Apple FM refuses some prompts with a safety error, so one refusal must not abort the whole run.
      rows.push({
        query: query.query,
        expected: query.rules,
        ruleIds: [],
        retrievalHit: false,
        answer: "",
        cited: false,
        latencyMs: 0,
        error: failure instanceof Error ? failure.message : String(failure),
      })
      continue
    }
    const covered = (candidate: string) =>
      query.rules.some((expected) => citedRuleMatches(expected, candidate))
    rows.push({
      query: query.query,
      expected: query.rules,
      ruleIds: answer.ruleIds,
      retrievalHit: answer.ruleIds.some(covered),
      answer: answer.answer,
      cited: answer.citations.some(covered),
      latencyMs: answer.latencyMs,
    })
  }
  return rows
}
