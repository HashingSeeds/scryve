import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { createRequire, Module } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { parseArgs } from "node:util"

import { type LocalCard } from "../convex/lib/localCards"
import { MAGIC_DATASET_URL, textSearchKey } from "../convex/lib/magicDataset"
import { parseMagicCards } from "../src/features/decks/localMagicSearch"
import { needsMagicText } from "../src/features/game/boardCardSearch"
import type { BoardSearchRow } from "../src/features/game/boardSearchRows"
import {
  findRules,
  normalizeRuleNumber,
  RULE_PREVIEW_CHARS,
  searchRules,
  type ComprehensiveRules,
} from "../src/features/rules/comprehensiveRules"
import { GAME_RULES } from "../src/features/rules/rulesCatalog"
import { finish } from "../src/features/rules/slices"

export type CardPracticeCase = { query: string; cards: string[]; source?: string }
export type RulePracticeCase = {
  query: string
  rules: (string | string[])[]
  source?: string
  excerpt?: string
}
export type BoardPracticeTab = "all" | "cards" | "rules"

export type PrefixStep = {
  query: string
  rank: number
  shown: string[]
}

export type ExcerptEvidence = {
  matchedKey: string | null
  emittedText: string | null
  hasTextExcerpt?: boolean
  expectedClause?: string
  clauseInWindow?: boolean
}

export type BoardCaseResult = {
  query: string
  finalRank: number
  isFirst: boolean
  inTop3: boolean
  shown: string[]
  prefixSurvival: {
    relevantPrefixes: number
    totalPrefixes: number
    firstTop3Query: string | null
    staysAfterFirstTop3: boolean
    droppedAfterFirst: string[]
    steps: PrefixStep[]
  }
  excerpt: ExcerptEvidence
}

export type BoardSuiteResult = {
  id: string
  kind: "cards" | "rules"
  tab: BoardPracticeTab
  summary: {
    cases: number
    first: number
    top3: number
    relevantPrefixes: number
    totalPrefixes: number
    staysAfterFirstTop3: number
    previewCases: number
    clauseInWindow: number
  }
  cases: BoardCaseResult[]
}

export type BoardPracticeReport = {
  previewChars: number
  suites: BoardSuiteResult[]
}

export type BoardRegression = {
  suite: string
  query: string
  dimension: "finalRank" | "prefixSurvival" | "excerpt"
  detail: string
}

const TOP = 3
const CACHE_HOURS = 12

async function cachedFile(dirName: string, fileName: string, url: string) {
  const dir = path.join(tmpdir(), dirName)
  const file = path.join(dir, fileName)
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_HOURS * 3_600_000)
    return readFileSync(file, "utf8")
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const text = await response.text()
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, text)
  return text
}

export function rowEmittedText(row: BoardSearchRow): string {
  return row.detailSegments?.map((segment) => segment.text).join("") ?? row.detail ?? ""
}

export function evaluateBoardCase(
  entry: CardPracticeCase | RulePracticeCase,
  tab: BoardPracticeTab,
  replay: (query: string, tab: BoardPracticeTab) => BoardSearchRow[],
  isRelevant: (row: BoardSearchRow, entry: CardPracticeCase | RulePracticeCase) => boolean,
): BoardCaseResult {
  const steps: PrefixStep[] = []
  let relevantPrefixes = 0
  let firstTop3Query: string | null = null
  const droppedAfterFirst: string[] = []

  for (let end = 2; end <= entry.query.length; end++) {
    const prefix = entry.query.slice(0, end)
    if (prefix.endsWith(" ")) continue
    const rows = replay(prefix, tab)
    const index = rows.findIndex((row) => isRelevant(row, entry))
    const rank = index >= 0 ? index + 1 : 0
    const hit = rank >= 1 && rank <= TOP
    if (hit) relevantPrefixes++
    if (firstTop3Query && !hit) droppedAfterFirst.push(prefix)
    if (!firstTop3Query && hit) firstTop3Query = prefix
    steps.push({ query: prefix, rank, shown: rows.map((row) => row.title) })
  }

  const finalRows = replay(entry.query, tab)
  const finalIndex = finalRows.findIndex((row) => isRelevant(row, entry))
  const finalRank = finalIndex >= 0 ? finalIndex + 1 : 0
  const top3Match = finalRows.slice(0, TOP).find((row) => isRelevant(row, entry))

  let excerpt: ExcerptEvidence
  if ("excerpt" in entry && entry.excerpt) {
    const clause = entry.excerpt
    const matchingTop3 = finalRows.slice(0, TOP).filter((row) => isRelevant(row, entry))
    const clauseRow = matchingTop3.find((row) => {
      const text = rowEmittedText(row)
      const start = text.indexOf(clause)
      return start >= 0 && start + clause.length <= RULE_PREVIEW_CHARS
    })
    const chosen = clauseRow ?? top3Match
    excerpt = {
      matchedKey: chosen?.key ?? null,
      emittedText: chosen ? rowEmittedText(chosen).slice(0, RULE_PREVIEW_CHARS) : null,
      expectedClause: clause,
      clauseInWindow: Boolean(clauseRow),
    }
  } else if ("cards" in entry) {
    excerpt = {
      matchedKey: top3Match?.key ?? null,
      emittedText: top3Match ? rowEmittedText(top3Match).slice(0, RULE_PREVIEW_CHARS) : null,
      hasTextExcerpt: top3Match ? top3Match.detailLines === 2 : false,
    }
  } else {
    excerpt = {
      matchedKey: top3Match?.key ?? null,
      emittedText: top3Match ? rowEmittedText(top3Match).slice(0, RULE_PREVIEW_CHARS) : null,
    }
  }

  return {
    query: entry.query,
    finalRank,
    isFirst: finalRank === 1,
    inTop3: finalRank >= 1 && finalRank <= TOP,
    shown: finalRows.map((row) => row.title),
    prefixSurvival: {
      relevantPrefixes,
      totalPrefixes: steps.length,
      firstTop3Query,
      staysAfterFirstTop3: Boolean(firstTop3Query) && droppedAfterFirst.length === 0,
      droppedAfterFirst,
      steps,
    },
    excerpt,
  }
}

export function summarizeBoardSuite(
  kind: "cards" | "rules",
  tab: BoardPracticeTab,
  cases: BoardCaseResult[],
): BoardSuiteResult {
  let first = 0
  let top3 = 0
  let relevantPrefixes = 0
  let totalPrefixes = 0
  let staysAfterFirstTop3 = 0
  let previewCases = 0
  let clauseInWindow = 0

  for (const item of cases) {
    if (item.isFirst) first++
    if (item.inTop3) top3++
    relevantPrefixes += item.prefixSurvival.relevantPrefixes
    totalPrefixes += item.prefixSurvival.totalPrefixes
    if (item.prefixSurvival.staysAfterFirstTop3) staysAfterFirstTop3++
    if (item.excerpt.expectedClause) {
      previewCases++
      if (item.excerpt.clauseInWindow) clauseInWindow++
    }
  }

  return {
    id: `${kind}/${tab}`,
    kind,
    tab,
    summary: {
      cases: cases.length,
      first,
      top3,
      relevantPrefixes,
      totalPrefixes,
      staysAfterFirstTop3,
      previewCases,
      clauseInWindow,
    },
    cases,
  }
}

export function filterBoardReport(
  report: BoardPracticeReport,
  caseFilter: string | undefined,
): BoardPracticeReport {
  if (!caseFilter) return report
  const needle = caseFilter.trim().toLowerCase()
  if (!needle) return report
  return {
    ...report,
    suites: report.suites
      .map((suite) => ({
        ...suite,
        cases: suite.cases.filter((item) => item.query.toLowerCase().includes(needle)),
      }))
      .filter((suite) => suite.cases.length > 0),
  }
}

export function compareBoardReports(
  baseline: BoardPracticeReport,
  current: BoardPracticeReport,
): { regressions: BoardRegression[]; improvements: BoardRegression[]; compared: number } {
  const regressions: BoardRegression[] = []
  const improvements: BoardRegression[] = []
  const currentSuites = new Map(current.suites.map((suite) => [suite.id, suite]))
  let compared = 0

  for (const baseSuite of baseline.suites) {
    const nowSuite = currentSuites.get(baseSuite.id)
    if (!nowSuite) {
      regressions.push({
        suite: baseSuite.id,
        query: "*",
        dimension: "finalRank",
        detail: "suite missing from current run",
      })
      continue
    }
    const nowCases = new Map(nowSuite.cases.map((item) => [item.query, item]))

    for (const baseCase of baseSuite.cases) {
      const nowCase = nowCases.get(baseCase.query)
      if (!nowCase) {
        regressions.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "finalRank",
          detail: "case missing from current run",
        })
        continue
      }
      compared++

      const baseRank = baseCase.finalRank || Infinity
      const nowRank = nowCase.finalRank || Infinity
      if (baseCase.inTop3 && nowRank > baseRank) {
        regressions.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "finalRank",
          detail: nowCase.inTop3
            ? `ranked worse in top ${TOP} (#${baseCase.finalRank} -> #${nowCase.finalRank})`
            : `dropped out of top ${TOP} (#${baseCase.finalRank} -> ${nowCase.finalRank ? `#${nowCase.finalRank}` : "miss"})`,
        })
      } else if (nowCase.inTop3 && nowRank < baseRank) {
        improvements.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "finalRank",
          detail: `improved (${baseCase.finalRank ? `#${baseCase.finalRank}` : "miss"} -> #${nowCase.finalRank})`,
        })
      }

      if (
        baseCase.prefixSurvival.staysAfterFirstTop3 &&
        !nowCase.prefixSurvival.staysAfterFirstTop3
      ) {
        regressions.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "prefixSurvival",
          detail: `lost prefix stability (dropped on: ${nowCase.prefixSurvival.droppedAfterFirst.join(", ") || "never reached top 3"})`,
        })
      } else if (
        nowCase.prefixSurvival.relevantPrefixes < baseCase.prefixSurvival.relevantPrefixes
      ) {
        regressions.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "prefixSurvival",
          detail: `fewer top-${TOP} prefixes (${baseCase.prefixSurvival.relevantPrefixes}/${baseCase.prefixSurvival.totalPrefixes} -> ${nowCase.prefixSurvival.relevantPrefixes}/${nowCase.prefixSurvival.totalPrefixes})`,
        })
      } else if (
        (!baseCase.prefixSurvival.staysAfterFirstTop3 &&
          nowCase.prefixSurvival.staysAfterFirstTop3) ||
        nowCase.prefixSurvival.relevantPrefixes > baseCase.prefixSurvival.relevantPrefixes
      ) {
        improvements.push({
          suite: baseSuite.id,
          query: baseCase.query,
          dimension: "prefixSurvival",
          detail: `prefixes ${baseCase.prefixSurvival.relevantPrefixes}/${baseCase.prefixSurvival.totalPrefixes} -> ${nowCase.prefixSurvival.relevantPrefixes}/${nowCase.prefixSurvival.totalPrefixes}`,
        })
      }

      if (baseCase.excerpt.expectedClause) {
        if (nowCase.excerpt.expectedClause !== baseCase.excerpt.expectedClause) {
          regressions.push({
            suite: baseSuite.id,
            query: baseCase.query,
            dimension: "excerpt",
            detail: `expected clause changed ("${baseCase.excerpt.expectedClause}" -> ${nowCase.excerpt.expectedClause ? `"${nowCase.excerpt.expectedClause}"` : "none"})`,
          })
        } else if (baseCase.excerpt.clauseInWindow && !nowCase.excerpt.clauseInWindow) {
          regressions.push({
            suite: baseSuite.id,
            query: baseCase.query,
            dimension: "excerpt",
            detail: `lost clause "${baseCase.excerpt.expectedClause}" within first ${current.previewChars} emitted chars`,
          })
        } else if (!baseCase.excerpt.clauseInWindow && nowCase.excerpt.clauseInWindow) {
          improvements.push({
            suite: baseSuite.id,
            query: baseCase.query,
            dimension: "excerpt",
            detail: `gained clause "${baseCase.excerpt.expectedClause}" within first ${current.previewChars} emitted chars`,
          })
        }
      } else if (baseCase.excerpt.hasTextExcerpt !== undefined) {
        if (baseCase.excerpt.hasTextExcerpt && !nowCase.excerpt.hasTextExcerpt) {
          regressions.push({
            suite: baseSuite.id,
            query: baseCase.query,
            dimension: "excerpt",
            detail: "lost card text excerpt (fell back to type line or miss)",
          })
        } else if (!baseCase.excerpt.hasTextExcerpt && nowCase.excerpt.hasTextExcerpt) {
          improvements.push({
            suite: baseSuite.id,
            query: baseCase.query,
            dimension: "excerpt",
            detail: "gained card text excerpt",
          })
        }
      }
    }
  }

  if (compared === 0) {
    regressions.push({
      suite: "*",
      query: "*",
      dimension: "finalRank",
      detail: "no overlapping baseline cases to compare",
    })
  }

  return { regressions, improvements, compared }
}

function isRowRelevant(
  rules: ComprehensiveRules,
  row: BoardSearchRow,
  entry: CardPracticeCase | RulePracticeCase,
) {
  if ("cards" in entry)
    return row.target?.kind === "card" && entry.cards.includes(row.target.card.name)
  if (row.target?.kind !== "rule" || !row.target.ruleId) return false
  const opened = new Set(findRules(rules, row.target.ruleId)?.rules.map((rule) => rule.id))
  return entry.rules.every((ids) => [ids].flat().some((id) => opened.has(id)))
}

async function main() {
  const { values } = parseArgs({
    options: {
      "cards": { type: "string" },
      "rules": { type: "string" },
      "card-cases": { type: "string" },
      "rule-cases": { type: "string" },
      "case": { type: "string" },
      "misses": { type: "boolean", default: false },
      "details": { type: "boolean", default: false },
      "record": { type: "string" },
      "against": { type: "string" },
      "fail-on-regression": { type: "boolean", default: false },
    },
  })

  const nativeRequire = createRequire(__filename)
  for (const [name, exports] of Object.entries({
    "expo-file-system": { Paths: {} },
    "expo-sqlite": nativeRequire("../test/support/mockExpoSqlite"),
    "../src/i18n/translate": { translate: (key: string) => key },
  })) {
    const id = nativeRequire.resolve(name)
    const mod = new Module(id)
    mod.exports = exports
    nativeRequire.cache[id] = mod
  }

  const { catalogDb } = nativeRequire(
    "../src/storage/catalogDb",
  ) as typeof import("../src/storage/catalogDb")
  const { boardCardMatches, boardCardRows } = nativeRequire(
    "../src/features/game/boardCardSearch",
  ) as typeof import("../src/features/game/boardCardSearch")
  const { boardRuleRows, boardSearchRows } = nativeRequire(
    "../src/features/game/boardSearchRows",
  ) as typeof import("../src/features/game/boardSearchRows")

  const cardCasesPath = values["card-cases"] ?? "scripts/card-search/mtg.real-practice.json"
  const ruleCasesPath = values["rule-cases"] ?? "scripts/rules-search/mtg.real-practice.json"
  const caseFilter = values.case?.trim().toLowerCase()
  const filterCase = <T extends { query: string }>(list: T[]) =>
    caseFilter ? list.filter((item) => item.query.toLowerCase().includes(caseFilter)) : list

  const cardCases = filterCase(
    JSON.parse(readFileSync(cardCasesPath, "utf8")) as CardPracticeCase[],
  )
  const ruleCases = filterCase(
    JSON.parse(readFileSync(ruleCasesPath, "utf8")) as RulePracticeCase[],
  )
  if (cardCases.length === 0 && ruleCases.length === 0)
    throw new Error(
      caseFilter ? `No cases matched --case "${values.case}"` : "No practice cases loaded",
    )

  const cardsText = values.cards
    ? readFileSync(values.cards, "utf8")
    : await cachedFile("scryve-card-search-eval", "cards.json", MAGIC_DATASET_URL)
  const magic = parseMagicCards(cardsText)

  const source = GAME_RULES.mtg
  const rulesText = values.rules
    ? readFileSync(values.rules, "utf8")
    : await cachedFile("scryve-rules-search-eval", encodeURIComponent(source.url), source.url)
  const rules = finish(source.parse(rulesText))
  if (!rules) throw new Error("MTG rules failed to parse")

  const cards: LocalCard[] = magic.cards.map((card) => ({
    cardId: card.oracleId ?? card.scryfallId,
    name: card.name,
    rank: card.edhrecRank,
    typeLine: card.typeLine,
  }))
  await catalogDb.replaceLocalCardsAsync(
    "mtg",
    cards.map((card) => ({
      cardId: card.cardId,
      nameKey: textSearchKey(card.name),
      rank: card.rank,
      json: JSON.stringify(card),
    })),
    "practice",
  )

  const timings: number[] = []
  function replay(query: string, tab: BoardPracticeTab): BoardSearchRow[] {
    const start = performance.now()
    const trimmed = query.trim()
    const key = textSearchKey(query)
    const ruleNumber = normalizeRuleNumber(trimmed.toLowerCase())
    const names =
      tab === "rules" || key.length < 2 || ruleNumber
        ? []
        : catalogDb.searchLocalCards("mtg", key, 5)
    const cardQuery = tab === "rules" ? "" : trimmed
    const effectEnabled = Boolean(cardQuery) && needsMagicText(cardQuery, names)
    const matches = boardCardMatches(
      names,
      effectEnabled ? magic : undefined,
      cardQuery,
      5,
      (keys) => catalogDb.findLocalCardsByNames("mtg", keys),
    )
    const cardRows = boardCardRows(matches, query)
    const ruleRows =
      tab === "cards" || trimmed.length < 2
        ? []
        : boardRuleRows(rules!, searchRules(rules!, query, 10), query, source.references)
    const rows = boardSearchRows({
      query,
      tab,
      cards: cardRows,
      rules: ruleRows,
      decks: [],
      screens: [],
      settings: [],
      scan: false,
      collection: false,
    })
    timings.push(performance.now() - start)
    return rows
  }

  const suites: BoardSuiteResult[] = []
  for (const [kind, cases, tabs] of [
    ["cards", cardCases, ["cards", "all"]],
    ["rules", ruleCases, ["rules", "all"]],
  ] as const) {
    if (cases.length === 0) continue
    for (const tab of tabs) {
      const evaluated = cases.map((entry) =>
        evaluateBoardCase(entry, tab, replay, (row, item) => isRowRelevant(rules, row, item)),
      )
      const suite = summarizeBoardSuite(kind, tab, evaluated)
      suites.push(suite)
      const { summary } = suite
      console.log(
        `${suite.id}: final #1 ${summary.first}/${summary.cases} · top${TOP} ${summary.top3}/${summary.cases} | prefixes ${summary.relevantPrefixes}/${summary.totalPrefixes} · stays ${summary.staysAfterFirstTop3}/${summary.cases}${summary.previewCases ? ` | emitted clause <=${RULE_PREVIEW_CHARS} chars ${summary.clauseInWindow}/${summary.previewCases}` : ""}`,
      )

      if (values.details || values.misses) {
        for (const item of evaluated) {
          const hasMiss =
            !item.inTop3 ||
            !item.prefixSurvival.staysAfterFirstTop3 ||
            (item.excerpt.expectedClause !== undefined && !item.excerpt.clauseInWindow)
          if (!values.details && !hasMiss) continue
          const rankLabel = item.finalRank ? `#${item.finalRank}` : "miss"
          const dropNote = item.prefixSurvival.droppedAfterFirst.length
            ? ` dropped=[${item.prefixSurvival.droppedAfterFirst.join(", ")}]`
            : ""
          const excerptNote = item.excerpt.expectedClause
            ? ` clause=${item.excerpt.clauseInWindow ? "ok" : "miss"}(${item.excerpt.matchedKey ?? "none"})`
            : item.excerpt.matchedKey
              ? kind === "cards"
                ? ` source=${item.excerpt.hasTextExcerpt ? "text-excerpt" : "type-line"}(${item.excerpt.matchedKey})`
                : ` source=rule-preview(${item.excerpt.matchedKey})`
              : ""
          console.log(
            `  ${item.query}: final=${rankLabel} firstTop3=${item.prefixSurvival.firstTop3Query ?? "never"} prefixes=${item.prefixSurvival.relevantPrefixes}/${item.prefixSurvival.totalPrefixes}${dropNote}${excerptNote}`,
          )
          if (values.details && item.excerpt.emittedText) {
            console.log(`    emitted: ${JSON.stringify(item.excerpt.emittedText)}`)
          }
        }
      }
    }
  }

  const report: BoardPracticeReport = {
    previewChars: RULE_PREVIEW_CHARS,
    suites,
  }

  if (values.against) {
    const baseline = filterBoardReport(
      JSON.parse(readFileSync(values.against, "utf8")) as BoardPracticeReport,
      caseFilter,
    )
    const { regressions, improvements, compared } = compareBoardReports(baseline, report)
    console.log(
      `against ${values.against}: compared ${compared} · improvements ${improvements.length} · regressions ${regressions.length}`,
    )
    for (const item of improvements)
      console.log(`  improved [${item.suite}/${item.dimension}] ${item.query}: ${item.detail}`)
    for (const item of regressions)
      console.log(`  regressed [${item.suite}/${item.dimension}] ${item.query}: ${item.detail}`)
    if (values["fail-on-regression"] && regressions.length > 0) process.exitCode = 1
  }

  if (values.record) writeFileSync(values.record, JSON.stringify(report, null, 2))

  const sorted = timings.toSorted((a, b) => a - b)
  const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0
  const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0
  console.log(
    `replay: ${timings.length} queries · p50 ${p50.toFixed(2)}ms · p95 ${p95.toFixed(2)}ms · ${cards.length} cards`,
  )
  console.log(
    `approximations: node:sqlite (mockExpoSqlite), stubbed i18n/translate, no rulings/decks/settings/screens. Emitted text (${RULE_PREVIEW_CHARS}-char window) cannot prove native clipping, player understanding, or device performance.`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
