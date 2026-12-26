import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { parseArgs } from "node:util"

import {
  loadMagicCards,
  loadRules,
  openedId,
  rankOf,
  type RuleCase,
  screenOpenedBy,
  taggedCards,
} from "./corpus"
import { mean, pairedChange, percentile, rankScores, TOP } from "./metrics"
import { CARD_STRATEGIES, RULE_STRATEGIES } from "./strategies"
import type { RuleSearchResult } from "../../src/features/rules/comprehensiveRules"

const DEPTH = 50
const FIRST_SCREEN = 10
const SYSTEMS = ["mtg", "fab"] as const
type System = (typeof SYSTEMS)[number]

const RULE_SETS = [
  { name: "practice", file: "", typed: false, sealed: false },
  { name: "typing practice", file: ".typing-practice", typed: true, sealed: false },
  { name: "heldout", file: ".heldout", typed: false, sealed: true },
  { name: "easy", file: ".easy", typed: false, sealed: true },
  { name: "typing", file: ".typing", typed: true, sealed: true },
]

type Verdict = { yes: string[]; no: string[] }
type Judgments = Partial<Record<System, Record<string, Verdict>>>
const JUDGMENTS = path.join(__dirname, "../rules-search/judgments.sealed.json")

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    strategies: { type: "string" },
    against: { type: "string", default: "current" },
    sealed: { type: "boolean", default: false },
    misses: { type: "boolean", default: false },
    dir: { type: "string" },
    sample: { type: "string" },
  },
})

type Scores = Record<string, number[]>
type Run = { name: string; scores: Scores; note: string }

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"))
}

const readRuleCases = (system: System, file: string) =>
  readJson<RuleCase[]>(path.join(__dirname, "../rules-search", `${system}${file}.json`))

const readJudgments = (): Judgments => (existsSync(JUDGMENTS) ? readJson(JUDGMENTS) : {})

function chosen<S>(all: Record<string, S>) {
  const names = values.strategies?.split(",") ?? Object.keys(all)
  return [...new Set([values.against, ...names])].map((name) => {
    const strategy = all[name]
    if (!strategy) throw new Error(`No strategy "${name}". Have ${Object.keys(all).join(", ")}`)
    return { name, strategy }
  })
}

const points = (value: number) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}`

function report(title: string, count: number, runs: Run[], clusters?: string[]) {
  const [base] = runs
  if (!base) return
  console.log(`\n${title}: ${count} cases`)
  for (const run of runs) {
    const cells = Object.entries(run.scores).map(([metric, scores]) => {
      const share = `${metric} ${(mean(scores) * 100).toFixed(1)}`
      if (run === base) return share
      const { change, low, high, verdict } = pairedChange(base.scores[metric], scores, clusters)
      return `${share} (${points(change)} [${points(low)}, ${points(high)}] ${verdict})`
    })
    console.log(`  ${run.name}\n    ${cells.join(" · ")}\n    ${run.note}`)
  }
}

const costNote = (timings: number[], buildMs: number, shippedBytes = 0) =>
  `p50 ${percentile(timings, 0.5).toFixed(2)}ms p95 ${percentile(timings, 0.95).toFixed(2)}ms · build ${buildMs.toFixed(0)}ms · ships ${(shippedBytes / 1024).toFixed(0)} KB`

async function timed<T>(run: () => T | Promise<T>) {
  const start = performance.now()
  const value = await run()
  return { value, ms: performance.now() - start }
}

function screenKey(screen: ReadonlySet<string>, opened: string | undefined) {
  return opened === undefined || screen.has(opened) ? [...screen][0] : undefined
}

async function ruleSystems() {
  return Promise.all(
    SYSTEMS.map(async (system) => {
      const { source, rules } = await loadRules(system)
      const show = (results: readonly RuleSearchResult[]) =>
        results.map((result) => {
          const screen = screenOpenedBy(rules, source, result)
          return { screen, key: screenKey(screen, openedId(source, result)) }
        })
      const built = await Promise.all(
        chosen(RULE_STRATEGIES).map(async ({ name, strategy }) => {
          const { value: searcher, ms } = await timed(() => strategy.build(rules))
          // why: some strategies finish their index on the first search, which belongs to the build.
          const warm = await timed(() => searcher.search("attack", 1))
          return { name, searcher, buildMs: ms + warm.ms }
        }),
      )
      return { system, rules, show, built }
    }),
  )
}

type Shown = { screen: ReadonlySet<string>; key?: string }[]

function rankAmong(shown: Shown, entry: RuleCase, verdict: Verdict | undefined) {
  const rank = rankOf(
    shown.map(({ screen }) => screen),
    entry.rules,
  )
  const needed = shown
    .slice(0, rank + 1)
    .every(({ screen }) => entry.rules.flat().some((id) => screen.has(id)))
  // why: a question needing two rules cannot show both first, so it counts as first when nothing else comes before the last of them.
  const labelled = rank < 0 ? Infinity : needed ? 0 : rank
  const accepted = shown.findIndex(({ key }) => key !== undefined && verdict?.yes.includes(key))
  const best = Math.min(labelled, accepted < 0 ? Infinity : accepted)
  return best === Infinity ? -1 : best
}

const answersAlone = (screen: ReadonlySet<string>, entry: RuleCase) =>
  rankOf([screen], entry.rules) === 0

async function benchRules() {
  const judgments = readJudgments()
  const systems = await ruleSystems()
  const pooled = new Map<string, Scores>()
  let pooledCases = 0
  for (const { system, show, built } of systems)
    for (const set of RULE_SETS.filter(({ sealed }) => sealed === values.sealed)) {
      const cases = readRuleCases(system, set.file)
      const pools = set.sealed && !set.typed
      if (pools) pooledCases += cases.length
      const runs: Run[] = []
      for (const { name, searcher, buildMs } of built) {
        const timings: number[] = []
        const ranks: number[] = []
        const typing: number[] = []
        const misses: string[] = []
        let unjudged = 0
        for (const entry of cases) {
          const verdict = judgments[system]?.[entry.query]
          const { value, ms } = await timed(() => searcher.search(entry.query, DEPTH))
          timings.push(ms)
          const shown = show(value)
          const rank = rankAmong(shown, entry, verdict)
          ranks.push(rank)
          for (const { screen, key } of shown.slice(0, TOP))
            if (key && !answersAlone(screen, entry) && !verdict?.no.includes(key))
              if (!verdict?.yes.includes(key)) unjudged++
          if (rank < 0 || rank >= TOP)
            misses.push(
              `      ${entry.query} → ${entry.rules.flat().join("|")}  got ${shown
                .slice(0, TOP)
                .map(({ key }) => key ?? "glossary")
                .join(", ")}${rank < 0 ? "" : ` (#${rank + 1})`}`,
            )
          if (!set.typed) continue
          const hits: number[] = []
          for (let end = 2; end <= entry.query.length; end++) {
            const typed = entry.query.slice(0, end)
            if (typed.endsWith(" ")) continue
            const early = rankAmong(show(await searcher.search(typed, TOP)), entry, verdict)
            hits.push(early >= 0 ? 1 : 0)
          }
          typing.push(mean(hits))
        }
        const scores: Scores = rankScores(ranks)
        if (set.typed) scores.keystrokes = typing
        const all = pooled.get(name) ?? {}
        if (pools) {
          for (const [metric, list] of Object.entries(scores))
            all[metric] = [...(all[metric] ?? []), ...list]
          pooled.set(name, all)
        }
        const cost = costNote(timings, buildMs, searcher.shippedBytes)
        runs.push({ name, scores, note: `${cost} · unjudged in top ${TOP} ${unjudged}` })
        if (values.misses && !set.sealed) console.log([`\n  ${name} misses`, ...misses].join("\n"))
      }
      report(
        `${system} ${set.name}`,
        cases.length,
        runs,
        cases.map(({ url, query }) => url ?? query),
      )
    }
  if (pooledCases)
    report(
      "all sealed questions",
      pooledCases,
      [...pooled].map(([name, scores]) => ({ name, scores, note: "heldout and easy, both games" })),
    )
}

async function benchCards() {
  const corpus = await loadMagicCards()
  const split = values.sealed ? "sealed" : "practice"
  const directory = path.join(__dirname, "../card-search")
  const groups = readJson<{ tag: string; queries: string[] }[]>(
    path.join(directory, `mtg.functions.${split}.json`),
  )
  const functions: { query: string; tag: string; does: ReadonlySet<string> }[] = []
  for (const { tag, queries } of groups) {
    const tagged = await taggedCards(tag)
    const does = new Set([...tagged].filter((name) => corpus.magicCards.byName.has(name)))
    functions.push(...queries.map((query) => ({ query, tag, does })))
  }
  type NameCase = { query: string; cards: string[] }
  const names = values.sealed ? [] : readJson<NameCase[]>(path.join(directory, "mtg.json"))
  const functionRuns: Run[] = []
  const nameRuns: Run[] = []
  for (const { name, strategy } of chosen(CARD_STRATEGIES)) {
    const { value: searcher, ms: buildMs } = await timed(() => strategy.build(corpus))
    const search = async (query: string, timings: number[]) => {
      const { value, ms } = await timed(() => searcher.search(query, DEPTH))
      timings.push(ms)
      return value
    }
    const functionTimings: number[] = []
    const scores: Scores = { first: [], [`precision${FIRST_SCREEN}`]: [], staples: [] }
    const misses: string[] = []
    for (const { query, does } of functions) {
      const shown = await search(query, functionTimings)
      const right = shown.slice(0, FIRST_SCREEN).filter((card) => does.has(card)).length
      scores.first.push(shown[0] !== undefined && does.has(shown[0]) ? 1 : 0)
      scores[`precision${FIRST_SCREEN}`].push(right / FIRST_SCREEN)
      const staples = Array.from(
        corpus.magicCards.byPopularity,
        (at) => corpus.magicCards.cards[at].name,
      )
        .filter((card) => does.has(card))
        .slice(0, FIRST_SCREEN)
      scores.staples.push(mean(staples.map((card) => (shown.includes(card) ? 1 : 0))))
      if (right < FIRST_SCREEN / 2)
        misses.push(`      ${query}  ${right}/${FIRST_SCREEN}  got ${shown.slice(0, 5).join(", ")}`)
    }
    const note = (timings: number[]) => costNote(timings, buildMs, searcher.shippedBytes)
    functionRuns.push({ name, scores, note: note(functionTimings) })
    if (values.misses && !values.sealed) console.log([`\n  ${name} misses`, ...misses].join("\n"))
    const nameTimings: number[] = []
    const ranks: number[] = []
    for (const { query, cards } of names)
      ranks.push((await search(query, nameTimings)).findIndex((card) => cards.includes(card)))
    if (names.length) nameRuns.push({ name, scores: rankScores(ranks), note: note(nameTimings) })
  }
  report(
    `cards by what they do, ${split}`,
    functions.length,
    functionRuns,
    functions.map(({ tag }) => tag),
  )
  report("cards by name", names.length, nameRuns)
}

type PoolItem = { id: string; query: string; asked?: string; rule: string }
type PoolKey = {
  id: string
  system: System
  query: string
  key: string
  kind: "found" | "label" | "distractor"
}

function poolDirectory() {
  if (!values.dir) throw new Error("--dir names the folder that holds the pool")
  return values.dir
}

// why: a label names the one rule someone picked, so a strategy that finds another right rule scores as wrong. This gathers every unlabelled top result, mixed with known answers and random rules, for a judge who cannot tell which is which.
async function writePool() {
  const judgments = readJudgments()
  const items: { item: Omit<PoolItem, "id">; key: Omit<PoolKey, "id"> }[] = []
  const limit = values.sample ? Number(values.sample) : Infinity
  for (const { system, rules, show, built } of await ruleSystems()) {
    const everyRule = rules.chapters.flatMap(({ sections }) =>
      sections.flatMap((section) => section.rules),
    )
    const byId = new Map(everyRule.map((rule) => [rule.id, rule]))
    const cases = RULE_SETS.filter(({ sealed, typed }) => sealed && !typed).flatMap(({ file }) =>
      readRuleCases(system, file),
    )
    const step = Math.max(1, cases.length / limit)
    const picked = cases.filter((_, at) => Math.floor(at / step) !== Math.floor((at - 1) / step))
    for (const [at, entry] of picked.entries()) {
      const verdict = judgments[system]?.[entry.query]
      const add = (screen: ReadonlySet<string>, kind: PoolKey["kind"]) => {
        const [key] = screen
        if (!key) return
        const text = [...screen].map((id) => `${id} ${byId.get(id)?.text ?? ""}`).join("\n")
        items.push({
          item: { query: entry.query, asked: entry.asked, rule: text },
          key: { system, query: entry.query, key, kind },
        })
      }
      const found = new Map<string, ReadonlySet<string>>()
      for (const { searcher } of built)
        for (const { screen, key } of show(await searcher.search(entry.query, TOP)))
          if (key && !answersAlone(screen, entry)) found.set(key, screen)
      for (const [key, screen] of found)
        if (!verdict?.yes.includes(key) && !verdict?.no.includes(key)) add(screen, "found")
      const opens = (id: string) => show([{ kind: "rule", rule: byId.get(id) ?? everyRule[0] }])[0]
      if (at % 4 === 0 && entry.rules.length === 1)
        add(opens([entry.rules[0]].flat()[0]).screen, "label")
      if (at % 4 === 2) {
        const { screen, key } = opens(everyRule[(at * 7919) % everyRule.length].id)
        if (key && !found.has(key) && !answersAlone(screen, entry)) add(screen, "distractor")
      }
    }
  }
  const numbered = items
    .map((each) => ({
      ...each,
      id: createHash("sha256")
        .update([each.key.system, each.item.query, each.item.rule].join("\n"))
        .digest("hex")
        .slice(0, 12),
    }))
    .sort((a, b) => a.item.query.localeCompare(b.item.query) || a.id.localeCompare(b.id))
  const directory = poolDirectory()
  mkdirSync(directory, { recursive: true })
  const lines = numbered.map(({ id, item }) => JSON.stringify({ id, ...item }))
  writeFileSync(path.join(directory, "pool.jsonl"), `${lines.join("\n")}\n`)
  writeFileSync(
    path.join(directory, "key.json"),
    JSON.stringify(numbered.map(({ id, key }) => ({ id, ...key }))),
  )
  console.log(`${numbered.length} pairs in ${directory}/pool.jsonl. Give a judge only that file.`)
}

function mergeVerdicts() {
  const directory = poolDirectory()
  const answers = readJson<Record<string, unknown>>(path.join(directory, "verdicts.json"))
  const keys = readJson<PoolKey[]>(path.join(directory, "key.json"))
  const tally = { found: [0, 0], label: [0, 0], distractor: [0, 0] }
  const judgments = readJudgments()
  for (const { id, system, query, key, kind } of keys) {
    const answer = answers[id]
    if (typeof answer !== "boolean") throw new Error(`verdicts.json needs true or false for ${id}`)
    tally[kind][answer ? 0 : 1]++
    if (kind !== "found") continue
    const verdict = ((judgments[system] ??= {})[query] ??= { yes: [], no: [] })
    verdict[answer ? "yes" : "no"].push(key)
  }
  for (const [kind, [yes, no]] of Object.entries(tally))
    console.log(`${kind}: ${yes} of ${yes + no} judged to answer the question`)
  // why: a judge who rejects known answers or accepts random rules would bend every later score.
  const [labelYes, labelNo] = tally.label
  const [randomYes, randomNo] = tally.distractor
  if (labelYes + labelNo === 0 || randomYes + randomNo === 0) {
    console.log("fail: the pool has no known answers or no random rules; use a larger --sample")
    process.exitCode = 1
    return
  }
  if (labelYes < 0.8 * (labelYes + labelNo) || randomYes > 0.05 * (randomYes + randomNo)) {
    console.log("fail: the judge missed too many known answers or accepted random rules; not saved")
    process.exitCode = 1
    return
  }
  writeFileSync(JUDGMENTS, `${JSON.stringify(judgments, null, 1)}\n`)
}

const COMMANDS: Record<string, () => void | Promise<void>> = {
  rules: benchRules,
  cards: benchCards,
  pool: writePool,
  judged: mergeVerdicts,
}
const command = COMMANDS[positionals[0] ?? ""]
if (!command) throw new Error(`Usage: pnpm search:bench <${Object.keys(COMMANDS).join("|")}>`)
void command()
