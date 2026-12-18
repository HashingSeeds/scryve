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
  identity: "confirmed" | "ambiguous" | "none"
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
    | "fastEligible"
    | "voteSafe"
    | "artRefuted"
    | "ambiguousIdentity"
    | "card"
    | "printing"
    | "viablePrintings"
  >
  /** why: ignored since judgment.viablePrintings replaced it; scripts/replay/match.ts still passes it until the benchmark drops it. */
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
      identity: judgment?.card ?? "none",
      printing: "none",
      ...base,
      reason: "no catalog printing matched the read",
    }
  }
  const accepted = judgment.fastEligible
  // why: a live session clears its votes on a frame whose art refutes the code, so that frame never reaches a second vote.
  const vote: "eligible" | "blocked" =
    judgment.voteSafe && !judgment.artRefuted ? "eligible" : "blocked"
  const basis: ScanDecision["basis"] = input.usedCollectorFallback
    ? "fallback"
    : resolved.artHashSelected
      ? "art"
      : input.hintCollectorNumber
        ? "code"
        : "name"
  const printingState = judgment.printing
  const ambiguousPrintings =
    printingState === "ambiguous" && judgment.viablePrintings.length > 1
      ? judgment.viablePrintings
      : undefined
  if (!accepted) {
    return {
      decision: "candidate",
      vote,
      identity: judgment.card,
      printing: printingState,
      printingId: resolved.printing.printingId,
      basis,
      ambiguousPrintings,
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
    identity: judgment.card,
    printing: printingState,
    printingId: resolved.printing.printingId,
    basis,
    ambiguousPrintings,
    ...base,
  }
}
