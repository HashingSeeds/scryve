import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { parseArgs } from "node:util"

import {
  excerptSegments,
  findRules,
  ruleContext,
  RULE_PREVIEW_CHARS,
  rulePreviewText,
  ruleReferences,
  searchRules,
  type ComprehensiveRules,
  type RuleSearchResult,
} from "../src/features/rules/comprehensiveRules"
import {
  GAME_RULES,
  type RemoteTextRules,
  type TextRules,
} from "../src/features/rules/rulesCatalog"
import { finish } from "../src/features/rules/slices"

type Source = "app" | "web" | "written"
type Case = {
  query: string
  rules: (string | string[])[]
  source: Source
  url?: string
  asked?: string
  excerpt?: string
}

// why: nobody tunes search against the held-out cases, so their score shows whether a change helps questions it never saw. Reading them to fix a miss turns them into practice cases.
// why: a player types two or three words and starts over the moment the list is empty or wrong, so the typing cases (held-out questions cut to what a player types, written without seeing results) are scored at every keystroke, and their floor counts searches that survive the whole way.
// why: search runs on every keystroke, so typed sets also count how many multi-word queries already have the answer in the top 3 once the second word's first three letters are in.
// why: the typing practice cases are practice questions cut the same way by other models, so search can be tuned for typing without spending the held-out typing cases.
// why: the held-out questions come from forums where people go after they're stuck, so the easy cases (everyday questions from search autocomplete, also never tuned on) show whether common lookups still work.
const SETS = {
  "practice": { file: "", typed: false, tuned: true },
  "heldout": { file: ".heldout", typed: false, tuned: false },
  "easy": { file: ".easy", typed: false, tuned: false },
  "typing practice": { file: ".typing-practice", typed: true, tuned: true },
  "typing": { file: ".typing", typed: true, tuned: false },
}
type CaseSet = keyof typeof SETS
const FLOOR = {
  mtg: { "practice": 431, "heldout": 100, "easy": 206, "typing practice": 276, "typing": 114 },
  fab: { "practice": 62, "heldout": 22, "easy": 55, "typing practice": 44, "typing": 24 },
} satisfies Record<string, Record<CaseSet, number>>
type System = keyof typeof FLOOR
const P95_BUDGET_MS = 10
const TOP = 3
const CACHE_HOURS = 12

const { values } = parseArgs({
  options: {
    "misses": { type: "boolean", default: false },
    "typing": { type: "boolean", default: false },
    "observe": { type: "boolean", default: false },
    "fail-on-regression": { type: "boolean", default: false },
    "system": { type: "string" },
    "cases": { type: "string" },
    "record": { type: "string" },
    "against": { type: "string" },
  },
})
const before: Record<string, string[]> = values.against
  ? JSON.parse(readFileSync(values.against, "utf8"))
  : {}
const answered: Record<string, string[]> = {}

async function rulesText(source: RemoteTextRules) {
  const dir = path.join(tmpdir(), "scryve-rules-search-eval")
  const file = path.join(dir, encodeURIComponent(source.url))
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_HOURS * 3_600_000)
    return readFileSync(file, "utf8")
  const response = await fetch(source.url)
  if (!response.ok) throw new Error(`${source.url} answered ${response.status}`)
  const text = await response.text()
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, text)
  return text
}

function screenOpenedBy(rules: ComprehensiveRules, source: TextRules, result: RuleSearchResult) {
  const id =
    result.kind === "rule"
      ? result.rule.id
      : ruleReferences(result.entry.text, source.references).find(
          (part) => typeof part !== "string",
        )?.id
  return new Set(id ? (findRules(rules, id)?.rules.map((rule) => rule.id) ?? []) : [])
}

function rankOf(screens: Set<string>[], wanted: Case["rules"]) {
  const ranks = wanted.map((answer) =>
    screens.findIndex((screen) => [answer].flat().some((id) => screen.has(id))),
  )
  return ranks.includes(-1) ? -1 : Math.max(...ranks)
}

function instantQuery(query: string) {
  const parts = query.trim().split(/\s+/)
  if (parts.length < 2) return undefined
  return `${parts[0]} ${parts[1].slice(0, 3)}`
}

function survivesTyping(
  rules: ComprehensiveRules,
  source: TextRules,
  { query, rules: wanted }: Case,
) {
  const typed = query.trim()
  for (let end = 1; end <= typed.length; end++)
    if (searchRules(rules, typed.slice(0, end), 1).length === 0) return false
  const words = typed.split(/\s+/)
  return words.every((_, at) => {
    const shown = searchRules(rules, words.slice(0, at + 1).join(" "), TOP)
    return (
      rankOf(
        shown.map((result) => screenOpenedBy(rules, source, result)),
        wanted,
      ) >= 0
    )
  })
}

function percentile(sorted: number[], p: number) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function percent(count: number, total: number) {
  return `${count}/${total} (${total ? Math.round((count / total) * 100) : 0}%)`
}

function lengthOf(query: string) {
  const count = query.trim().split(/\s+/).length
  return count <= 2 ? "1-2 words" : count <= 4 ? "3-4 words" : "5+ words"
}

function evaluate(
  system: System,
  set: CaseSet,
  file: string,
  source: RemoteTextRules,
  rules: ComprehensiveRules,
) {
  const cases: Case[] = JSON.parse(readFileSync(file, "utf8"))
  const typed = SETS[set].typed || Boolean(values.cases && values.typing)
  const problems: string[] = []
  const seen = new Set<string>()
  for (const [at, { query, rules: wanted }] of cases.entries()) {
    const key = query.trim().toLowerCase()
    const named = SETS[set].tuned ? `"${query}"` : `case ${at + 1}`
    if (seen.has(key)) problems.push(`${named} repeats an earlier query`)
    seen.add(key)
    for (const id of wanted.flat())
      if (!findRules(rules, id)?.rules.some((rule) => rule.id === id))
        problems.push(`${named} names ${id}, which is not a rule in ${source.url}`)
  }
  const phrased = new Set<string>()
  for (const [id, said] of Object.entries(rules.phrasings ?? {})) {
    if (!findRules(rules, id)?.rules.some((rule) => rule.id === id))
      problems.push(`phrasings name ${id}, which is not a rule in ${source.url}`)
    for (const phrase of said) phrased.add(phrase.trim().toLowerCase())
  }

  const timings: number[] = []
  const groups = new Map<string, { passed: number; total: number }>()
  const hits: string[] = []
  const misses: string[] = []
  let passed = 0
  let survived = 0
  let early = 0
  let multiWord = 0
  let inTop = 0
  let empty = 0
  let previews = 0
  let readable = 0
  const copied = { passed: 0, total: 0 }
  for (const entry of cases) {
    let results: RuleSearchResult[] = []
    let fastest = Infinity
    for (let run = 0; run < 3; run++) {
      const start = performance.now()
      results = searchRules(rules, entry.query)
      fastest = Math.min(fastest, performance.now() - start)
    }
    timings.push(fastest)
    const screens = results.map((result) => screenOpenedBy(rules, source, result))
    const rank = rankOf(screens, entry.rules)
    const { excerpt } = entry
    if (excerpt) {
      previews++
      const shows = results.slice(0, TOP).some((result, at) => {
        if (result.kind !== "rule" || rankOf([screens[at]], entry.rules) < 0) return false
        const context = ruleContext(rules, result.rule.id)
        const preview = excerptSegments(
          rulePreviewText(context?.group ?? [result.rule], result.rule),
          result.matched,
          result.partial,
        )
          .map((segment) => segment.text)
          .join("")
        const start = preview.indexOf(excerpt)
        return start >= 0 && start + excerpt.length <= RULE_PREVIEW_CHARS
      })
      if (shows) readable++
      else if (values.observe)
        misses.push(
          `  preview: ${entry.query} lacks "${excerpt}" within first ${RULE_PREVIEW_CHARS} emitted chars of top ${TOP}`,
        )
      else
        problems.push(
          `"${entry.query}" shows no top ${TOP} preview with "${excerpt}" within its first ${RULE_PREVIEW_CHARS} characters`,
        )
    }
    const hit = rank >= 0 && rank < entry.rules.length
    for (const group of [entry.source, lengthOf(entry.query)]) {
      const tally = groups.get(group) ?? { passed: 0, total: 0 }
      groups.set(group, { passed: tally.passed + (hit ? 1 : 0), total: tally.total + 1 })
    }
    const survives = typed && survivesTyping(rules, source, entry)
    if (survives) survived++
    const instant = typed ? instantQuery(entry.query) : undefined
    if (instant) {
      multiWord++
      const shown = searchRules(rules, instant, TOP)
      if (
        rankOf(
          shown.map((result) => screenOpenedBy(rules, source, result)),
          entry.rules,
        ) >= 0
      )
        early++
    }
    if (hit) passed++
    if (typed ? survives : hit) hits.push(entry.query)
    if (rank >= 0 && rank < TOP) inTop++
    if (results.length === 0) empty++
    if (phrased.has(entry.query.trim().toLowerCase())) {
      copied.total++
      if (hit) copied.passed++
    }
    if (!(typed ? survives : hit)) {
      const got = results
        .slice(0, 3)
        .map((result) => (result.kind === "rule" ? result.rule.id : `"${result.entry.term}"`))
      misses.push(
        `  ${entry.query} → ${entry.rules.map((answer) => [answer].flat().join("|")).join(" + ")}  got ${got.length ? got.join(", ") : "nothing"}${rank >= 0 ? ` (#${rank + 1})` : ""}`,
      )
    }
  }

  const sorted = timings.toSorted((a, b) => a - b)
  const p95 = percentile(sorted, 0.95)
  console.log(
    `${system} ${set}: ${cases.length} cases · first ${percent(passed, cases.length)}${typed ? ` · survives typing ${percent(survived, cases.length)} · 3 letters into word 2 ${percent(early, multiWord)}` : ""} · top ${TOP} ${percent(inTop, cases.length)} · no results ${empty} · p50 ${percentile(sorted, 0.5).toFixed(2)}ms p95 ${p95.toFixed(2)}ms`,
  )
  console.log(
    `  ${[...groups].map(([name, tally]) => `${name} ${percent(tally.passed, tally.total)}`).join(" · ")}${copied.total ? ` · same as a shipped phrasing ${percent(copied.passed, copied.total)}` : ""}`,
  )
  if (previews)
    console.log(
      `  answer within the first ${RULE_PREVIEW_CHARS} emitted preview characters, top ${TOP} (text only): ${percent(readable, previews)}`,
    )
  const key = `${system} ${set}`
  answered[key] = hits
  if (before[key]) {
    const was = new Set(before[key])
    const now = new Set(hits)
    const lost = before[key].filter((query) => !now.has(query))
    console.log(
      `  against ${values.against}: gained ${hits.filter((query) => !was.has(query)).length} · lost ${lost.length}`,
    )
    if (SETS[set].tuned) for (const query of lost) console.log(`  lost: ${query}`)
    if (values["fail-on-regression"] && lost.length > 0)
      problems.push(`regressed ${lost.length} case(s) against ${values.against}`)
  }
  if (values.misses && SETS[set].tuned) console.log(misses.join("\n"))
  const scored = typed ? survived : passed
  if (!values.cases && scored < FLOOR[system][set])
    problems.push(`scored ${scored}, below the floor of ${FLOOR[system][set]}`)
  if (p95 > P95_BUDGET_MS) problems.push(`p95 ${p95.toFixed(2)}ms is over ${P95_BUDGET_MS}ms`)
  for (const problem of problems) console.log(`  fail: ${problem}`)
  return problems.length === 0
}

async function main() {
  if (values.cases && !values.system) throw new Error("--cases needs --system")
  if (values.system && !(values.system in FLOOR))
    throw new Error(`--system is one of ${Object.keys(FLOOR).join(", ")}`)
  const systems = (Object.keys(FLOOR) as System[]).filter(
    (system) => !values.system || values.system === system,
  )
  let ok = true
  for (const system of systems) {
    const source = GAME_RULES[system]
    const rules = finish(source.parse(await rulesText(source)))
    if (!rules) throw new Error(`${system}: the downloaded rules no longer parse`)
    const sets = (Object.keys(SETS) as CaseSet[]).filter(
      (set) => !values.cases || set === "practice",
    )
    for (const set of sets) {
      const file =
        values.cases ?? path.join(__dirname, "rules-search", `${system}${SETS[set].file}.json`)
      ok = evaluate(system, set, file, source, rules) && ok
    }
  }
  if (values.record) writeFileSync(values.record, JSON.stringify(answered))
  if (!ok) process.exitCode = 1
}

void main()
