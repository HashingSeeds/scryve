import type { CardNameMatch } from "./cardNameMatch"
import { fastExactGate, type PrintingEvidence } from "./scanReconcile"

export type ResolvedPrintingLike =
  | {
      printingId?: string
      setCode?: string
      collectorNumber?: string
    }
  | undefined

export type ScanDecisionKind = "accept" | "candidate" | "no_detection"

export type ScanDecision = {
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
  read?: CardNameMatch
  usedCollectorFallback?: boolean
  hintCollectorNumber?: string
  hintSetCode?: string
  resolved?: {
    printing?: ResolvedPrintingLike
    artHashSelected?: boolean
  }
  evidence: PrintingEvidence
  sameCodePrintings?: { printingId: string }[]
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
  const accepted = input.usedCollectorFallback
    ? false
    : fastExactGate({
        similarity: input.read?.similarity ?? 0,
        matchedOneFace: input.read?.matchedOneFace,
        detected: true,
        printingLevelIdentity: input.printingLevelIdentity,
        evidence: input.evidence,
      })
  if (!accepted) {
    // why: the collector fallback, an art-only confirm, and a weak name read are all second-frame votes in production, which one replayed frame cannot cast.
    const siblings = (input.sameCodePrintings ?? []).length
    return {
      decision: "candidate",
      identity: "confirmed",
      printing: resolved.artHashSelected
        ? "confirmed"
        : siblings > 1
          ? "ambiguous"
          : input.hintCollectorNumber
            ? "confirmed"
            : "default",
      printingId: resolved.printing.printingId,
      basis: input.usedCollectorFallback ? "fallback" : input.hintCollectorNumber ? "code" : "name",
      ambiguousPrintings:
        siblings > 1 ? (input.sameCodePrintings ?? []).map((row) => row.printingId) : undefined,
      ...base,
      reason: "a live session votes across two steady frames before accepting",
    }
  }
  const siblings = (input.sameCodePrintings ?? []).length
  const basis: ScanDecision["basis"] = resolved.artHashSelected
    ? "art"
    : input.hintCollectorNumber
      ? "code"
      : "name"
  const printingState: ScanDecision["printing"] = resolved.artHashSelected
    ? "confirmed"
    : siblings > 1
      ? "ambiguous"
      : input.hintCollectorNumber
        ? "confirmed"
        : "default"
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
