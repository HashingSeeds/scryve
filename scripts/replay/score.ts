import { createHash } from "node:crypto"
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { catalogGame } from "./game"
import type { PhotoDecision } from "./match"

export type PhotoTruth = {
  game?: string
  name?: string
  code?: string
  page?: boolean
}
type Truth = Record<string, PhotoTruth>

export type BenchmarkDifficulty = "standard" | "hard"
export type BenchmarkSplit = "practice" | "held-out"
export type BenchmarkLanguage = "en" | "ja" | "zh" | "fr" | "de" | "es" | "it" | "ko" | "pt"

// why: metadata is keyed by photo SHA-256 so no filename reaches the report.
export type PhotoMetadata = {
  difficulty?: string
  split?: string
  group?: string
  language?: string
}
export type BenchmarkMetadata = Record<string, PhotoMetadata>

const DIFFICULTIES: BenchmarkDifficulty[] = ["standard", "hard"]

// why: the report prints the game and language, so unknown values must not pass through as labels.
const CATALOG_GAMES = new Set(["mtg", "pokemon", "ygo", "onepiece", "gundam"])
const LANGUAGES = new Set<BenchmarkLanguage>(["en", "ja", "zh", "fr", "de", "es", "it", "ko", "pt"])

function isSplit(value: string | undefined): value is BenchmarkSplit {
  return value === "practice" || value === "held-out"
}

function isDifficulty(value: string | undefined): value is BenchmarkDifficulty {
  return value === "standard" || value === "hard"
}

function isLanguage(value: string | undefined): value is BenchmarkLanguage {
  return value !== undefined && LANGUAGES.has(value as BenchmarkLanguage)
}

// why: photos of one physical card or session share a group label, so a group in both splits would leak the card into practice.
function assertGroupsStayInOneSplit(metadata: BenchmarkMetadata) {
  const splitsByGroup = new Map<string, Set<BenchmarkSplit>>()
  for (const entry of Object.values(metadata)) {
    const group = entry.group?.trim()
    if (!group || !isSplit(entry.split)) continue
    const splits = splitsByGroup.get(group) ?? new Set<BenchmarkSplit>()
    splits.add(entry.split)
    splitsByGroup.set(group, splits)
  }
  for (const splits of splitsByGroup.values()) {
    if (splits.size > 1) throw new Error("a capture group spans the practice and held-out splits")
  }
}

// why: the printing truth compares against the resolved collector number only, so an opaque printing id cannot override a mismatched code.
const codeMatches = (decision: PhotoDecision, expected: PhotoTruth) =>
  !expected.code ||
  decision.collectorNumber?.trim().toLowerCase() === expected.code.trim().toLowerCase()

function sha256(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function filesOf(dir: string) {
  return readdirSync(dir)
    .filter((name) => /\.(jpe?g|png)$/i.test(name))
    .sort()
}

type Bucket = {
  accepted: number
  wrongAccept: number
  candidateVoteEligible: number
  candidateBlocked: number
  candidateNoRead: number
  noDetection: number
  rejected: number
  wrongGameUndetected: number
  wrongGameVoteEligible: number
  wrongPrinting: number
  wouldAddWrongPrinting: number
  unscored: number
  pageAccepts: number
  missingCatalog: number
}

function bucketKey() {
  return {
    accepted: 0,
    wrongAccept: 0,
    candidateVoteEligible: 0,
    candidateBlocked: 0,
    candidateNoRead: 0,
    noDetection: 0,
    rejected: 0,
    wrongGameUndetected: 0,
    wrongGameVoteEligible: 0,
    wrongPrinting: 0,
    wouldAddWrongPrinting: 0,
    unscored: 0,
    pageAccepts: 0,
    missingCatalog: 0,
  }
}

export function summarize(
  decisions: PhotoDecision[],
  truth?: Truth,
  shaToFile?: Map<string, string>,
) {
  const bySha = new Map<string, PhotoDecision[]>()
  for (const decision of decisions) {
    const list = bySha.get(decision.image) ?? []
    list.push(decision)
    bySha.set(decision.image, list)
  }
  const perGame = new Map<string, Bucket>()
  const detail = {
    wrongAccepts: [] as {
      image: string
      profile: string
      name?: string
      printingId?: string
      why: string
    }[],
    wrongPrintings: [] as {
      image: string
      profile: string
      name?: string
      printingId?: string
      truth?: string
    }[],
    missingCoverage: [] as { image: string; profile: string; detail?: string }[],
    pages: [] as { image: string; profile: string; decision: string; name?: string }[],
    unscored: [] as { image: string; profile: string; decision: string }[],
    wrongGameVoteEligible: [] as {
      image: string
      profile: string
      name?: string
      printingId?: string
    }[],
    wouldAddWrongPrinting: [] as {
      image: string
      profile: string
      name?: string
      collectorNumber?: string
      truth?: string
    }[],
  }
  for (const [sha, list] of bySha) {
    const file = shaToFile?.get(sha) ?? sha
    const expected = truth?.[sha] ?? truth?.[file]
    for (const decision of list) {
      const game = catalogGame(decision.profile)
      const bucket = perGame.get(game) ?? bucketKey()
      perGame.set(game, bucket)
      if (decision.catalog === "missing") {
        bucket.missingCatalog += 1
        detail.missingCoverage.push({ image: file, profile: game, detail: decision.reason })
        continue
      }
      // why: binder pages hold several cards; single-card decisions on them report separately and never count toward single-card accuracy.
      if (expected?.page) {
        if (decision.decision === "accept") {
          bucket.pageAccepts += 1
          detail.pages.push({
            image: file,
            profile: game,
            decision: decision.decision,
            name: decision.name,
          })
        }
        continue
      }
      const expectedGame = expected?.game
      if (expectedGame && expectedGame !== game) {
        // why: a wrong-game control is scored on what it would do: a vote-eligible read could still add the wrong card, while blocked and no-read outcomes cannot.
        if (decision.decision === "accept") {
          bucket.wrongAccept += 1
          detail.wrongAccepts.push({
            image: file,
            profile: game,
            name: decision.name,
            printingId: decision.printingId,
            why: "accepted a wrong-game photo",
          })
        } else if (decision.decision === "candidate" && decision.vote === "eligible") {
          bucket.wrongGameVoteEligible += 1
          detail.wrongGameVoteEligible.push({
            image: file,
            profile: game,
            name: decision.name,
            printingId: decision.printingId,
          })
        } else if (decision.decision === "no_detection") {
          bucket.wrongGameUndetected += 1
        } else {
          bucket.rejected += 1
        }
        continue
      }
      if (!expected?.name) {
        // why: identity credit requires an independently known printed name; game-only entries cannot distinguish a correct accept from a lucky one.
        bucket.unscored += 1
        detail.unscored.push({ image: file, profile: game, decision: decision.decision })
        continue
      }
      if (decision.decision === "accept") {
        const identityOk = decision.name === expected.name
        if (!identityOk) {
          bucket.wrongAccept += 1
          detail.wrongAccepts.push({
            image: file,
            profile: game,
            name: decision.name,
            printingId: decision.printingId,
            why: "accepted a different card",
          })
        } else if (!codeMatches(decision, expected)) {
          // why: the identity is right but the resolved printing is not the truth's, so the printing scores separately from the accept.
          bucket.wrongPrinting += 1
          detail.wrongPrintings.push({
            image: file,
            profile: game,
            name: decision.name,
            printingId: decision.printingId,
            truth: expected.code,
          })
        } else {
          bucket.accepted += 1
        }
      } else if (decision.decision === "candidate") {
        // why: a candidate without a read is not a vote outcome; blocked and vote-eligible candidates say what a live second frame would do, taken from the vote field rather than the reason string.
        if (decision.vote === "eligible") {
          bucket.candidateVoteEligible += 1
          // why: a vote-eligible name-only read would add the resolved default printing, which can be the wrong printing for the true card; that cost is reported, not claimed. Code-based reads already picked their printing by code, so only name-basis reads with a matching identity count here.
          if (
            decision.basis === "name" &&
            decision.name === expected.name &&
            !codeMatches(decision, expected)
          ) {
            bucket.wouldAddWrongPrinting += 1
            detail.wouldAddWrongPrinting.push({
              image: file,
              profile: game,
              name: decision.name,
              collectorNumber: decision.collectorNumber,
              truth: expected.code,
            })
          }
        } else if (decision.reason?.includes("no name or collector read")) {
          bucket.candidateNoRead += 1
        } else {
          bucket.candidateBlocked += 1
        }
      } else {
        bucket.noDetection += 1
      }
      // why: a read with no printing is catalog coverage, not recognition.
      if (
        decision.decision === "candidate" &&
        decision.reason?.includes("no catalog printing matched")
      ) {
        detail.missingCoverage.push({ image: file, profile: game })
      }
    }
  }
  return { perGame, ...detail, total: bySha.size }
}

type BenchmarkBucket = {
  cases: number
  outlined: number
  outlineKnown: number
  acceptCorrect: number
  acceptWrong: number
  voteEligibleWrong: number
  abstain: number
  printingSupported: number
  printingConfirmedCorrect: number
  printingConfirmedWrong: number
  timedCases: number
  medianMs: number | null
  p95Ms: number | null
}

function benchmarkBucket(): BenchmarkBucket {
  return {
    cases: 0,
    outlined: 0,
    outlineKnown: 0,
    acceptCorrect: 0,
    acceptWrong: 0,
    voteEligibleWrong: 0,
    abstain: 0,
    printingSupported: 0,
    printingConfirmedCorrect: 0,
    printingConfirmedWrong: 0,
    timedCases: 0,
    medianMs: null,
    p95Ms: null,
  }
}

function median(sorted: number[]): number | null {
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(value * 100) / 100
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)
  return Math.round(sorted[Math.max(0, index)] * 100) / 100
}

type UnscoredReason =
  | "no metadata"
  | "unknown split"
  | "unknown group"
  | "unknown difficulty"
  | "unknown language"
  | "unlabeled"
  | "missing catalog"
  | "page"

function unscoredCounts(): Record<UnscoredReason, number> {
  return {
    "no metadata": 0,
    "unknown split": 0,
    "unknown group": 0,
    "unknown difficulty": 0,
    "unknown language": 0,
    "unlabeled": 0,
    "missing catalog": 0,
    "page": 0,
  }
}

// why: labels outside standard/hard or practice/held-out have no split to score, so they stay unscored.
export function summarizeBenchmark(
  decisions: PhotoDecision[],
  truth: Truth | undefined,
  shaToFile: Map<string, string> | undefined,
  metadata: BenchmarkMetadata,
  split: BenchmarkSplit = "practice",
) {
  assertGroupsStayInOneSplit(metadata)
  const bySha = new Map<string, PhotoDecision[]>()
  for (const decision of decisions) {
    const list = bySha.get(decision.image) ?? []
    list.push(decision)
    bySha.set(decision.image, list)
  }
  const rows = new Map<
    string,
    {
      game: string
      language?: BenchmarkLanguage
      difficulty: BenchmarkDifficulty
      bucket: BenchmarkBucket
      durations: number[]
    }
  >()
  const unscored = unscoredCounts()
  for (const [sha, list] of bySha) {
    const file = shaToFile?.get(sha)
    const expected = truth?.[sha] ?? (file ? truth?.[file] : undefined)
    const entry = metadata[sha]
    for (const decision of list) {
      const game = catalogGame(decision.profile)
      if (!CATALOG_GAMES.has(game)) throw new Error("unsupported scan profile")
      if (!entry) {
        unscored["no metadata"] += 1
        continue
      }
      if (!isSplit(entry.split)) {
        unscored["unknown split"] += 1
        continue
      }
      if (entry.split !== split) continue
      if (!entry.group?.trim()) {
        // why: without a capture group there is no way to prove the card or session stayed in one split.
        unscored["unknown group"] += 1
        continue
      }
      if (!isDifficulty(entry.difficulty)) {
        unscored["unknown difficulty"] += 1
        continue
      }
      if (entry.language !== undefined && !isLanguage(entry.language)) {
        unscored["unknown language"] += 1
        continue
      }
      if (!expected) {
        unscored.unlabeled += 1
        continue
      }
      if (expected.page) {
        unscored.page += 1
        continue
      }
      if (decision.catalog === "missing") {
        // why: the matcher emits a placeholder candidate before it checks detection, so it cannot score.
        unscored["missing catalog"] += 1
        continue
      }
      const wrongGame = Boolean(expected.game && expected.game !== game)
      if (!expected.name && !wrongGame) {
        unscored.unlabeled += 1
        continue
      }
      const language = entry.language
      const key = `${game}\u0000${language ?? ""}\u0000${entry.difficulty}`
      const row = rows.get(key) ?? {
        game,
        language,
        difficulty: entry.difficulty,
        bucket: benchmarkBucket(),
        durations: [],
      }
      rows.set(key, row)
      const bucket = row.bucket
      bucket.cases += 1
      if (decision.outlined !== undefined) {
        bucket.outlineKnown += 1
        if (decision.outlined) bucket.outlined += 1
      }
      if (decision.decision === "accept") {
        if (!wrongGame && decision.name === expected.name) bucket.acceptCorrect += 1
        else bucket.acceptWrong += 1
      } else {
        bucket.abstain += 1
        if (
          decision.decision === "candidate" &&
          decision.vote === "eligible" &&
          (wrongGame || decision.name !== expected.name)
        ) {
          bucket.voteEligibleWrong += 1
        }
      }
      if (!wrongGame && expected.code) {
        bucket.printingSupported += 1
        if (decision.printing === "confirmed") {
          if (decision.name === expected.name && codeMatches(decision, expected))
            bucket.printingConfirmedCorrect += 1
          else bucket.printingConfirmedWrong += 1
        }
      }
      if (
        typeof decision.durationMs === "number" &&
        Number.isFinite(decision.durationMs) &&
        decision.durationMs >= 0
      ) {
        row.durations.push(decision.durationMs)
      }
    }
  }
  const finalized = new Map<
    string,
    {
      game: string
      language?: BenchmarkLanguage
      difficulty: BenchmarkDifficulty
      bucket: BenchmarkBucket
    }
  >()
  for (const [key, row] of rows) {
    if (row.durations.length) {
      const sorted = [...row.durations].sort((a, b) => a - b)
      row.bucket.timedCases = sorted.length
      row.bucket.medianMs = median(sorted)
      row.bucket.p95Ms = percentile(sorted, 0.95)
    }
    finalized.set(key, {
      game: row.game,
      language: row.language,
      difficulty: row.difficulty,
      bucket: row.bucket,
    })
  }
  return { split, rows: finalized, unscored }
}

// why: a held-out case in the report would leak the private set, so this renders counts only.
export function renderBenchmark(summary: ReturnType<typeof summarizeBenchmark>) {
  const order = new Map(DIFFICULTIES.map((difficulty, index) => [difficulty, index]))
  const rows = [...summary.rows.values()].sort(
    (a, b) =>
      a.game.localeCompare(b.game) ||
      (a.language ?? "").localeCompare(b.language ?? "") ||
      (order.get(a.difficulty) ?? 0) - (order.get(b.difficulty) ?? 0),
  )
  const hasLanguage = rows.some((row) => row.language !== undefined)
  const hasTiming = rows.some((row) => row.bucket.timedCases > 0)
  const hasVoteWrong = rows.some((row) => row.bucket.voteEligibleWrong > 0)
  const headers = [
    "game",
    ...(hasLanguage ? ["language"] : []),
    "difficulty",
    "cases",
    "outlined",
    "outline known",
    "accept correct",
    "accept wrong",
    ...(hasVoteWrong ? ["vote-eligible wrong"] : []),
    "abstain",
    "printing supported",
    "confirmed correct",
    "confirmed wrong",
    ...(hasTiming ? ["median ms", "p95 ms"] : []),
  ]
  const unscored = Object.entries(summary.unscored).filter(([, count]) => count > 0)
  return [
    `# Replay benchmark report (${summary.split})`,
    "",
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map(({ game, language, difficulty, bucket }) => {
      const cells = [
        game,
        ...(hasLanguage ? [language ?? "-"] : []),
        difficulty,
        bucket.cases,
        bucket.outlined,
        bucket.outlineKnown,
        bucket.acceptCorrect,
        bucket.acceptWrong,
        ...(hasVoteWrong ? [bucket.voteEligibleWrong] : []),
        bucket.abstain,
        bucket.printingSupported,
        bucket.printingConfirmedCorrect,
        bucket.printingConfirmedWrong,
        ...(hasTiming ? [bucket.medianMs ?? "-", bucket.p95Ms ?? "-"] : []),
      ]
      return `| ${cells.join(" | ")} |`
    }),
    "",
    `Unscored: ${unscored.length ? unscored.map(([reason, count]) => `${reason} ${count}`).join(", ") : "none"}`,
    "",
  ].join("\n")
}

function render(summary: ReturnType<typeof summarize>) {
  const rows = [...summary.perGame.entries()].map(
    ([game, bucket]) =>
      `| ${game} | ${bucket.accepted} | ${bucket.wrongAccept} | ${bucket.wrongPrinting} | ${bucket.candidateVoteEligible} | ${bucket.candidateBlocked} | ${bucket.candidateNoRead} | ${bucket.noDetection} | ${bucket.rejected} | ${bucket.wrongGameUndetected} | ${bucket.wrongGameVoteEligible} | ${bucket.wouldAddWrongPrinting} | ${bucket.pageAccepts} | ${bucket.unscored} | ${bucket.missingCatalog} |`,
  )
  return [
    "# Replay report",
    "",
    `Photos: ${summary.total}`,
    "",
    "| profile | accepted | wrong accept | wrong printing | candidate vote-eligible | candidate blocked | candidate no read | no detection | rejected | wrong-game undetected | wrong-game vote-eligible | would add wrong printing | page accepts | unscored | missing catalog |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Wrong accepts",
    ...(summary.wrongAccepts.length
      ? summary.wrongAccepts.map(
          (row) =>
            `- ${row.image} on ${row.profile}: ${row.name ?? "?"} (${row.printingId ?? "?"}) - ${row.why}`,
        )
      : ["- none"]),
    "",
    "## Wrong printings (identity accepted)",
    ...(summary.wrongPrintings.length
      ? summary.wrongPrintings.map(
          (row) =>
            `- ${row.image} on ${row.profile}: ${row.printingId ?? "?"} (truth ${row.truth ?? "?"})`,
        )
      : ["- none"]),
    "",
    "## Would add wrong printing (vote-eligible candidates)",
    ...(summary.wouldAddWrongPrinting.length
      ? summary.wouldAddWrongPrinting.map(
          (row) =>
            `- ${row.image} on ${row.profile}: ${row.name ?? "?"} would add ${row.collectorNumber ?? "?"} (truth ${row.truth ?? "?"})`,
        )
      : ["- none"]),
    "",
    "## Wrong-game vote-eligible (could add the wrong card)",
    ...(summary.wrongGameVoteEligible.length
      ? summary.wrongGameVoteEligible.map(
          (row) =>
            `- ${row.image} on ${row.profile}: ${row.name ?? "?"} (${row.printingId ?? "?"})`,
        )
      : ["- none"]),
    "",
    "## Missing catalog coverage",
    ...(summary.missingCoverage.length
      ? summary.missingCoverage.map(
          (row) => `- ${row.image} on ${row.profile}${row.detail ? `: ${row.detail}` : ""}`,
        )
      : ["- none"]),
    "",
    `## Full pages (scored separately: ${summary.pages.length})`,
    ...(summary.pages.length
      ? summary.pages.map(
          (row) =>
            `- ${row.image} on ${row.profile}: ${row.decision}${row.name ? ` ${row.name}` : ""}`,
        )
      : ["- none"]),
    "",
    `## Unscored (no truth entry: ${summary.unscored.length})`,
    ...(summary.unscored.length
      ? summary.unscored.map((row) => `- ${row.image} on ${row.profile}: ${row.decision}`)
      : ["- none"]),
    "",
  ].join("\n")
}

function readJsonInput<T>(path: string, label: string): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T
  } catch {
    throw new Error(`could not read ${label}`)
  }
}

function readDecisionInput(path: string): PhotoDecision[] {
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as PhotoDecision)
  } catch {
    throw new Error("could not read decisions")
  }
}

async function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  if (args.some((arg) => arg.startsWith("--") && arg.includes("="))) {
    // why: --metadata=path would otherwise fall through to the legacy report, which prints every photo.
    console.error("pass flags as --name value")
    process.exit(2)
  }
  const knownFlags = new Set([
    "--decisions",
    "--photos",
    "--truth",
    "--metadata",
    "--split",
    "--report",
  ])
  if (args.some((arg) => arg.startsWith("--") && !knownFlags.has(arg))) {
    // why: a typo like --metdata would otherwise fall through to the legacy report, which prints every photo.
    console.error("unknown flag")
    process.exit(2)
  }
  const decisionsPath = take("--decisions")
  const photosDir = take("--photos")
  const truthPath = take("--truth")
  const metadataPath = take("--metadata")
  const splitArg = take("--split")
  const reportPath = take("--report")
  if (!decisionsPath) {
    console.error(
      "usage: score.ts --decisions <jsonl> [--photos <dir>] [--truth <json>] [--metadata <json>] [--split practice|held-out] [--report <md>]",
    )
    process.exit(2)
  }
  if (args.includes("--metadata") && (!metadataPath || metadataPath.startsWith("--"))) {
    // why: a trailing --metadata must not fall back to the legacy report, which prints every photo.
    console.error("--metadata needs a path")
    process.exit(2)
  }
  if (args.includes("--split") && !isSplit(splitArg)) {
    console.error("--split takes practice or held-out")
    process.exit(2)
  }
  if (splitArg !== undefined && !metadataPath) {
    // why: a held-out run without metadata would print every photo, including held-out cases.
    console.error("--split needs --metadata")
    process.exit(2)
  }
  const split: BenchmarkSplit = isSplit(splitArg) ? splitArg : "practice"
  const shaToFile = new Map<string, string>()
  let report: string
  if (metadataPath) {
    try {
      if (photosDir)
        for (const file of filesOf(photosDir)) shaToFile.set(sha256(join(photosDir, file)), file)
      const decisions = readDecisionInput(decisionsPath)
      const truth = truthPath ? readJsonInput<Truth>(truthPath, "truth") : undefined
      const metadata = readJsonInput<BenchmarkMetadata>(metadataPath, "metadata")
      report = renderBenchmark(summarizeBenchmark(decisions, truth, shaToFile, metadata, split))
    } catch (error) {
      const message =
        error instanceof Error && error.message.startsWith("a capture group")
          ? error.message
          : "could not score benchmark"
      console.error(message)
      process.exit(1)
    }
  } else {
    const decisions = readFileSync(decisionsPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as PhotoDecision)
    let truth: Truth | undefined
    if (truthPath) truth = JSON.parse(readFileSync(truthPath, "utf8")) as Truth
    if (photosDir)
      for (const file of filesOf(photosDir)) shaToFile.set(sha256(join(photosDir, file)), file)
    report = render(summarize(decisions, truth, shaToFile))
  }
  if (reportPath) {
    try {
      writeFileSync(reportPath, report)
    } catch {
      console.error("could not write report")
      process.exit(1)
    }
  }
  console.log(report)
}

if (process.env.JEST_WORKER_ID === undefined) void main()
