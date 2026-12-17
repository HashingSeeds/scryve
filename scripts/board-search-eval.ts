import { existsSync, readFileSync, writeFileSync } from "node:fs"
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
import { GAME_RULES } from "../src/features/rules/rulesCatalog"
import { finish } from "../src/features/rules/slices"

async function main() {
  const { values } = parseArgs({
    options: {
      implementation: { type: "string" },
      record: { type: "string" },
      cards: { type: "string" },
      rules: { type: "string" },
    },
  })
  const nativeRequire = createRequire(__filename)
  for (const [name, exports] of Object.entries({
    "expo-file-system": { Paths: {} },
    "expo-sqlite": nativeRequire("../test/support/mockExpoSqlite"),
  })) {
    const id = nativeRequire.resolve(name)
    const module = new Module(id)
    module.exports = exports
    nativeRequire.cache[id] = module
  }
  const { catalogDb } = nativeRequire(
    "../src/storage/catalogDb",
  ) as typeof import("../src/storage/catalogDb")
  const implementation = values.implementation ?? path.resolve("src/features/game")
  const { boardCardMatches } = nativeRequire(
    path.join(implementation, "boardCardSearch.ts"),
  ) as typeof import("../src/features/game/boardCardSearch")
  const { boardCardRows, boardRuleRows, selectBoardResults } = nativeRequire(
    path.join(implementation, "boardSearchResults.ts"),
  ) as typeof import("../src/features/game/boardSearchResults")
  const { searchRules, findRules } = nativeRequire(
    values.implementation
      ? path.join(implementation, "comprehensiveRules.ts")
      : "../src/features/rules/comprehensiveRules",
  ) as typeof import("../src/features/rules/comprehensiveRules")

  type CardCase = { query: string; cards: string[] }
  type RuleCase = { query: string; rules: (string | string[])[]; excerpt?: string }
  const cardCases: CardCase[] = JSON.parse(
    readFileSync("scripts/card-search/mtg.real-practice.json", "utf8"),
  )
  const ruleCases: RuleCase[] = JSON.parse(
    readFileSync("scripts/rules-search/mtg.real-practice.json", "utf8"),
  )
  const cache = path.join(tmpdir(), "scryve-card-search-eval/cards.json")
  const cardsText = readFileSync(values.cards ?? cache, "utf8")
  global.gc?.()
  const heapBeforeParse = process.memoryUsage().heapUsed
  const parseStart = performance.now()
  const magic = parseMagicCards(cardsText)
  const parseMs = performance.now() - parseStart
  global.gc?.()
  const parsedHeapMiB = (process.memoryUsage().heapUsed - heapBeforeParse) / 2 ** 20
  const source = GAME_RULES.mtg
  const rulesFile =
    values.rules ?? path.join(tmpdir(), "scryve-rules-search-eval", encodeURIComponent(source.url))
  if (!existsSync(rulesFile)) throw new Error("Run pnpm rules:practice first to cache the rules")
  const rules = finish(source.parse(readFileSync(rulesFile, "utf8")))!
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
  const PREVIEW_CHARS = 180
  const timings: number[] = []
  let resolvedMax = 0
  function replay(query: string, tab: "all" | "cards" | "rules") {
    const start = performance.now()
    const names = tab === "rules" ? [] : catalogDb.searchLocalCards("mtg", textSearchKey(query), 5)
    const effectEnabled = needsMagicText(query, names)
    const matches = boardCardMatches(names, effectEnabled ? magic : undefined, query, 5, (keys) => {
      resolvedMax = Math.max(resolvedMax, keys.length)
      return catalogDb.findLocalCardsByNames("mtg", keys)
    })
    const cardRows = boardCardRows(matches, query)
    const ruleRows =
      tab === "cards" || query.trim().length < 2
        ? []
        : boardRuleRows(rules, searchRules(rules, query, 10), query, source.references)
    const rows = selectBoardResults(query, tab, cardRows, ruleRows)
    timings.push(performance.now() - start)
    return rows
  }
  function relevant(row: BoardSearchRow, entry: CardCase | RuleCase) {
    if ("cards" in entry)
      return row.target?.kind === "card" && entry.cards.includes(row.target.card.name)
    if (row.target?.kind !== "rule" || !row.target.ruleId) return false
    const opened = new Set(findRules(rules, row.target.ruleId)?.rules.map((rule) => rule.id))
    return entry.rules.every((ids) => [ids].flat().some((id) => opened.has(id)))
  }
  const measurements = []
  for (const [kind, cases, tabs] of [
    ["cards", cardCases, ["cards", "all"]],
    ["rules", ruleCases, ["rules", "all"]],
  ] as const) {
    for (const tab of tabs) {
      let first = 0,
        top3 = 0,
        prefixes = 0,
        relevantPrefixes = 0,
        stable = 0,
        readable = 0,
        previewCases = 0
      const paths = []
      for (const entry of cases) {
        const steps = []
        let appeared = false,
          lost = false
        for (let end = 2; end <= entry.query.length; end++) {
          const query = entry.query.slice(0, end)
          if (query.endsWith(" ")) continue
          const rows = replay(query, tab)
          const rank = rows.findIndex((row) => relevant(row, entry))
          const hit = rank >= 0 && rank < 3
          prefixes++
          if (hit) relevantPrefixes++
          if (appeared && !hit) lost = true
          appeared ||= hit
          steps.push({ query, rank: rank + 1, shown: rows.map((row) => row.title) })
        }
        if (appeared && !lost) stable++
        const rows = replay(entry.query, tab)
        const rank = rows.findIndex((row) => relevant(row, entry))
        if (rank === 0) first++
        if (rank >= 0 && rank < 3) top3++
        if ("excerpt" in entry && entry.excerpt) {
          previewCases++
          if (
            rows
              .slice(0, 3)
              .some(
                (row) =>
                  relevant(row, entry) &&
                  (row.detailSegments?.map((part) => part.text).join("") ?? row.detail ?? "")
                    .slice(0, PREVIEW_CHARS)
                    .includes(entry.excerpt!),
              )
          )
            readable++
        }
        paths.push({
          query: entry.query,
          steps,
          preview: rows.map((row) => ({
            key: row.key,
            text: (row.detailSegments?.map((part) => part.text).join("") ?? row.detail ?? "").slice(
              0,
              PREVIEW_CHARS,
            ),
          })),
        })
      }
      const result = {
        kind,
        tab,
        cases: cases.length,
        first,
        top3,
        relevantPrefixes,
        prefixes,
        stable,
        readable,
        previewCases,
        paths,
      }
      measurements.push(result)
      console.log(
        `${kind}/${tab}: first ${first}/${cases.length}, top3 ${top3}/${cases.length}, relevant prefixes ${relevantPrefixes}/${prefixes}, stays after first top3 ${stable}/${cases.length}${previewCases ? `, clause within ${PREVIEW_CHARS} chars ${readable}/${previewCases}` : ""}`,
      )
    }
  }
  const sorted = timings.toSorted((a, b) => a - b)
  const perf = {
    calls: timings.length,
    p50Ms: sorted[Math.floor(sorted.length * 0.5)],
    p95Ms: sorted[Math.floor(sorted.length * 0.95)],
    resolvedMax,
    parseMs,
    parsedHeapMiB,
    explicitGc: Boolean(global.gc),
    heapMiB: process.memoryUsage().heapUsed / 2 ** 20,
    cardCount: cards.length,
  }
  console.log(JSON.stringify(perf))
  console.log(
    `Node replay using ${MAGIC_DATASET_URL}; no deck/settings/ruling fixtures. Warm query timing includes SQL, retrieval, excerpts and row selection; excludes React, native bridge, network and cold loading. Character budget is a text approximation, not native line-clipping proof.`,
  )
  if (values.record) writeFileSync(values.record, JSON.stringify({ measurements, perf }, null, 2))
}
void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
