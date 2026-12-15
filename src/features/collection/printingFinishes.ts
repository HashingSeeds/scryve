import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { preferredFinish } from "./cardPricing"
import { systemCommerceCapabilities } from "./systemCapabilities"
import type { CardFinish } from "../../../convex/lib/cardPricing"

const POKEMON_FOIL_TREATMENTS = new Set([
  "cosmos holo",
  "galaxy foil",
  "cracked ice holo",
  "water web holo",
  "confetti holo",
  "mirror holo",
  "tinsel holo",
  "crosshatch holo",
  "sequin holo",
  "line holo",
  "sheen holo",
  "poké ball foil",
  "poke ball foil",
  "master ball foil",
])

export function isFoilTreatmentVariant(variant: string | undefined): boolean {
  if (!variant) return false
  const trimmed = variant.trim()
  if (!trimmed || trimmed.includes("·") || trimmed.includes("(")) return false
  const lower = trimmed.toLowerCase()
  return POKEMON_FOIL_TREATMENTS.has(lower) || lower.endsWith(" foil")
}

function collectorSegment(segment: string): string {
  return segment.trim().toLowerCase().replace(/^0+/, "") || "0"
}

export function sameCollectorIdentity(a: string, b: string): boolean {
  const [aNum = "", aDenom] = a.trim().toLowerCase().split("/")
  const [bNum = "", bDenom] = b.trim().toLowerCase().split("/")
  if (collectorSegment(aNum) !== collectorSegment(bNum)) return false
  if (aDenom && bDenom) return collectorSegment(aDenom) === collectorSegment(bDenom)
  return !aDenom && !bDenom
}

export function samePrintingSibling(
  game: string,
  a: Pick<CatalogPrinting, "setCode" | "collectorNumber">,
  b: Pick<CatalogPrinting, "setCode" | "collectorNumber">,
): boolean {
  if (systemCommerceCapabilities(game).printingLevelIdentity) {
    return sameCollectorIdentity(a.collectorNumber, b.collectorNumber)
  }
  return a.setCode.toLowerCase() === b.setCode.toLowerCase()
}

export interface FinishChoice {
  key: string
  finish: CardFinish
  variant?: string
  printing: CatalogPrinting
}

export function finishChoicesForPrinting(
  game: string,
  current: CatalogPrinting,
  allPrintings: readonly CatalogPrinting[],
  gameFinishes: readonly CardFinish[],
): FinishChoice[] {
  const currentIsFoilTreatment = isFoilTreatmentVariant(current.variant)
  // why: stamped retailer promos or championship decks stay locked to their own copy finishes instead of jumping back to the main set when tapping Finish.
  if (current.variant && !currentIsFoilTreatment) {
    return gameFinishes
      .filter((option) => current.finishes.includes(option))
      .map((finish) => ({ key: finish, finish, printing: current }))
  }

  const basePrinting = currentIsFoilTreatment
    ? (allPrintings.find(
        (candidate) => !candidate.variant && samePrintingSibling(game, current, candidate),
      ) ?? current)
    : current

  const choices: FinishChoice[] = []
  if (!basePrinting.variant) {
    for (const finish of gameFinishes) {
      if (basePrinting.finishes.includes(finish)) {
        choices.push({ key: finish, finish, printing: basePrinting })
      }
    }
  } else {
    choices.push({
      key: `variant:${basePrinting.variant.toLowerCase()}`,
      finish: preferredFinish(basePrinting, "foil"),
      variant: basePrinting.variant,
      printing: basePrinting,
    })
  }

  const seenVariants = new Set<string>(
    choices.flatMap((choice) => (choice.variant ? [choice.variant.toLowerCase()] : [])),
  )
  for (const candidate of allPrintings) {
    if (candidate.printingId === basePrinting.printingId) continue
    if (!isFoilTreatmentVariant(candidate.variant) || !candidate.variant) continue
    if (!samePrintingSibling(game, basePrinting, candidate)) continue
    const key = candidate.variant.toLowerCase()
    if (seenVariants.has(key)) continue
    seenVariants.add(key)
    choices.push({
      key: `variant:${key}`,
      finish: preferredFinish(candidate, "foil"),
      variant: candidate.variant,
      printing: candidate,
    })
  }
  return choices
}

export interface PickerFinishOption {
  key: string
  finish: CardFinish
  variant?: string
}

export function pickerFinishOptions(
  printings: readonly CatalogPrinting[],
  gameFinishes: readonly CardFinish[],
): PickerFinishOption[] {
  const standardFinishes =
    printings.length > 0
      ? gameFinishes.filter((option) =>
          printings.some(
            (printing) => printing.finishes.length === 0 || printing.finishes.includes(option),
          ),
        )
      : [...gameFinishes]
  const options: PickerFinishOption[] = (
    standardFinishes.length > 0 ? standardFinishes : [...gameFinishes]
  ).map((finish) => ({ key: finish, finish }))

  const seenVariants = new Set<string>()
  for (const printing of printings) {
    if (!isFoilTreatmentVariant(printing.variant) || !printing.variant) continue
    const lower = printing.variant.toLowerCase()
    if (seenVariants.has(lower)) continue
    seenVariants.add(lower)
    options.push({
      key: `variant:${lower}`,
      finish: preferredFinish(printing, "foil"),
      variant: printing.variant,
    })
  }
  return options
}

export function sortPrintingsForPicker(
  game: string,
  printings: readonly CatalogPrinting[],
  selectedPrintingId: string | undefined,
): CatalogPrinting[] {
  const current = selectedPrintingId
    ? printings.find((item) => item.printingId === selectedPrintingId)
    : undefined
  if (!current) return [...printings]
  const foilSiblings: CatalogPrinting[] = []
  const otherSiblings: CatalogPrinting[] = []
  const rest: CatalogPrinting[] = []
  for (const item of printings) {
    if (item.printingId === current.printingId) continue
    if (samePrintingSibling(game, current, item)) {
      if (isFoilTreatmentVariant(item.variant) || !item.variant) foilSiblings.push(item)
      else otherSiblings.push(item)
    } else {
      rest.push(item)
    }
  }
  return [current, ...foilSiblings, ...otherSiblings, ...rest]
}
