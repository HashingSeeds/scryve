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

export type ScanDecision = {
  // why: the replay cannot cast the second steady frame, so a candidate reports whether a live session's next frame would add or stay blocked by the same rule production applies.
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
  // why: only the production fast path accepts in one frame, and the vote-safety rule decides whether a live second frame could accept the read at all; a wrong-layout code or refuted art makes even the fast path's identity suspect.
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
  // why: the replay cannot cast the second steady frame, so a candidate reports whether that frame would be vote-eligible or blocked by the same rule production applies.
  const vote: "eligible" | "blocked" = voteSafe ? "eligible" : "blocked"
  const siblings = (input.sameCodePrintings ?? []).length
  // why: same-code siblings of one card are variants the picker resolves; only same-code siblings of different cards make the printing ambiguous.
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
      : input.hintCollectorNumber && !variantOnly
        ? "confirmed"
        : "default"
  if (!accepted) {
    // why: the collector fallback, an art-only confirm, a weak name read, and ambiguous name-only reads are all second-frame decisions in production, which one replayed frame cannot cast.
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
