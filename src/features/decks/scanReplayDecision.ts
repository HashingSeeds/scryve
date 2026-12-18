import type { CardNameMatch } from "./cardNameMatch"
import type { ScanFrameJudgment } from "./scanFrame"

export type ResolvedPrintingLike =
  | {
      printingId?: string
      setCode?: string
      collectorNumber?: string
    }
  | undefined

export type ScanDecisionKind = "accept" | "candidate" | "no_detection"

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
  read?: CardNameMatch
  usedCollectorFallback?: boolean
  hintCollectorNumber?: string
  conflictingNames?: number
  sublineSuspect?: boolean
  resolved?: {
    printing?: ResolvedPrintingLike
    artHashSelected?: boolean
  }
  judgment?: Pick<
    ScanFrameJudgment,
    "fastEligible" | "voteSafe" | "ambiguousIdentity" | "confirmedCode"
  >
  sameCodePrintings?: { printingId: string; cardId?: string }[]
}): ScanDecision {
  const base = {
    name: input.read?.name,
    nameSimilarity: input.read?.similarity,
  }
  if (!input.read && !input.usedCollectorFallback) {
    if (!input.detected) {
      return { decision: "no_detection", identity: "none", printing: "none", ...base }
    }
    return {
      decision: "candidate",
      identity: "none",
      printing: "none",
      ...base,
      reason: "no name or collector read",
    }
  }
  const resolved = input.resolved
  const judgment = input.judgment
  if (!resolved?.printing || !judgment) {
    return {
      decision: "candidate",
      identity: "none",
      printing: "none",
      ...base,
      reason: "no catalog printing matched the read",
    }
  }
  const accepted = judgment.fastEligible
  const voteSafe = judgment.voteSafe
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
      : input.hintCollectorNumber && judgment.confirmedCode && !variantOnly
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
          ? judgment.ambiguousIdentity
            ? "blocked: the name spans several distinct cards; needs code evidence"
            : (input.conflictingNames ?? 0) > 0
              ? "blocked: another name in the band also matched; needs code evidence"
              : input.sublineSuspect
                ? "blocked: the only matched row sits where a subline prints; needs code evidence"
                : "blocked: the collector code came from a wrong-layout read or the art refutes it"
          : input.detected
            ? "vote-eligible: a live session adds this on a second steady frame"
            : "vote-only: no card outline; a live session adds this on a second steady frame",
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
