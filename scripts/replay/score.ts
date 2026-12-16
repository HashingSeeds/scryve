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
  // why: the printing truth compares against the resolved collector number only, so an opaque printing id cannot override a mismatched code.
  const codeMatches = (decision: PhotoDecision, expected: PhotoTruth) =>
    !expected.code ||
    decision.collectorNumber?.trim().toLowerCase() === expected.code.trim().toLowerCase()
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

async function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const decisionsPath = take("--decisions")
  const photosDir = take("--photos")
  const truthPath = take("--truth")
  const reportPath = take("--report")
  if (!decisionsPath) {
    console.error(
      "usage: score.ts --decisions <jsonl> [--photos <dir>] [--truth <json>] [--report <md>]",
    )
    process.exit(2)
  }
  const decisions = readFileSync(decisionsPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as PhotoDecision)
  let truth: Truth | undefined
  if (truthPath) truth = JSON.parse(readFileSync(truthPath, "utf8")) as Truth
  const shaToFile = new Map<string, string>()
  if (photosDir)
    for (const file of filesOf(photosDir)) shaToFile.set(sha256(join(photosDir, file)), file)
  const summary = summarize(decisions, truth, shaToFile)
  const report = render(summary)
  if (reportPath) writeFileSync(reportPath, report)
  console.log(report)
}

if (process.env.JEST_WORKER_ID === undefined) void main()
