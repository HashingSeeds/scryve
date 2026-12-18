import { scanHintForCard, type ResolvedScanPrinting } from "@/features/collection/catalogSync"
import { systemCommerceCapabilities } from "@/features/collection/systemCapabilities"

import {
  nameFromYugiohEffect,
  namesFromCardTop,
  type CardNameIndex,
  type CardNameMatch,
} from "./cardNameMatch"
import {
  codeInTitleBand,
  collectorHintFromCardBottom,
  collectorHintLines,
  usesCardCodes,
  type CollectorHint,
  type CollectorScanProfile,
} from "./cardScan"
import {
  framedLineObjectsFromCardBottom,
  framedRowsFromCardTop,
  type ScanFraming,
} from "./cardTextLayout"
import {
  artRefutesCode,
  fastExactGate,
  printingEvidence,
  reconcileReadWithHint,
  safeVoteAdd,
} from "./scanReconcile"
import type { CardPhotoText } from "../../../modules/card-text-reader"

export type ScanFrameRead = ReturnType<typeof readScanFrame>
export type ScanFrameJudgment = ReturnType<typeof judgeScanFrame>

// why: the live scanner and photo replay both read frames here; a copy in replay drifted and scored a scanner that does not ship.
export function readScanFrame(input: {
  game: string
  profile: CollectorScanProfile
  nameIndex?: CardNameIndex
  photo: CardPhotoText
  framing: ScanFraming
  upsideDown: boolean
}) {
  const { game, profile, nameIndex, photo, framing } = input
  const rowsFromCardTop = framedRowsFromCardTop(photo, framing)
  const hasBottomLines = Boolean(photo.bottomLines?.length)
  const bottomLineObjects =
    photo.bottomLines && hasBottomLines
      ? photo.bottomLines
      : framedLineObjectsFromCardBottom(photo, framing)
  const bottomLines = bottomLineObjects.map((line) => line.text)
  const hintLines = collectorHintLines(profile, rowsFromCardTop, bottomLines)
  const frameHint = collectorHintFromCardBottom(hintLines, profile)
  const {
    match: topRead,
    peeking,
    sublineSuspect,
  } = nameIndex
    ? namesFromCardTop(nameIndex, rowsFromCardTop, profile)
    : { match: undefined, peeking: [], sublineSuspect: false }
  const { read, usedCollectorFallback, recoveredHint } = reconcileReadWithHint(
    game,
    topRead,
    frameHint,
    { profile, bottomLines: hasBottomLines ? hintLines : undefined },
  )
  return {
    rowsFromCardTop,
    hasBottomLines,
    bottomLineObjects,
    bottomLines,
    frameHint,
    recoveredHint,
    peeking,
    sublineSuspect,
    usedCollectorFallback,
    read:
      read ??
      (profile === "yugioh" && nameIndex
        ? nameFromYugiohEffect(nameIndex, bottomLines)
        : undefined),
    // why: the art hash samples from the card's printed top, so an upside-down card hashes the wrong end.
    artHash: input.upsideDown ? undefined : photo.artHash,
    faceSignature: systemCommerceCapabilities(game).faceSignatures ? photo.signature : undefined,
  }
}

// why: the live caller passes the candidate's earlier bottom lines too, so a strip read across frames still resolves the printing.
export function scanBottomHint(
  game: string,
  profile: CollectorScanProfile,
  name: string,
  bottomLines: readonly string[],
  frame: Pick<ScanFrameRead, "frameHint" | "recoveredHint">,
): CollectorHint {
  return {
    ...scanHintForCard(game, name, bottomLines),
    // why: a code read in the title band still has to resolve and confirm the printing, not just name it.
    ...(usesCardCodes(profile) ? frame.frameHint : {}),
    ...frame.recoveredHint,
  }
}

// why: fastEligible (adds alone) and voteSafe (a steady second frame adds it) ignore cooldown and vote history, which only the live session holds; replay must not claim them.
export function judgeScanFrame(input: {
  game: string
  profile: CollectorScanProfile
  frame: Pick<
    ScanFrameRead,
    "frameHint" | "rowsFromCardTop" | "hasBottomLines" | "artHash" | "peeking" | "sublineSuspect"
  >
  match: Pick<CardNameMatch, "similarity" | "matchedOneFace">
  bottomHint: CollectorHint
  lockedSet: string
  resolved: Pick<ResolvedScanPrinting, "printing" | "alternates">
  detected: boolean
}) {
  const { game, profile, frame, bottomHint, resolved } = input
  const printingLevelIdentity = Boolean(systemCommerceCapabilities(game).printingLevelIdentity)
  const usesCollectorCodes = usesCardCodes(profile)
  const evidence = printingEvidence(game, bottomHint, input.lockedSet, resolved.printing)
  const confirmedCode =
    Boolean(resolved.printing) &&
    bottomHint.collectorNumber?.trim().toUpperCase() ===
      resolved.printing?.collectorNumber?.trim().toUpperCase()
  const layoutSuspect = codeInTitleBand(
    frame.frameHint,
    frame.rowsFromCardTop,
    profile,
    frame.hasBottomLines,
  )
  const artRefuted = artRefutesCode({
    artHash: frame.artHash,
    printing: resolved.printing,
    alternates: resolved.alternates,
  })
  const ambiguousIdentity =
    usesCollectorCodes &&
    new Set(resolved.alternates.map((row) => row.cardId ?? row.printingId)).size > 1
  // why: one face of a split card is often a common word ("Start"), and games where many distinct cards share a base name (Pokémon) wait for 2 frames when no collector evidence is read yet so the bottom strip can lock in first.
  const fastEligible =
    !layoutSuspect &&
    !artRefuted &&
    (!ambiguousIdentity || confirmedCode) &&
    fastExactGate({
      similarity: input.match.similarity,
      matchedOneFace: input.match.matchedOneFace,
      detected: input.detected,
      printingLevelIdentity,
      usesCollectorCodes,
      confirmedCode,
      evidence,
    })
  const voteSafe = safeVoteAdd({
    printingLevelIdentity,
    usesCollectorCodes,
    collectorNumber: bottomHint.collectorNumber,
    conflictingNames: frame.peeking.length,
    sublineSuspect: frame.sublineSuspect,
    codeInTitleBand: layoutSuspect,
    artRefuted,
    ambiguousIdentity,
    confirmedCode,
  })
  return {
    evidence,
    confirmedCode,
    codeInTitleBand: layoutSuspect,
    artRefuted,
    ambiguousIdentity,
    fastEligible,
    voteSafe,
  }
}
