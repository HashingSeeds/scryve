import {
  lookupPrintingPrice,
  normalizePrintingName,
  preferredFinish,
} from "@/features/collection/cardPricing"
import {
  catalogSetYears,
  borderCheck,
  landWordingFits,
  resolveScannedPrinting,
  tokenSetHint,
  type ResolvedScanPrinting,
  type ScanCatalogLookup,
} from "@/features/collection/catalogSync"
import type { CardPicture } from "@/features/collection/pictureMatch"
import { systemCommerceCapabilities } from "@/features/collection/systemCapabilities"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import type { CardNameMatch } from "./cardNameMatch"
import {
  collectorHintFromCardBottom,
  collectorKey,
  matchesVariantHint,
  printsMagicRarity,
  sameScanFrame,
  scanFrameKey,
  scanFrameName,
  type CollectorHint,
  type CollectorScanProfile,
} from "./cardScan"
import { cardIsUpsideDown } from "./cardTextLayout"
import {
  judgeScanFrame,
  printingCertainty,
  scanBottomHint,
  type ScanFrameJudgment,
  type ScanFrameRead,
} from "./scanFrame"
import { PRINTING_EVIDENCE_RANK, printingEvidence, type PrintingEvidence } from "./scanReconcile"
import {
  tokenPrintedName,
  type CardCondition,
  type CardFinish,
} from "../../../convex/lib/cardPricing"
import type { CardPhotoText, CardTextLine } from "../../../modules/card-text-reader"

export const REACCEPT_COOLDOWN_MS = 4_500
const FAN_FRAME_PATIENCE_MS = 750
export const IN_FRAME_UPGRADE_WINDOW_MS = 2_500
// why: a hand sweeping over a stack to slide a card off blanks 2-3 frames; after 4 blank frames drop transient read state without clearing the card's cooldown.
const BLANK_FRAMES_TO_RESET = 4

export type VisualPick = "art" | "signature" | "picture"

export const visualPickOf = (resolved: {
  artHashSelected: boolean
  signatureSelected: boolean
  pictureSelected?: boolean
}): VisualPick | undefined =>
  resolved.pictureSelected
    ? "picture"
    : resolved.signatureSelected
      ? "signature"
      : resolved.artHashSelected
        ? "art"
        : undefined

export const isSymbolOnlyPrinting = (
  judgment: Pick<ScanFrameJudgment, "typeOnly" | "printing" | "evidence">,
): true | undefined =>
  judgment.typeOnly && judgment.printing !== "confirmed" && judgment.evidence !== "setAndNumber"
    ? true
    : undefined

export type LastAccepted = {
  id: number
  name: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  finish: CardFinish
  condition: CardCondition
  evidence: PrintingEvidence
  visualPick?: VisualPick
  foilStar?: boolean
  // why: a symbol names only the type, so its printing is a default that no face match may confirm and any later read may replace.
  symbolOnly?: true
  printed?: PrintedEra
  language: string
  acceptedAt: number
}

type PrintedEra = Pick<CollectorHint, "landWording" | "copyrightYear" | "border">

const printedEra = ({ landWording, copyrightYear, border }: PrintedEra): PrintedEra => ({
  ...(landWording ? { landWording } : {}),
  ...(copyrightYear ? { copyrightYear } : {}),
  ...(border ? { border } : {}),
})

// why: the live scanner and session replay both advance this with stepScanSession, so a replayed session decides exactly like a live one.
export type ScanSessionState = {
  candidate?: { key: string; bottomLines: string[]; foilStar: boolean }
  votes: (string | undefined)[]
  emptyFrames: number
  blankFrames: number
  held?: string
  // why: a held card fixed with Wrong card can still be misread the old way, and both reads mean the card already added.
  corrected?: { misread: string; originalKey: string; name: string }
  // why: a +1 copy adds a row without changing the card in view, so the held card is tracked by scan ID.
  heldScanId?: number
  // why: a card back in frame is its camera scan, not a newer +1 copy of it.
  scanIdByKey: Map<string, number>
  seenAt: Map<string, number>
  lastFrameKey?: string
  starSeen?: { setCode: string; collectorNumber: string; at: number; onOwnStrip: boolean }
  languageRead?: { key: string; last?: string; agreed?: string }
  agreeingReads?: { key: string; count: number }
  fanCandidate?: { key: string; since: number; interrupted?: boolean }
  lastOutlined?: { name: string; at: number }
  tokenTitle?: { name: string; at: number }
  rivalToken?: string
  readSets: string[]
  starredAccept?: {
    name: string
    setCode?: string
    collectorNumber?: string
    finish: CardFinish
  }
  acceptedEra?: PrintedEra
  lastAccepted?: LastAccepted
}

export type ScanSessionContext = {
  game: string
  profile: CollectorScanProfile
  hasNameIndex: boolean
  lockedSet: string
  finish: CardFinish
  finishLocked: boolean
  condition: CardCondition
  canUpdateLanguage?: boolean
}

export type ScanSessionFrame = {
  read: ScanFrameRead
  photo: Pick<CardPhotoText, "lines" | "bottomLines" | "cardCorners" | "sameCard">
  upsideDown: boolean
  now: number
  lookup?: ScanCatalogLookup
  picture?: CardPicture
}

// why: the live caller commits `next` only once the deck takes `change`, so a refused refinement leaves the old printing to retry.
export type ScanUpgrade = {
  last: LastAccepted
  next: LastAccepted
  refined?: { printing: "confirmed" } | { printing: "ambiguous"; viablePrintings: string[] }
  language?: string
  fromShine?: true
  change?: {
    printing?: CatalogPrinting
    finish: CardFinish
    price: { retailCents?: number; buylistCents?: number }
  }
}

export type ScanStep = { match?: CardNameMatch } & (
  | { kind: "empty" }
  | { kind: "unread" }
  | { kind: "held"; name: string }
  | { kind: "cooldown"; name: string; show?: "moved" | "same" }
  | { kind: "steady"; voting: boolean }
  | { kind: "locked"; name: string; frameKey: string }
  | {
      kind: "accept"
      match: CardNameMatch
      frameKey: string
      resolved: ResolvedScanPrinting
      bottomHint: CollectorHint
      judgment: ScanFrameJudgment
      bottomLines: string[]
    }
)

export function newScanSession(): ScanSessionState {
  return {
    votes: [],
    emptyFrames: 0,
    blankFrames: 0,
    scanIdByKey: new Map(),
    seenAt: new Map(),
    readSets: [],
  }
}

// why: a scene change resets an unreadable frame to upright, but a confident reading on that frame still describes the new card's orientation.
export function nextUpsideDown(photo: CardPhotoText, previous: boolean) {
  const upsideDown = cardIsUpsideDown(photo)
  return photo.sceneChanged ? (upsideDown ?? false) : (upsideDown ?? previous)
}

export const AGREEING_READS_TO_SETTLE = 4

export function acceptedKey(last: LastAccepted): string {
  return [
    last.id,
    last.printingId ?? "",
    last.setCode?.toLowerCase() ?? "",
    last.collectorNumber ? collectorKey(last.collectorNumber) : "",
    last.language,
    last.finish,
  ].join("|")
}

type ReadObservation = {
  setCode?: string
  collectorNumber?: string
  language?: string
  finishSignal: boolean
  clear: boolean
}

function recordAgreeingRead(state: ScanSessionState, obs: ReadObservation) {
  const last = state.lastAccepted
  if (!last?.setCode || !last.collectorNumber) {
    state.agreeingReads = undefined
    return
  }
  const expectedFinishSignal = last.finish !== "nonfoil"
  if (obs.finishSignal !== expectedFinishSignal) {
    state.agreeingReads = undefined
    return
  }
  const fieldsRead = Boolean(obs.setCode || obs.collectorNumber || obs.language)
  const fieldsMatch =
    obs.setCode?.toLowerCase() === last.setCode.toLowerCase() &&
    obs.collectorNumber !== undefined &&
    collectorKey(obs.collectorNumber) === collectorKey(last.collectorNumber) &&
    obs.language === last.language
  if (fieldsRead && !fieldsMatch) {
    state.agreeingReads = undefined
    return
  }
  if (!fieldsMatch || (last.finish === "nonfoil" && !obs.clear)) return
  const key = acceptedKey(last)
  if (state.agreeingReads?.key === key) state.agreeingReads.count += 1
  else state.agreeingReads = { key, count: 1 }
}

export function releaseHeld(state: ScanSessionState) {
  if (state.held) state.seenAt.delete(state.held)
  // why: a blank reset clears held but keeps the cooldown, so add another copy must release it too.
  else if (state.lastAccepted) {
    for (const key of state.seenAt.keys()) {
      if (scanFrameName(key) === state.lastAccepted.name) state.seenAt.delete(key)
    }
  }
  state.held = undefined
  state.candidate = undefined
  state.votes = []
  state.agreeingReads = undefined
  state.fanCandidate = undefined
}

function noteLanguageRead(state: ScanSessionState, key: string, reading?: string) {
  if (state.languageRead?.key !== key) state.languageRead = { key }
  const language = state.languageRead
  if (!reading) return
  if (language.last === reading) language.agreed = reading
  else language.last = reading
}

export function holdCorrection(
  state: ScanSessionState,
  correction: NonNullable<ScanSessionState["corrected"]>,
  now: number,
) {
  state.agreeingReads = undefined
  state.fanCandidate = undefined
  state.corrected = correction
  state.held = correction.name
  state.seenAt.set(correction.name, now)
}

export function noteAccepted(
  state: ScanSessionState,
  card: Omit<LastAccepted, "acceptedAt">,
  now: number,
) {
  state.agreeingReads = undefined
  state.fanCandidate = undefined
  const starred = state.starredAccept
  const foilStar = Boolean(
    starred &&
    card.name === starred.name &&
    card.setCode === starred.setCode &&
    card.collectorNumber === starred.collectorNumber &&
    card.finish === starred.finish,
  )
  state.starredAccept = undefined
  const printed = state.acceptedEra
  state.acceptedEra = undefined
  const { symbolOnly, ...rest } = card
  state.lastAccepted = {
    ...rest,
    ...(printed ? { printed } : {}),
    acceptedAt: now,
    ...(symbolOnly && card.evidence !== "setAndNumber" ? { symbolOnly: true as const } : {}),
    ...(foilStar || card.foilStar ? { foilStar: true } : {}),
  }
}

export function holdCameraAdd(state: ScanSessionState, frameKey: string, scanId?: number) {
  state.heldScanId = scanId
  if (scanId !== undefined) state.scanIdByKey.set(frameKey, scanId)
}

// why: a rescan can read the card's bracketed name, and holding that would let its plain name add the card again.
export function holdRescan(
  state: ScanSessionState,
  frameKey: string,
  target: { id: number; name: string },
  now: number,
) {
  state.agreeingReads = undefined
  const key = scanFrameName(frameKey) === target.name ? frameKey : target.name
  state.held = key
  state.seenAt.set(key, now)
  holdCameraAdd(state, key, target.id)
}

const lineMiddle = (line: CardTextLine) => line.y + line.height / 2

function isSetLine(profile: CollectorScanProfile, line: CardTextLine) {
  const { setCode, language } = collectorHintFromCardBottom([line.text], profile)
  return Boolean(setCode || language)
}

function primaryFoilStar(profile: CollectorScanProfile, lines: readonly CardTextLine[]) {
  const isStarred = (line: CardTextLine) =>
    Boolean(line.foilStar || collectorHintFromCardBottom([line.text], profile).isFoilStar)
  const setLines = lines
    .filter((line) => isStarred(line) || isSetLine(profile, line))
    .sort((a, b) => b.y - a.y)
  const starredSet = collectorHintFromCardBottom(
    setLines.filter(isStarred).map((line) => line.text),
    profile,
  ).setCode
  const unstarredWithoutLanguage = lines.some(
    (line) =>
      !isStarred(line) && starredSet && numberAndSetWithoutLanguage(profile, line) === starredSet,
  )
  if (unstarredWithoutLanguage) return undefined
  const numbered = setLines.filter(
    (line) => numberBeforeSet(profile, line) ?? numberOver(profile, lines, line),
  )
  if (numbered.length > 0) return numbered.every(isStarred) ? numbered[0] : undefined
  const lowest = setLines[0]
  if (!lowest || !isStarred(lowest)) return undefined
  const anotherCardsNumberInView = lines.some(
    (line) =>
      lineMiddle(line) < lineMiddle(lowest) && leftEdgeNumber(profile, line, lowest) !== undefined,
  )
  return anotherCardsNumberInView ? undefined : lowest
}

type CardIdentity = { setCode: string; collectorNumber?: string }

function strictStarNumber(
  profile: CollectorScanProfile,
  lines: readonly CardTextLine[],
  starLine: CardTextLine,
) {
  const strip = collectorHintFromCardBottom([starLine.text], profile)
  if (
    strip.collectorNumber &&
    (printsMagicRarity([starLine.text]) ||
      /^\W*[CURMSLTBP]\s+\d/i.test(starLine.text) ||
      /\b0\d{2,3}\b/.test(starLine.text) ||
      /\b\d{1,4}[a-z]?\s*\/\s*\d{1,4}\b/i.test(starLine.text))
  )
    return strip.collectorNumber
  const center = lineMiddle(starLine)
  const starX = starLine.x + starLine.width / 2
  for (const line of lines) {
    if (line === starLine) continue
    if (Math.abs(lineMiddle(line) - center) > Math.max(line.height, starLine.height) * 1.5) continue
    if (Math.abs(line.x + line.width / 2 - starX) > starLine.height * 3) continue
    if (!printsMagicRarity([line.text]) && !/^\s*[0O]\d{2,3}\b/.test(line.text)) continue
    const hint = collectorHintFromCardBottom([line.text], profile)
    if (hint.collectorNumber) return hint.collectorNumber
  }
  return undefined
}

function starIdentity(
  profile: CollectorScanProfile,
  lines: readonly CardTextLine[],
  starLine: CardTextLine,
): CardIdentity | undefined {
  const strip = collectorHintFromCardBottom([starLine.text], profile)
  if (!strip.setCode) return undefined
  const number = strictStarNumber(profile, lines, starLine)
  return {
    setCode: strip.setCode.toLowerCase(),
    ...(number ? { collectorNumber: collectorKey(number) } : {}),
  }
}

function identityMatches(identity: CardIdentity, rows: readonly CardIdentity[]) {
  if (rows.length === 0) return true
  return rows.some(
    (row) =>
      (row.setCode === identity.setCode || row.setCode === `t${identity.setCode}`) &&
      (!identity.collectorNumber ||
        !row.collectorNumber ||
        row.collectorNumber === identity.collectorNumber),
  )
}

function cardStrips(profile: CollectorScanProfile, lines: readonly CardTextLine[]) {
  const sets = new Set<string>()
  const numbers = new Set<string>()
  for (const line of lines) {
    const hint = collectorHintFromCardBottom([line.text], profile)
    if (hint.setCode && hint.language) sets.add(hint.setCode.toLowerCase())
    if (
      hint.collectorNumber &&
      (printsMagicRarity([line.text]) ||
        /^\s*[0O]\d{2,3}\b/.test(line.text) ||
        /^\s*[CURMSLTBP]\s+\d/i.test(line.text))
    )
      numbers.add(collectorKey(hint.collectorNumber))
  }
  return { sets, numbers }
}

function numberAndSetWithoutLanguage(profile: CollectorScanProfile, line: CardTextLine) {
  const { collectorNumber, candidateSetCodes } = collectorHintFromCardBottom([line.text], profile)
  return collectorNumber && printsMagicRarity([line.text]) ? candidateSetCodes?.[0] : undefined
}

function numberBeforeSet(profile: CollectorScanProfile, line: CardTextLine) {
  const { setCode, language } = collectorHintFromCardBottom([line.text], profile)
  if (!setCode) return undefined
  const beforeSet = line.text.slice(0, line.text.toLowerCase().indexOf(setCode))
  const setLine = `${setCode} ${language}`.toUpperCase()
  return collectorHintFromCardBottom([beforeSet, setLine], profile).collectorNumber
}

function leftEdgeNumber(profile: CollectorScanProfile, line: CardTextLine, setLine: CardTextLine) {
  if (line === setLine || isSetLine(profile, line)) return undefined
  if (Math.abs(setLine.x - line.x) > setLine.height * 3) return undefined
  const own = collectorHintFromCardBottom([setLine.text], profile).collectorNumber
  const { collectorNumber } = collectorHintFromCardBottom([line.text, setLine.text], profile)
  return collectorNumber === own ? undefined : collectorNumber
}

function numberOver(
  profile: CollectorScanProfile,
  lines: readonly CardTextLine[],
  setLine: CardTextLine,
) {
  return lines
    .filter(
      (line) =>
        lineMiddle(line) - lineMiddle(setLine) <= setLine.height &&
        lineMiddle(setLine) - lineMiddle(line) <= Math.max(line.height, setLine.height) * 1.5 &&
        !lines.some(
          (other) =>
            lineMiddle(other) > Math.min(lineMiddle(line), lineMiddle(setLine)) &&
            lineMiddle(other) < Math.max(lineMiddle(line), lineMiddle(setLine)) &&
            isSetLine(profile, other),
        ),
    )
    .map((line) => leftEdgeNumber(profile, line, setLine))
    .find((number) => number !== undefined)
}

function starMatches(
  state: ScanSessionState,
  printing: { setCode?: string; collectorNumber?: string } | undefined,
  now: number,
) {
  const star = state.starSeen
  return Boolean(
    star &&
    printing?.setCode &&
    printing.collectorNumber &&
    now - star.at <= IN_FRAME_UPGRADE_WINDOW_MS &&
    printing.setCode.toLowerCase() === star.setCode &&
    collectorKey(printing.collectorNumber) === star.collectorNumber,
  )
}

const RARITY_PLUS = /\b(LR|C|U|R)(\+{1,2})(?!\+)/i

function isVariantDowngrade(heldVariant: string | undefined, hint: string): boolean {
  if (!heldVariant) return false
  const heldHasSp = matchesVariantHint(heldVariant, "SP")
  const hintHasSp = hint.toUpperCase().split(/\s+/).includes("SP")
  if (heldHasSp && !hintHasSp) return true
  const heldRarity = RARITY_PLUS.exec(heldVariant)
  const hintRarity = RARITY_PLUS.exec(hint)
  if (
    heldRarity &&
    hintRarity &&
    heldRarity[1].toUpperCase() === hintRarity[1].toUpperCase() &&
    heldRarity[2].length > hintRarity[2].length
  ) {
    return true
  }
  return false
}

function noteHeldEra(
  state: ScanSessionState,
  profile: ScanSessionContext["profile"],
  name: string,
  hint: CollectorHint,
) {
  const last = state.lastAccepted
  if (profile !== "magic" || last?.name !== name) return
  last.printed = { ...printedEra(hint), ...last.printed }
}

export const pastUpgrades = (
  { lastAccepted }: Pick<ScanSessionState, "lastAccepted">,
  now: number,
) => now - (lastAccepted?.acceptedAt ?? 0) > IN_FRAME_UPGRADE_WINDOW_MS

export function planUpgrade(
  state: ScanSessionState,
  ctx: ScanSessionContext,
  input: {
    name: string
    bottomHint: CollectorHint
    frameHasFoilStar: boolean
    lockedSet: string
    contradicted: boolean
    starIsOwn?: boolean
    artHash?: string
    faceSignature?: string
    picture?: CardPicture
    now: number
    lookup?: ScanCatalogLookup
  },
): ScanUpgrade | undefined {
  const { game } = ctx
  const { lockedSet } = input
  const last = state.lastAccepted
  if (!last || last.name !== input.name) return
  const { printed } = last
  const bottomHint = { ...input.bottomHint, ...printed }
  const late = pastUpgrades(state, input.now)
  if (late && !input.starIsOwn) return
  const gameFinishes = systemCommerceCapabilities(game).finishes
  const lastPrinting = last.printingId ? catalogDb.getPrinting(game, last.printingId) : undefined
  const lastFinish =
    lastPrinting && !lastPrinting.finishes.includes(ctx.finish) && !last.foilStar
      ? ctx.finish
      : last.finish
  const wantsFoilUpgrade = lastFinish === "nonfoil" && !ctx.finishLocked && input.frameHasFoilStar
  const effectiveVariantHint =
    bottomHint.variantHint && !isVariantDowngrade(lastPrinting?.variant, bottomHint.variantHint)
      ? bottomHint.variantHint
      : undefined
  const wantsVariantUpgrade = Boolean(
    !ctx.finishLocked &&
    effectiveVariantHint &&
    (!lastPrinting || !matchesVariantHint(lastPrinting.variant, effectiveVariantHint)),
  )
  const wantsFirstEdUpgrade =
    lastFinish === "nonfoil" &&
    !ctx.finishLocked &&
    Boolean(bottomHint.isFirstEdition) &&
    gameFinishes.includes("first_ed")
  // why: a later frame that reads only the number still holds the card whose artist an earlier frame read.
  const earlierArtist =
    !last.symbolOnly && last.evidence === "artist" ? lastPrinting?.artist : undefined
  const evidence = printingEvidence(game, { artist: earlierArtist, ...bottomHint }, lockedSet)
  const refinesEvidence = (next: PrintingEvidence) =>
    PRINTING_EVIDENCE_RANK[next] > PRINTING_EVIDENCE_RANK[last.evidence] ||
    Boolean(
      last.symbolOnly &&
      next !== "none" &&
      PRINTING_EVIDENCE_RANK[next] >= PRINTING_EVIDENCE_RANK[last.evidence],
    )
  const borderFits = borderCheck(game, printed?.border)
  // why: a border can be misread, so a set that only misses it still beats one that misses the wording or year.
  const eraMisses = (printing: CatalogPrinting | undefined) => {
    if (!printing || !printed || lockedSet) return 0
    const setYear = catalogSetYears(game).get(printing.setCode)
    const missesText =
      !landWordingFits(printed.landWording, printing.setCode) ||
      Boolean(printed.copyrightYear && setYear && setYear !== printed.copyrightYear)
    return (missesText ? 2 : 0) + (borderFits(printing.setCode) ? 0 : 1)
  }
  const wantsEraRefine =
    PRINTING_EVIDENCE_RANK[last.evidence] < PRINTING_EVIDENCE_RANK.setOrNumber &&
    eraMisses(lastPrinting) > 0
  const wantsPrintingRefine = !late && (refinesEvidence(evidence) || wantsEraRefine)
  // why: set and number already count as the top evidence rank, so a hash that arrives on the next frame would never replace the first stored printing.
  const wantsArtRefine = Boolean(
    (input.artHash || input.faceSignature || input.picture) && last.printingId && !last.symbolOnly,
  )
  const language =
    ctx.canUpdateLanguage !== false && bottomHint.language && bottomHint.language !== last.language
      ? bottomHint.language
      : undefined
  if (
    !wantsFoilUpgrade &&
    !wantsVariantUpgrade &&
    !wantsFirstEdUpgrade &&
    !wantsPrintingRefine &&
    !wantsArtRefine
  ) {
    return language ? { last, next: { ...last, language }, language } : undefined
  }
  const targetFinish: CardFinish =
    wantsFoilUpgrade || wantsVariantUpgrade ? "foil" : wantsFirstEdUpgrade ? "first_ed" : lastFinish
  // why: a foil star alone says nothing about the printing, so keep the accepted one and only reprice it.
  const hint = wantsPrintingRefine
    ? { artist: earlierArtist, ...bottomHint, variantHint: effectiveVariantHint }
    : {
        setCode: last.setCode,
        collectorNumber: last.collectorNumber,
        ...(effectiveVariantHint ? { variantHint: effectiveVariantHint } : {}),
      }
  // why: a foil star or language upgrade resolves against the symbol's guessed set and number, where a face match would only pick among that guess's siblings.
  const visualMatch = !late && (!last.symbolOnly || wantsPrintingRefine)
  const resolveWith = (read: CollectorHint) =>
    resolveScannedPrinting(
      game,
      input.name,
      read,
      {
        setLock: lockedSet || undefined,
        finish: targetFinish,
        finishKnown: ctx.finishLocked || targetFinish !== ctx.finish,
        finishLocked: ctx.finishLocked,
        condition: last.condition,
        artHash: visualMatch ? input.artHash : undefined,
        faceSignature: visualMatch ? input.faceSignature : undefined,
        picture: visualMatch ? input.picture : undefined,
      },
      input.lookup,
    )
  const guessed =
    PRINTING_EVIDENCE_RANK[last.evidence] < PRINTING_EVIDENCE_RANK.setOrNumber &&
    !wantsPrintingRefine
  const pictured =
    guessed && visualMatch && input.picture
      ? resolveWith({ ...bottomHint, variantHint: effectiveVariantHint })
      : undefined
  const refined = pictured?.pictureSelected ? pictured : resolveWith(hint)
  const pick = visualPickOf(refined)
  const nextPrinting = refined.printing
  // why: the read is scored against the printing it resolved to, so a token or number that printing doesn't carry can't replace the accepted one.
  const readEvidence =
    wantsPrintingRefine && nextPrinting
      ? printingEvidence(game, hint, lockedSet, nextPrinting)
      : last.evidence
  const readImproved =
    wantsPrintingRefine &&
    (refinesEvidence(readEvidence) ||
      (wantsEraRefine && eraMisses(nextPrinting) < eraMisses(lastPrinting)))
  const variantMatchedNext = Boolean(
    wantsVariantUpgrade &&
    effectiveVariantHint &&
    nextPrinting &&
    matchesVariantHint(nextPrinting.variant, effectiveVariantHint),
  )
  const sameCollectorAsLast = Boolean(
    lastPrinting?.setCode &&
    nextPrinting?.setCode &&
    lastPrinting.collectorNumber &&
    nextPrinting.collectorNumber &&
    lastPrinting.setCode.toLowerCase() === nextPrinting.setCode.toLowerCase() &&
    collectorKey(lastPrinting.collectorNumber) === collectorKey(nextPrinting.collectorNumber),
  )
  const readDropsVariant = Boolean(
    sameCollectorAsLast &&
    !pick &&
    lastPrinting?.variant &&
    !(effectiveVariantHint && matchesVariantHint(nextPrinting?.variant, effectiveVariantHint)),
  )
  const printingChanged = Boolean(
    !readDropsVariant &&
    nextPrinting?.printingId &&
    nextPrinting.printingId !== last.printingId &&
    (readImproved || pick || variantMatchedNext),
  )
  const artDropsVariant = Boolean(
    pick === "art" &&
    !variantMatchedNext &&
    lastPrinting?.variant &&
    (!nextPrinting?.variant || isVariantDowngrade(lastPrinting.variant, nextPrinting.variant)) &&
    (sameCollectorAsLast || !readImproved),
  )
  if (
    artDropsVariant ||
    (last.visualPick &&
      pick &&
      printingChanged &&
      !variantMatchedNext &&
      (pick === "art" || (pick === "signature" && last.visualPick !== "art")))
  ) {
    return language ? { last, next: { ...last, language }, language } : undefined
  }
  const committed = printingChanged ? nextPrinting : lastPrinting
  const nextFinish = preferredFinish(committed, targetFinish)
  const nextFoilStar = nextFinish === "foil" && Boolean(last.foilStar || wantsFoilUpgrade)
  const nextEvidence = readImproved ? readEvidence : last.evidence
  const visualPick = pick && pick !== "art" ? pick : (last.visualPick ?? pick)
  const certainty =
    readImproved && !input.contradicted
      ? printingCertainty({ game, hint, lockedSet, evidence: nextEvidence, resolved: refined })
      : undefined
  const refinedTo: ScanUpgrade["refined"] =
    pick || certainty?.printing === "confirmed"
      ? { printing: "confirmed" }
      : certainty?.printing === "ambiguous"
        ? { printing: "ambiguous", viablePrintings: certainty.viablePrintings }
        : undefined
  const symbolOnly =
    refinedTo?.printing === "confirmed" || nextEvidence === "setAndNumber"
      ? undefined
      : last.symbolOnly
  const nextLanguage = language ?? last.language
  if (nextFinish === last.finish && !printingChanged)
    return {
      last,
      next: {
        ...last,
        language: nextLanguage,
        visualPick,
        evidence: nextEvidence,
        symbolOnly,
        foilStar: nextFoilStar ? true : undefined,
      },
      refined: refinedTo,
      ...(language ? { language } : {}),
    }
  return {
    last,
    next: {
      ...last,
      language: nextLanguage,
      finish: nextFinish,
      printingId: committed?.printingId ?? last.printingId,
      setCode: committed?.setCode ?? last.setCode,
      collectorNumber: committed?.collectorNumber ?? last.collectorNumber,
      visualPick,
      evidence: nextEvidence,
      symbolOnly,
      foilStar: nextFoilStar ? true : undefined,
    },
    refined: refinedTo,
    ...(language ? { language } : {}),
    change: {
      printing: committed,
      finish: nextFinish,
      price: committed
        ? lookupPrintingPrice(game, committed.printingId, nextFinish, last.condition)
        : refined.price,
    },
  }
}

export function planShineUpgrade(
  state: ScanSessionState,
  ctx: ScanSessionContext,
  now: number,
): ScanUpgrade | undefined {
  const last = state.lastAccepted
  if (!last || last.id !== state.heldScanId || last.finish !== "nonfoil" || ctx.finishLocked) return
  const planned = planUpgrade(state, ctx, {
    name: last.name,
    bottomHint: {},
    frameHasFoilStar: true,
    lockedSet: "",
    contradicted: false,
    starIsOwn: true,
    now,
  })
  return (
    planned?.change && {
      ...planned,
      fromShine: true,
      next: { ...planned.next, foilStar: undefined },
    }
  )
}

// why: records the set of a card added or corrected on a set or number read, so later Magic frames can weigh a bare number against it and guess an unread printing from it.
function rememberReadSet(
  state: ScanSessionState,
  profile: ScanSessionContext["profile"],
  evidence: PrintingEvidence,
  setCode: string | undefined,
  confirmed = false,
) {
  if (profile !== "magic" || !setCode || state.readSets[0] === setCode) return
  if (!confirmed && PRINTING_EVIDENCE_RANK[evidence] < PRINTING_EVIDENCE_RANK.setOrNumber) {
    return
  }
  state.readSets = [setCode, ...state.readSets.filter((code) => code !== setCode)]
}

// why: a printing the player picked by hand names the set as surely as a read, so the next cards guess from it.
export function rememberPickedSet(
  state: ScanSessionState,
  profile: ScanSessionContext["profile"],
  setCode: string,
) {
  rememberReadSet(state, profile, "none", setCode, true)
}

function newestSetYear(game: string, printings: readonly CatalogPrinting[]) {
  const years = catalogSetYears(game)
  let newest: number | undefined
  for (const printing of printings) {
    const year = years.get(printing.setCode)
    if (year !== undefined && (newest === undefined || year > newest)) newest = year
  }
  return newest
}

// why: the catalog lists some printings of one card under a bracketed name ("Boss's Orders [Ghetsis]" beside "Boss's Orders"), so a held card read under its other name and number is the card already added.
const bracketAlias = (a: string, b: string) => a.replace(/\s+\[[^\]]*\]$/, "") === b

export function sameCardName(a: string, b: string) {
  return a === b || bracketAlias(a, b) || bracketAlias(b, a)
}

export function sameCardStep(state: ScanSessionState, now: number): ScanStep | undefined {
  if (!state.held) return
  state.seenAt.set(state.held, now)
  state.lastFrameKey = state.held
  state.candidate = undefined
  state.votes = []
  const name = scanFrameName(state.held) ?? ""
  return { kind: "held", match: { name, similarity: 1 }, name }
}

// why: applyUpgrade runs mid-frame, because a foil star upgrade and a held-card upgrade in one frame must see each other's commit.
export function stepScanSession(
  state: ScanSessionState,
  ctx: ScanSessionContext,
  frame: ScanSessionFrame,
  applyUpgrade: (upgrade: ScanUpgrade) => void,
): ScanStep {
  state.starredAccept = undefined
  const { game, profile, lockedSet } = ctx
  const { read: frameRead, photo, upsideDown, now, lookup, picture } = frame
  if (photo.sameCard) {
    const step = sameCardStep(state, now)
    if (step) return step
  }
  const { rowsFromCardTop, bottomLines: frameBottomLines, frameHint } = frameRead
  const upgrade = (
    input: Omit<
      Parameters<typeof planUpgrade>[2],
      "artHash" | "faceSignature" | "picture" | "now" | "lookup"
    >,
  ) => {
    noteHeldEra(state, profile, input.name, input.bottomHint)
    const planned = planUpgrade(state, ctx, {
      ...input,
      artHash: frameRead.artHash,
      faceSignature: frameRead.faceSignature,
      picture,
      now,
      lookup,
    })
    if (!planned) return
    const confirmed = Boolean(
      input.bottomHint.collectorNumber &&
      planned.next.collectorNumber &&
      collectorKey(input.bottomHint.collectorNumber) === collectorKey(planned.next.collectorNumber),
    )
    rememberReadSet(state, profile, planned.next.evidence, planned.next.setCode, confirmed)
    applyUpgrade(planned)
  }
  for (const peekingName of frameRead.peeking) {
    for (const key of state.seenAt.keys()) {
      if (scanFrameName(key) === peekingName) state.seenAt.set(key, now)
    }
  }
  const corrected = state.corrected
  if (frameRead.tokenTitle) state.tokenTitle = { name: frameRead.tokenTitle, at: now }
  const tokenTitle = state.tokenTitle
  const read =
    tokenTitle &&
    tokenTitle.name === frameRead.read?.name &&
    now - tokenTitle.at < REACCEPT_COOLDOWN_MS &&
    !printsMagicRarity(frameBottomLines)
      ? undefined
      : frameRead.read
  const match =
    read && corrected?.misread === read.name
      ? { ...read, name: corrected.name, printedName: undefined }
      : read
  if (match)
    noteLanguageRead(state, scanFrameKey(profile, match.name, frameHint), frameHint.language)
  else state.languageRead = undefined
  if (photo.cardCorners && match) state.lastOutlined = { name: match.name, at: now }
  const readLastFrame = state.lastFrameKey
  state.lastFrameKey = match && scanFrameKey(profile, match.name, frameHint)
  let identityCache: { name: string; rows: CardIdentity[] } | undefined
  const identityFor = (name: string | undefined): CardIdentity[] => {
    if (!name) return []
    if (identityCache?.name === name) return identityCache.rows
    const last = state.lastAccepted
    const rows =
      last?.name === name && last.setCode && last.collectorNumber
        ? [
            {
              setCode: last.setCode.toLowerCase(),
              collectorNumber: collectorKey(last.collectorNumber),
            },
          ]
        : (lookup ?? catalogDb)
            .findPrintingsByName(game, normalizePrintingName(name))
            .map((printing) => ({
              setCode: printing.setCode.toLowerCase(),
              ...(printing.collectorNumber
                ? { collectorNumber: collectorKey(printing.collectorNumber) }
                : {}),
            }))
    identityCache = { name, rows }
    return rows
  }
  const starLine =
    !upsideDown && systemCommerceCapabilities(game).foilStarDetection
      ? primaryFoilStar(profile, frameRead.bottomLineObjects)
      : undefined
  const star = starLine ? starIdentity(profile, frameRead.bottomLineObjects, starLine) : undefined
  const starOwnedBy = (name: string | undefined) => {
    if (!name) return false
    if (!star) return true
    const rows = identityFor(name)
    if (rows.length === 0) return true
    const setMatches = (row: CardIdentity) =>
      row.setCode === star.setCode || row.setCode === `t${star.setCode}`
    if (star.collectorNumber) {
      if (
        rows.some(
          (row) =>
            setMatches(row) &&
            (!row.collectorNumber || row.collectorNumber === star.collectorNumber),
        )
      )
        return true
      const other = catalogDb.findPrintingBySetNumber(game, star.setCode, star.collectorNumber)
      return !other || other.name === name
    }
    return rows.some(setMatches) || !catalogDb.hasPrintingsInSet(game, star.setCode)
  }
  const frameHasFoilStar = Boolean(starLine && starOwnedBy(match?.name))
  if (starLine) {
    // why: the star often shows only when the card tilts and its name leaves the frame, so the set and collector number on the starred strip identify the card instead.
    const hint = collectorHintFromCardBottom(frameBottomLines, profile)
    const setCode = (hint.setCode || lockedSet).toLowerCase()
    if (setCode && hint.collectorNumber) {
      const last = state.lastAccepted
      const strip = collectorHintFromCardBottom([starLine.text], profile)
      const stripNumber =
        numberOver(profile, frameRead.bottomLineObjects, starLine) ?? strip.collectorNumber
      const onOwnStrip =
        strip.setCode !== undefined &&
        strip.setCode === hint.setCode &&
        stripNumber !== undefined &&
        collectorKey(stripNumber) === collectorKey(hint.collectorNumber)
      const starredBefore = state.starSeen?.onOwnStrip && starMatches(state, last, now)
      state.starSeen = {
        setCode: hint.isToken ? `t${setCode}` : setCode,
        collectorNumber: collectorKey(hint.collectorNumber),
        at: now,
        onOwnStrip,
      }
      if (last?.finish === "nonfoil" && !ctx.finishLocked && starMatches(state, last, now)) {
        const starIsOwn =
          starredBefore &&
          onOwnStrip &&
          state.held !== undefined &&
          scanFrameName(state.held) === last.name &&
          state.heldScanId === last.id
        upgrade({
          name: last.name,
          bottomHint: {},
          frameHasFoilStar: true,
          lockedSet: "",
          contradicted: false,
          starIsOwn,
        })
      }
    }
  }
  if (!rowsFromCardTop.length && !read) {
    state.fanCandidate = undefined
    state.emptyFrames += 1
    const fullyEmpty = photo.lines.length === 0 && (photo.bottomLines?.length ?? 0) === 0
    state.blankFrames = fullyEmpty && !photo.cardCorners ? state.blankFrames + 1 : 0
    if (state.blankFrames >= BLANK_FRAMES_TO_RESET) {
      if (state.corrected) state.seenAt.delete(state.corrected.originalKey)
      state.corrected = undefined
      state.candidate = undefined
      state.held = undefined
      state.votes = []
      state.agreeingReads = undefined
    } else if (state.emptyFrames >= 3) {
      state.candidate = undefined
      state.votes = []
    }
    return { kind: "empty" }
  }
  state.emptyFrames = 0
  state.blankFrames = 0
  if ((!ctx.hasNameIndex && !read) || !match) {
    if (state.fanCandidate) state.fanCandidate = { ...state.fanCandidate, interrupted: true }
    state.votes = [...state.votes.slice(-2), undefined]
    return { kind: "unread", match }
  }
  const observedKey = scanFrameKey(profile, match.name, frameHint)
  const candidate = state.candidate?.key === observedKey ? state.candidate : undefined
  const combinedBottomLines = candidate
    ? [...candidate.bottomLines, ...frameBottomLines]
    : frameBottomLines
  const { language: _frameLanguage, ...parsedBottomHint } = scanBottomHint(
    game,
    profile,
    match.name,
    combinedBottomLines,
    frameRead,
    lookup,
  )
  const languageHint: CollectorHint = state.languageRead?.agreed
    ? { ...parsedBottomHint, language: state.languageRead.agreed }
    : parsedBottomHint
  const sessionHint: CollectorHint =
    profile === "magic" && state.readSets.length
      ? { ...languageHint, sessionSets: state.readSets }
      : languageHint
  const tokenPrintings =
    profile === "magic" && tokenPrintedName(match.name) !== undefined
      ? (lookup ?? catalogDb).findPrintingsByName(game, normalizePrintingName(match.name))
      : undefined
  const bottomHint = tokenPrintings ? tokenSetHint(sessionHint, tokenPrintings) : sessionHint
  const cardLock =
    (tokenPrintings && tokenSetHint({ setCode: lockedSet }, tokenPrintings).setCode) ?? lockedSet
  const detectedFoilStar = frameHasFoilStar || Boolean(candidate?.foilStar)
  const effectiveFinish: CardFinish = ctx.finishLocked
    ? ctx.finish
    : detectedFoilStar || Boolean(bottomHint.variantHint)
      ? "foil"
      : bottomHint.isFirstEdition &&
          ctx.finish === "nonfoil" &&
          systemCommerceCapabilities(game).finishes.includes("first_ed")
        ? "first_ed"
        : ctx.finish
  const resolve = (finish: CardFinish) =>
    resolveScannedPrinting(
      game,
      match.name,
      bottomHint,
      {
        setLock: lockedSet || undefined,
        finish,
        finishKnown: ctx.finishLocked || finish !== ctx.finish,
        finishLocked: ctx.finishLocked,
        condition: ctx.condition,
        artHash: frameRead.artHash,
        faceSignature: frameRead.faceSignature,
        picture,
      },
      lookup,
    )
  const firstResolved = resolve(effectiveFinish)
  const starredJustBefore =
    !ctx.finishLocked &&
    effectiveFinish !== "foil" &&
    starMatches(state, firstResolved.printing, now)
  const resolvedByName = starredJustBefore ? resolve("foil") : firstResolved
  // why: with nothing read on the card, the resolver falls back to the catalog's oldest printing (Base Set, or Neo's Special Darkness Energy), and a symbol-only add is far likelier to be the newest.
  // why: a Wrong card fix renames a later misread of the same symbol, and the renamed card was not named by it.
  const energyType = match === read ? frameRead.energyType : undefined
  const newestYear =
    energyType !== undefined &&
    !lockedSet &&
    !visualPickOf(resolvedByName) &&
    printingEvidence(game, bottomHint, lockedSet, resolvedByName.printing) === "none"
      ? newestSetYear(game, resolvedByName.alternates)
      : undefined
  // why: a year steers the resolver's own tie order (unstamped, priced, finish) to that year's printings without counting as a read.
  const resolved = newestYear
    ? resolveScannedPrinting(
        game,
        match.name,
        { copyrightYear: newestYear },
        { finish: starredJustBefore ? "foil" : effectiveFinish, condition: ctx.condition },
        lookup,
      )
    : resolvedByName
  const judgment = judgeScanFrame({
    game,
    profile,
    frame: { ...frameRead, energyType },
    match,
    bottomHint,
    lockedSet: cardLock,
    resolved,
    detected: Boolean(photo.cardCorners),
  })
  const tokenKey =
    tokenPrintings && judgment.evidence === "setAndNumber" && resolved.printing
      ? `${match.name}\u0000${resolved.printing.printingId}`
      : undefined
  if (tokenKey) state.lastFrameKey = tokenKey
  const heldPrinting = state.held?.startsWith(`${match.name}\u0000`) ? state.held : undefined
  const rivalToken = heldPrinting !== tokenKey ? heldPrinting && tokenKey : undefined
  const misreadToken = rivalToken !== undefined && state.rivalToken !== rivalToken
  if (tokenKey) state.rivalToken = rivalToken
  const frameKey =
    heldPrinting && misreadToken
      ? heldPrinting
      : (tokenKey ?? scanFrameKey(profile, match.name, judgment.confirmedCode ? bottomHint : {}))
  if (state.fanCandidate && state.fanCandidate.key !== frameKey) state.fanCandidate = undefined
  const strips =
    profile === "magic" && !photo.cardCorners
      ? cardStrips(profile, frameRead.bottomLineObjects)
      : undefined
  const hasSetStrip = strips ? strips.sets.size > 0 : false
  const hasNumberStrip = strips ? strips.numbers.size > 0 : false
  // why: a fuzzy no-outline title with only half a collector strip is likely a card peeking in a fan, unless the same card was just outlined.
  const weakNoOutline =
    Boolean(strips) &&
    !state.seenAt.has(frameKey) &&
    match.similarity < 1 &&
    hasSetStrip !== hasNumberStrip &&
    !(
      state.lastOutlined?.name === match.name &&
      now - state.lastOutlined.at <= FAN_FRAME_PATIENCE_MS
    ) &&
    PRINTING_EVIDENCE_RANK[judgment.evidence] < PRINTING_EVIDENCE_RANK.setAndNumber
  const fanFrame = Boolean(
    strips && (strips.sets.size > 1 || strips.numbers.size > 1 || weakNoOutline),
  )
  if (fanFrame) {
    if (state.fanCandidate?.key !== frameKey || state.fanCandidate.interrupted)
      state.fanCandidate = { key: frameKey, since: now }
    if (now - state.fanCandidate.since < FAN_FRAME_PATIENCE_MS) {
      state.votes = []
      state.candidate = undefined
      return { kind: "unread", match }
    }
    state.votes = [...state.votes.slice(-1), frameKey]
    state.fanCandidate = undefined
  } else if (
    state.fanCandidate?.key === frameKey &&
    (state.fanCandidate.interrupted !== true || judgment.confirmedCode) &&
    now - state.fanCandidate.since < FAN_FRAME_PATIENCE_MS
  ) {
    state.votes = [...state.votes.slice(-1), frameKey]
    state.fanCandidate = undefined
  }
  const collector = frameRead.frameHint
  let ownIdentity: CardIdentity[] | undefined
  const starSeparator = frameRead.bottomLineObjects.some((line) => {
    if (!/\b[A-Z0-9]{2,5}\s*[*★☆]\s*[A-Z]{2,4}\b/.test(line.text)) return false
    const identity = starIdentity(profile, frameRead.bottomLineObjects, line)
    ownIdentity ??= identityFor(match?.name)
    return Boolean(identity && identityMatches(identity, ownIdentity))
  })
  const nonStarSeparator = frameRead.bottomLineObjects.some((line) => {
    const hint = collectorHintFromCardBottom([line.text], profile)
    return (
      hint.setCode?.toLowerCase() === collector.setCode?.toLowerCase() &&
      hint.language === collector.language &&
      !hint.isFoilStar &&
      /\b[A-Z0-9]{2,5}\s*[•·.-]\s*[A-Z]{2,4}\b/.test(line.text)
    )
  })
  const observation: ReadObservation = {
    setCode: collector.setCode,
    collectorNumber: collector.collectorNumber,
    language: collector.language,
    finishSignal:
      frameHasFoilStar ||
      starSeparator ||
      Boolean(collector.isFoilStar || collector.variantHint || collector.isFirstEdition),
    clear: Boolean(
      frameRead.hasBottomLines &&
      collector.setCode &&
      collector.collectorNumber &&
      collector.language &&
      nonStarSeparator,
    ),
  }
  const readsOtherToken =
    tokenKey !== undefined &&
    state.lastAccepted?.evidence === "setAndNumber" &&
    state.lastAccepted.printingId !== resolved.printing?.printingId
  const upgradeHeld = (name = match.name) =>
    !readsOtherToken &&
    upgrade({
      name,
      bottomHint,
      frameHasFoilStar,
      lockedSet: cardLock,
      contradicted: judgment.artRefuted || judgment.codeInTitleBand,
    })
  const rememberConfirmedHeldSet = () => {
    const last = state.lastAccepted
    if (
      judgment.confirmedCode &&
      resolved.printing?.printingId &&
      resolved.printing.printingId === last?.printingId
    ) {
      rememberReadSet(state, profile, judgment.evidence, resolved.printing.setCode, true)
    }
  }
  const held = state.held
  const last = state.lastAccepted
  const heldUnderOtherName = Boolean(
    held &&
    last &&
    last.id === state.heldScanId &&
    scanFrameName(held) === last.name &&
    last.name !== match.name &&
    sameCardName(last.name, match.name) &&
    last.collectorNumber &&
    bottomHint.collectorNumber &&
    collectorKey(last.collectorNumber) === collectorKey(bottomHint.collectorNumber) &&
    resolved.printing?.collectorNumber === last.collectorNumber,
  )
  if (held && (sameScanFrame(held, frameKey) || heldUnderOtherName)) {
    const refinedFrameKey = frameKey === match.name || heldUnderOtherName ? held : frameKey
    if (held !== refinedFrameKey) {
      state.seenAt.delete(held)
      const scanId = state.scanIdByKey.get(held)
      if (scanId !== undefined) {
        state.scanIdByKey.delete(held)
        state.scanIdByKey.set(refinedFrameKey, scanId)
      }
      state.held = refinedFrameKey
    }
    // why: the cooldown counts from the last sighting, so a card that stays peeking behind the next one never re-adds.
    state.seenAt.set(refinedFrameKey, now)
    upgradeHeld(heldUnderOtherName && last ? last.name : match.name)
    rememberConfirmedHeldSet()
    recordAgreeingRead(state, observation)
    state.candidate = undefined
    state.votes = []
    return { kind: "held", match, name: match.name }
  }
  const lastSeenAt = state.seenAt.get(frameKey)
  const withinCooldown = lastSeenAt !== undefined && now - lastSeenAt < REACCEPT_COOLDOWN_MS
  // why: a green outline isolates the front card from peeking cards behind the stack, so once another card was scanned, a steady outlined copy can pass the 2-frame vote without waiting out the peeking cooldown.
  const outlinedNewCard =
    Boolean(photo.cardCorners) && state.held !== undefined && state.held !== frameKey && !rivalToken
  if (withinCooldown && !outlinedNewCard) {
    state.seenAt.set(frameKey, now)
    upgradeHeld()
    rememberConfirmedHeldSet()
    recordAgreeingRead(state, observation)
    state.candidate = undefined
    state.votes = []
    // why: one frame of a card peeking behind the front one must not move the tap target to it.
    if (readLastFrame !== frameKey) return { kind: "cooldown", match, name: match.name }
    const cardChanged = state.held !== frameKey
    if (cardChanged && state.corrected?.name !== match.name) state.corrected = undefined
    if (cardChanged) state.heldScanId = state.scanIdByKey.get(frameKey)
    state.held = frameKey
    return { kind: "cooldown", match, name: match.name, show: cardChanged ? "moved" : "same" }
  }
  const languageUnresolved =
    ctx.canUpdateLanguage === false &&
    frameHint.language !== undefined &&
    frameHint.language !== "en" &&
    state.languageRead?.agreed === undefined
  if (!(judgment.fastEligible && !withinCooldown && !languageUnresolved)) {
    state.votes = judgment.artRefuted ? [] : [...state.votes.slice(-2), frameKey]
    const votes = state.votes.filter((entry) => entry === frameKey).length
    if (votes < 2 || !judgment.voteSafe || languageUnresolved) {
      state.candidate = {
        key: tokenKey ? match.name : frameKey,
        bottomLines: combinedBottomLines.slice(-12),
        foilStar: detectedFoilStar,
      }
      if (votes >= 2 && !judgment.voteSafe) state.votes = []
      return { kind: "steady", match, voting: votes < 2 || languageUnresolved }
    }
  }
  state.candidate = undefined
  state.votes = []
  if (state.corrected?.name !== match.name) state.corrected = undefined
  state.held = frameKey
  state.seenAt.set(frameKey, now)
  if (lockedSet && !resolved.printing) return { kind: "locked", match, name: match.name, frameKey }
  rememberReadSet(
    state,
    profile,
    judgment.evidence,
    resolved.printing?.setCode,
    judgment.confirmedCode,
  )
  if (resolved.finish === "foil" && !ctx.finishLocked && (detectedFoilStar || starredJustBefore)) {
    state.starredAccept = {
      name: match.name,
      setCode: resolved.printing?.setCode,
      collectorNumber: resolved.printing?.collectorNumber,
      finish: resolved.finish,
    }
  }
  state.acceptedEra = profile === "magic" ? printedEra(bottomHint) : undefined
  return {
    kind: "accept",
    match,
    frameKey,
    resolved,
    bottomHint,
    judgment,
    bottomLines: combinedBottomLines,
  }
}
