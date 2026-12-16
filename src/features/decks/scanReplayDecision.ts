import type { CardNameMatch } from "./cardNameMatch"
import { fastExactGate, safeVoteAdd, type PrintingEvidence } from "./scanReconcile"

export type ResolvedPrintingLike =
  | {
      printingId?: string
      setCode?: string
      collectorNumber?: string
    }
  | undefined

export type ScanDecisionKind = "accept" | "candidate" | "no_detection"

export type CorrectedListLike = {
  scryfallId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  cardId?: string
  category?: string
  section?: string
  imageUrl?: string
  smallImageUrl?: string
}

export function correctedListEntry(input: {
  previous: CorrectedListLike
  update: {
    printingId: string
    setCode: string
    collectorNumber: string
    imageUrl?: string
    smallImageUrl?: string
  }
  game: string
  cardId?: string
  localCategory?: string
  landingSection: (card: { category?: string }, to: string) => string
}): CorrectedListLike {
  const { previous, update, game } = input
  const category =
    !previous.scryfallId && game === "onepiece" && input.cardId
      ? input.localCategory
      : previous.category
  const updated: CorrectedListLike = {
    ...previous,
    ...(previous.scryfallId
      ? { scryfallId: update.printingId }
      : {
          printingId: update.printingId,
          setCode: update.setCode,
          collectorNumber: update.collectorNumber,
          cardId: input.cardId ?? previous.cardId,
          category,
        }),
    imageUrl: update.imageUrl ?? previous.imageUrl,
    smallImageUrl: update.smallImageUrl ?? update.imageUrl ?? previous.smallImageUrl,
  }
  if (
    !previous.scryfallId &&
    previous.section !== undefined &&
    previous.section === input.landingSection(previous, "main")
  ) {
    updated.section = input.landingSection(updated, "main")
  }
  return updated
}

export type ScanDecision = {
  vote?: "eligible" | "blocked"
  decision: ScanDecisionKind
  identity: "confirmed" | "none"
  printing: "confirmed" | "ambiguous" | "default" | "none"
  printingId?: string
  basis?: "code" | "art" | "name" | "fallback"
  name?: string
  nameSimilarity?: number
  ambiguousPrintings?: string[]
  reason?: string
}

export function decideScan(input: {
  detected: boolean
  printingLevelIdentity: boolean
  stackedTitleLayout: boolean
  read?: CardNameMatch
  usedCollectorFallback?: boolean
  hintCollectorNumber?: string
  hintSetCode?: string
  conflictingNames?: number
  sublineSuspect?: boolean
  codeInTitleBand?: boolean
  artRefuted?: boolean
  ambiguousIdentity?: boolean
  confirmedCode?: boolean
  resolved?: {
    printing?: ResolvedPrintingLike
    artHashSelected?: boolean
  }
  evidence: PrintingEvidence
  sameCodePrintings?: { printingId: string; cardId?: string }[]
}): ScanDecision {
  const base = {
    name: input.read?.name,
    nameSimilarity: input.read?.similarity,
  }
  if (!input.detected) {
    return { decision: "no_detection", identity: "none", printing: "none", ...base }
  }
  if (!input.read && !input.usedCollectorFallback) {
    return {
      decision: "candidate",
      identity: "none",
      printing: "none",
      ...base,
      reason: "no name or collector read",
    }
  }
  const resolved = input.resolved
  if (!resolved?.printing) {
    return {
      decision: "candidate",
      identity: "none",
      printing: "none",
      ...base,
      reason: "no catalog printing matched the read",
    }
  }
  const voteSafe = safeVoteAdd({
    printingLevelIdentity: input.printingLevelIdentity,
    stackedTitleLayout: input.stackedTitleLayout,
    collectorNumber: input.hintCollectorNumber,
    conflictingNames: input.conflictingNames ?? 0,
    sublineSuspect: input.sublineSuspect,
    codeInTitleBand: input.codeInTitleBand,
    artRefuted: input.artRefuted,
    ambiguousIdentity: input.ambiguousIdentity,
    confirmedCode: input.confirmedCode,
  })
  const accepted =
    !input.usedCollectorFallback &&
    !input.codeInTitleBand &&
    !input.artRefuted &&
    (!input.ambiguousIdentity || input.confirmedCode) &&
    fastExactGate({
      similarity: input.read?.similarity ?? 0,
      matchedOneFace: input.read?.matchedOneFace,
      detected: true,
      printingLevelIdentity: input.printingLevelIdentity,
      evidence: input.evidence,
    }) &&
    voteSafe
  const vote: "eligible" | "blocked" = voteSafe ? "eligible" : "blocked"
  const siblings = (input.sameCodePrintings ?? []).length
  const variantOnly =
    siblings > 1 &&
    new Set((input.sameCodePrintings ?? []).map((row) => row.cardId ?? row.printingId)).size === 1
  const basis: ScanDecision["basis"] = input.usedCollectorFallback
    ? "fallback"
    : resolved.artHashSelected
      ? "art"
      : input.hintCollectorNumber
        ? "code"
        : "name"
  const printingState: ScanDecision["printing"] = resolved.artHashSelected
    ? "confirmed"
    : siblings > 1 && !variantOnly
      ? "ambiguous"
      : input.hintCollectorNumber && input.confirmedCode && !variantOnly
        ? "confirmed"
        : "default"
  if (!accepted) {
    return {
      decision: "candidate",
      vote,
      identity: "confirmed",
      printing: printingState,
      printingId: resolved.printing.printingId,
      basis,
      ambiguousPrintings:
        siblings > 1 ? (input.sameCodePrintings ?? []).map((row) => row.printingId) : undefined,
      ...base,
      reason:
        vote === "blocked"
          ? input.ambiguousIdentity
            ? "blocked: the name spans several distinct cards; needs code evidence"
            : (input.conflictingNames ?? 0) > 0
              ? "blocked: another name in the band also matched; needs code evidence"
              : input.sublineSuspect
                ? "blocked: the only matched row sits where a subline prints; needs code evidence"
                : "blocked: the collector code came from a wrong-layout read or the art refutes it"
          : "vote-eligible: a live session adds this on a second steady frame",
    }
  }
  return {
    decision: "accept",
    identity: "confirmed",
    printing: printingState,
    printingId: resolved.printing.printingId,
    basis,
    ambiguousPrintings:
      printingState === "ambiguous"
        ? (input.sameCodePrintings ?? []).map((row) => row.printingId)
        : undefined,
    ...base,
  }
}
