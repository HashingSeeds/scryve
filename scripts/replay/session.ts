import { readFileSync, writeFileSync } from "node:fs"

import { catalogGame } from "./game"
import { catalogIndex, hydrateCatalog, tokenNameIndex, toPhoto, type ReplayRecord } from "./match"
import { openCardPictures } from "./pictures"
import { createScanCatalogLookup } from "../../src/features/collection/catalogSync"
import { nameFromPicture, type NearestPicture } from "../../src/features/collection/pictureMatch"
import type { CollectorScanProfile } from "../../src/features/decks/cardScan"
import { addPictureRead, newPictureReads } from "../../src/features/decks/pictureReads"
import { FULL_FOCUS, scanFocus, type SameCardReference } from "../../src/features/decks/scanFocus"
import { readScanFrame } from "../../src/features/decks/scanFrame"
import {
  holdCameraAdd,
  isSymbolOnlyPrinting,
  newScanSession,
  sameCardStep,
  nextUpsideDown,
  noteAccepted,
  stepScanSession,
  visualPickOf,
  type ScanStep,
  type ScanUpgrade,
} from "../../src/features/decks/scanSession"

export type SessionFrame = ReplayRecord & {
  session: string
  at: number
  sceneChanged?: boolean
  picture?: string
  nearest?: NearestPicture[]
}

type SessionAdd = {
  id: number
  at: number
  name: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  finish: string
  language: string
  card: string
  printing: string
  upgrades: number
}

export type SessionOutcome = {
  session: string
  profile: CollectorScanProfile
  adds: SessionAdd[]
  frames: { at: number; kind: ScanStep["kind"]; name?: string }[]
}

// why: the recordings store each frame's picture fingerprint but not the art thumbnail; compare pictures as native does when the art is unclear.
const SAME_CARD_PICTURE = 0.5

function pictureSimilarity(a: string | undefined, b: string | undefined) {
  if (!a || !b || a.length !== 512 || b.length !== 512) return 0
  let dot = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < 256; i += 1) {
    const x = Number.parseInt(a.slice(i * 2, i * 2 + 2), 16)
    const y = Number.parseInt(b.slice(i * 2, i * 2 + 2), 16)
    const sx = x > 127 ? x - 256 : x
    const sy = y > 127 ? y - 256 : y
    dot += sx * sy
    aa += sx * sx
    bb += sy * sy
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0
}

// why: adds take the live queued-add path, where every late upgrade lands; a deck that refuses an upgrade is a live-only effect.
export function replaySession(
  frames: readonly SessionFrame[],
  profile: CollectorScanProfile,
  options: { lockedSet?: string; pictures?: ReturnType<typeof openCardPictures> } = {},
): SessionOutcome {
  const game = catalogGame(profile)
  const nameIndex = catalogIndex(game)
  const state = newScanSession()
  const pictureReads = newPictureReads()
  const adds: SessionAdd[] = []
  const log: SessionOutcome["frames"] = []
  const ctx = {
    game,
    profile,
    hasNameIndex: Boolean(nameIndex),
    lockedSet: options.lockedSet?.trim().toUpperCase() ?? "",
    finish: "nonfoil" as const,
    finishLocked: false,
    condition: "NM" as const,
  }
  const applyUpgrade = ({ next, change, refined, language }: ScanUpgrade) => {
    state.lastAccepted = next
    const add = adds.find((item) => item.id === next.id)
    if (!add) return
    if (refined) add.printing = refined.printing
    if (language) add.language = language
    if (!change) return
    add.upgrades += 1
    Object.assign(add, {
      finish: change.finish,
      printingId: next.printingId,
      setCode: next.setCode,
      collectorNumber: next.collectorNumber,
    })
  }
  let focus = FULL_FOCUS
  let sameCard: SameCardReference | undefined
  let readAt = Number.NEGATIVE_INFINITY
  let carriedUpsideDown = false
  // why: a record's bands belong to the profile that produced them, as in match.ts.
  for (const frame of frames.filter((item) => !item.profile || item.profile === profile)) {
    const watching = Boolean(focus.sameCard)
    if (focus.sameCard) {
      if (
        frame.cardCorners &&
        frame.picture &&
        pictureSimilarity(sameCard?.picture, frame.picture) >= SAME_CARD_PICTURE
      ) {
        const step = sameCardStep(state, frame.at)
        if (step) {
          focus = scanFocus(step, state, frame.at, false, sameCard)
          log.push({ at: frame.at, kind: step.kind, name: step.match?.name })
          continue
        }
      }
    } else {
      if (frame.at - readAt < focus.readEveryMs) continue
    }
    readAt = frame.at
    if (watching) focus = FULL_FOCUS
    const { picture: seen, nearest } = focus.readsPicture || watching ? frame : {}
    const photo = { ...toPhoto(frame), sceneChanged: frame.sceneChanged }
    carriedUpsideDown = nextUpsideDown(photo, carriedUpsideDown)
    // why: a flip rescue hashes the rotated, upright image but turns its OCR angles back upside down.
    const upsideDown = frame.rescue === "flip" ? false : carriedUpsideDown
    const lookup = createScanCatalogLookup()
    const numbers = upsideDown
      ? undefined
      : addPictureRead(pictureReads, seen, nearest?.[0]?.score ?? 0, frame.at)
    const picture =
      numbers && options.pictures && nearest
        ? { score: options.pictures(numbers), nearest }
        : undefined
    const read = readScanFrame({
      game,
      profile,
      nameIndex,
      tokenIndex: tokenNameIndex(game),
      scanTokens: true,
      photo,
      framing: {
        view: { width: frame.width, height: frame.height },
        frame: { x: 0, y: 0, width: frame.width, height: frame.height },
      },
      upsideDown,
      pictureName: picture && (() => nameFromPicture(game, picture)),
      lookup,
    })
    const step = stepScanSession(
      state,
      ctx,
      {
        read,
        photo,
        upsideDown,
        now: frame.at,
        lookup,
        picture,
      },
      applyUpgrade,
    )
    if (step.kind === "held" && frame.picture) sameCard = { picture: frame.picture }
    else if (!state.held) sameCard = undefined
    focus = scanFocus(step, state, frame.at, false, sameCard)
    log.push({ at: frame.at, kind: step.kind, name: step.match?.name })
    if (step.kind !== "accept") continue
    const { resolved, bottomHint, judgment } = step
    const add: SessionAdd = {
      id: adds.length,
      at: frame.at,
      name: step.match.name,
      printingId: resolved.printing?.printingId,
      setCode: resolved.printing?.setCode ?? bottomHint.setCode,
      collectorNumber: resolved.printing?.collectorNumber ?? bottomHint.collectorNumber,
      finish: resolved.finish,
      language: bottomHint.language ?? "en",
      card: judgment.card,
      printing: judgment.printing,
      upgrades: 0,
    }
    adds.push(add)
    noteAccepted(
      state,
      {
        id: add.id,
        name: add.name,
        printingId: add.printingId,
        setCode: add.setCode,
        collectorNumber: add.collectorNumber,
        finish: resolved.finish,
        condition: ctx.condition,
        evidence: judgment.evidence,
        visualPick: visualPickOf(resolved),
        symbolOnly: isSymbolOnlyPrinting(judgment),
        onlyPrinting: resolved.alternates.length <= 1,
        onlyFinish: Boolean(resolved.printing && resolved.printing.finishes.length <= 1),
        language: add.language,
      },
      frame.at,
    )
    holdCameraAdd(state, step.frameKey, add.id)
  }
  return { session: frames[0]?.session ?? "", profile, adds, frames: log }
}

async function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const framesPath = take("--frames")
  const outPath = take("--out")
  const profile = take("--profile") as CollectorScanProfile | undefined
  if (!framesPath || !outPath || !profile) {
    console.error(
      "usage: session.ts --frames <jsonl> --out <jsonl> --profile <profile> [--catalog <dir>] [--set-lock <code>] [--pictures <cards file>]",
    )
    process.exit(2)
  }
  await hydrateCatalog(catalogGame(profile), take("--catalog"))
  if (!catalogIndex(catalogGame(profile))) process.exit(1)
  const sessions = Map.groupBy(
    readFileSync(framesPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SessionFrame),
    (frame) => frame.session,
  )
  const picturesPath = take("--pictures")
  const options = {
    lockedSet: take("--set-lock"),
    pictures: picturesPath ? openCardPictures(picturesPath) : undefined,
  }
  const outcomes = [...sessions.values()].map((frames) => replaySession(frames, profile, options))
  writeFileSync(outPath, outcomes.map((outcome) => JSON.stringify(outcome)).join("\n") + "\n")
  console.log(
    `replayed ${outcomes.length} sessions; ${outcomes.reduce((sum, outcome) => sum + outcome.adds.length, 0)} adds`,
  )
}

if (process.argv[1]?.endsWith("session.ts")) void main()
