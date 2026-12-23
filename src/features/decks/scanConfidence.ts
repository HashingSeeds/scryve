import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { collectorKey, matchesVariantHint, type CollectorHint } from "./cardScan"
import type { ScanFrameJudgment } from "./scanFrame"
import type { CardFinish } from "../../../convex/lib/cardPricing"

export type ConfidenceLevel = "green" | "amber" | "red"
export type ConfidenceDimension = "card" | "printing" | "finish"

export type ScanConfidence = {
  card: ConfidenceLevel
  printing: ConfidenceLevel
  finish: ConfidenceLevel
}

export const CONFIDENT_SCAN: ScanConfidence = {
  card: "green",
  printing: "green",
  finish: "green",
}

const SEVERITY_RANK: Record<ConfidenceLevel, number> = {
  green: 0,
  amber: 1,
  red: 2,
}

export function overallConfidence(confidence: ScanConfidence): ConfidenceLevel {
  let worst: ConfidenceLevel = "green"
  if (SEVERITY_RANK[confidence.card] > SEVERITY_RANK[worst]) worst = confidence.card
  if (SEVERITY_RANK[confidence.printing] > SEVERITY_RANK[worst]) worst = confidence.printing
  if (SEVERITY_RANK[confidence.finish] > SEVERITY_RANK[worst]) worst = confidence.finish
  return worst
}

export function cardAndPrintingConfidence(confidence: ScanConfidence): ConfidenceLevel {
  return SEVERITY_RANK[confidence.card] >= SEVERITY_RANK[confidence.printing]
    ? confidence.card
    : confidence.printing
}

export function uncertainDimensions(
  confidence: ScanConfidence,
  level?: Exclude<ConfidenceLevel, "green">,
): ConfidenceDimension[] {
  const dims: ConfidenceDimension[] = []
  const matches = (value: ConfidenceLevel) => (level ? value === level : value !== "green")
  if (matches(confidence.card)) dims.push("card")
  if (matches(confidence.printing)) dims.push("printing")
  if (matches(confidence.finish)) dims.push("finish")
  return dims
}

export function targetedReviewDimension(
  confidence: ScanConfidence,
  actions: {
    canFixCard: boolean
    canPickPrinting: boolean
    canPickFinish: boolean
  },
): ConfidenceDimension | undefined {
  if (confidence.card === "red" && actions.canFixCard) return "card"
  if (confidence.printing === "red" && actions.canPickPrinting) return "printing"
  if (confidence.finish === "red" && actions.canPickFinish) return "finish"
  return undefined
}

export type ScanConfidenceInput = {
  judgment: Pick<
    ScanFrameJudgment,
    | "card"
    | "printing"
    | "viablePrintings"
    | "artRefuted"
    | "codeInTitleBand"
    | "voteSafe"
    | "typeOnly"
  >
  bottomHint?: Pick<
    CollectorHint,
    "setCode" | "collectorNumber" | "isFoilStar" | "isFirstEdition" | "variantHint"
  >
  printing?: Pick<
    CatalogPrinting,
    "printingId" | "setCode" | "collectorNumber" | "finishes" | "variant"
  >
  alternates?: readonly Pick<CatalogPrinting, "setCode" | "collectorNumber">[]
  alternateCount: number
  finish: CardFinish
  finishLocked: boolean
  finishChoiceCount: number
  foilStarSeen?: boolean
  firstEditionSeen?: boolean
  peekingCount?: number
  sublineSuspect?: boolean
}

export function assessScanConfidence(input: ScanConfidenceInput): ScanConfidence {
  const {
    judgment,
    bottomHint,
    printing,
    alternates,
    alternateCount,
    finish,
    finishLocked,
    finishChoiceCount,
    foilStarSeen,
    firstEditionSeen,
    peekingCount = 0,
    sublineSuspect = false,
  } = input

  let card: ConfidenceLevel
  if (
    judgment.artRefuted ||
    judgment.codeInTitleBand ||
    !judgment.voteSafe ||
    (judgment.card === "ambiguous" && (peekingCount > 0 || sublineSuspect))
  ) {
    card = "red"
  } else if (judgment.card === "ambiguous") {
    card = "amber"
  } else {
    card = "green"
  }

  const hintSet = bottomHint?.setCode?.trim().toLowerCase()
  const hintNumber = bottomHint?.collectorNumber ? collectorKey(bottomHint.collectorNumber) : ""
  const setConflict = Boolean(
    printing &&
    alternateCount > 1 &&
    hintSet &&
    printing.setCode &&
    hintSet !== printing.setCode.trim().toLowerCase() &&
    (!alternates || alternates.some((row) => row.setCode.trim().toLowerCase() === hintSet)),
  )
  const numberConflict = Boolean(
    printing &&
    alternateCount > 1 &&
    hintNumber &&
    printing.collectorNumber &&
    hintNumber !== collectorKey(printing.collectorNumber) &&
    (!alternates || alternates.some((row) => collectorKey(row.collectorNumber) === hintNumber)),
  )
  const noViablePrintings =
    alternateCount > 0 && judgment.viablePrintings.length === 0 && judgment.printing !== "none"

  let printingLevel: ConfidenceLevel
  if (judgment.artRefuted || setConflict || numberConflict || noViablePrintings) {
    printingLevel = "red"
  } else if (
    judgment.printing === "confirmed" ||
    (Boolean(printing) && alternateCount <= 1 && !judgment.typeOnly)
  ) {
    printingLevel = "green"
  } else {
    printingLevel = "amber"
  }

  const foilConflict = Boolean(
    foilStarSeen && (finish !== "foil" || (printing && !printing.finishes.includes("foil"))),
  )
  const firstEdConflict = Boolean(
    firstEditionSeen &&
    (finish !== "first_ed" || (printing && !printing.finishes.includes("first_ed"))),
  )
  const finishUnavailable = Boolean(
    printing && printing.finishes.length > 0 && !printing.finishes.includes(finish),
  )

  const variantHintMatched = Boolean(
    bottomHint?.variantHint &&
    printing &&
    matchesVariantHint(printing.variant, bottomHint.variantHint),
  )

  let finishLevel: ConfidenceLevel
  if (finishLocked) {
    finishLevel = "green"
  } else if (foilConflict || firstEdConflict || finishUnavailable) {
    finishLevel = "red"
  } else if (
    (Boolean(printing) && finishChoiceCount === 1) ||
    (foilStarSeen && finish === "foil") ||
    (variantHintMatched && finish === "foil") ||
    (firstEditionSeen && finish === "first_ed")
  ) {
    finishLevel = "green"
  } else {
    finishLevel = "amber"
  }

  return {
    card,
    printing: printingLevel,
    finish: finishLevel,
  }
}

export function refineScanConfidence(
  current: ScanConfidence,
  update: {
    printingConfirmed?: boolean
    printingAmbiguous?: boolean
    finishConfirmed?: boolean
    finishChoiceCount?: number
    finishLocked?: boolean
  },
): ScanConfidence {
  let printing = current.printing
  if (update.printingConfirmed) {
    printing = "green"
  } else if (update.printingAmbiguous && printing === "red") {
    printing = "amber"
  }

  let finish = current.finish
  if (update.finishConfirmed || update.finishLocked || update.finishChoiceCount === 1) {
    finish = "green"
  }

  if (printing === current.printing && finish === current.finish) return current
  return { ...current, printing, finish }
}

export function resolveConfidenceAfterEdit(
  current: ScanConfidence,
  edit: {
    card?: boolean
    printing?: boolean
    finish?: boolean
    finishChoiceCount?: number
    finishLocked?: boolean
  },
): ScanConfidence {
  const card = edit.card ? "green" : current.card
  const printing = edit.printing ? "green" : current.printing
  const finish =
    edit.finish || edit.finishLocked || edit.finishChoiceCount === 1 ? "green" : current.finish
  if (card === current.card && printing === current.printing && finish === current.finish) {
    return current
  }
  return { card, printing, finish }
}
