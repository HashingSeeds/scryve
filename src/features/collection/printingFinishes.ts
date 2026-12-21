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
  "mirage holo",
  "sparkle holo",
  "pixel holo",
  "energy symbol pattern",
  "energy symbol holo",
  "energy symbol foil",
  "poké ball foil",
  "poke ball foil",
  "poké ball pattern",
  "poke ball pattern",
  "master ball foil",
  "master ball pattern",
  "great ball foil",
  "great ball pattern",
  "ultra ball foil",
  "ultra ball pattern",
  "dusk ball",
  "dusk ball foil",
  "dusk ball pattern",
  "love ball",
  "love ball foil",
  "love ball pattern",
  "friend ball",
  "friend ball foil",
  "friend ball pattern",
  "quick ball",
  "quick ball foil",
  "quick ball pattern",
])

export function isFoilTreatmentVariant(variant: string | undefined): boolean {
  if (!variant) return false
  const trimmed = variant.trim()
  if (!trimmed || trimmed.includes("·") || trimmed.includes("(")) return false
  const lower = trimmed.toLowerCase()
  return POKEMON_FOIL_TREATMENTS.has(lower) || lower.endsWith(" foil")
}

export function copyVariant(
  printing: Pick<CatalogPrinting, "variant" | "finishes">,
  finish: CardFinish,
): string | undefined {
  const treatedFinishOnly =
    finish === "nonfoil" &&
    printing.finishes.some((option) => option !== "nonfoil") &&
    isFoilTreatmentVariant(printing.variant)
  return treatedFinishOnly ? undefined : printing.variant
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
  const siblings = allPrintings.filter(
    (candidate) =>
      candidate.printingId === current.printingId || samePrintingSibling(game, current, candidate),
  )
  if (!siblings.some((candidate) => candidate.printingId === current.printingId)) {
    siblings.unshift(current)
  }
  const basePrinting =
    !current.variant || (current.finishes.includes("nonfoil") && !copyVariant(current, "nonfoil"))
      ? current
      : siblings.find((candidate) => !candidate.variant)

  const choices: FinishChoice[] = []
  if (basePrinting) {
    for (const finish of gameFinishes) {
      if (basePrinting.finishes.includes(finish) && !copyVariant(basePrinting, finish)) {
        choices.push({ key: finish, finish, printing: basePrinting })
      }
    }
  }

  const seenVariants = new Set<string>()
  const orderedSiblings = [
    ...siblings.filter((candidate) => candidate.printingId === current.printingId),
    ...siblings.filter((candidate) => candidate.printingId !== current.printingId),
  ]
  for (const candidate of orderedSiblings) {
    if (!candidate.variant) continue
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
  prioritize?: { game: string; printing?: CatalogPrinting },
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
  const anchor = prioritize?.printing
  if (!anchor || options.length <= 1) return options
  const siblings = printings.filter(
    (candidate) =>
      candidate.printingId === anchor.printingId ||
      samePrintingSibling(prioritize.game, anchor, candidate),
  )
  if (siblings.length === 0) return options
  const matchesSibling = (option: PickerFinishOption) => {
    if (option.variant) {
      const target = option.variant.toLowerCase()
      return siblings.some((item) => item.variant?.toLowerCase() === target)
    }
    return siblings.some(
      (item) =>
        (item.finishes.length === 0 || item.finishes.includes(option.finish)) &&
        !(option.finish === "foil" && isFoilTreatmentVariant(item.variant)),
    )
  }
  const preferred: PickerFinishOption[] = []
  const rest: PickerFinishOption[] = []
  for (const option of options) {
    if (matchesSibling(option)) preferred.push(option)
    else rest.push(option)
  }
  return [...preferred, ...rest]
}

export function sortPrintingsForPicker(
  game: string,
  printings: readonly CatalogPrinting[],
  selectedPrintingId: string | undefined,
  anchorPrinting?: CatalogPrinting,
): CatalogPrinting[] {
  const inRows = selectedPrintingId
    ? printings.find((item) => item.printingId === selectedPrintingId)
    : undefined
  const current = inRows ?? anchorPrinting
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
  return inRows
    ? [inRows, ...foilSiblings, ...otherSiblings, ...rest]
    : [...foilSiblings, ...otherSiblings, ...rest]
}

export function likelyPrintingsFirst(
  printings: readonly CatalogPrinting[],
  likelyPrintingIds: readonly string[],
): CatalogPrinting[] {
  const byId = new Map(printings.map((item) => [item.printingId, item]))
  const likely = likelyPrintingIds.flatMap((id) => byId.get(id) ?? [])
  return [...likely, ...printings.filter((item) => !likely.includes(item))]
}

export interface PrintingFinishGroup {
  key: string
  finish: CardFinish
  variant?: string
  isActive: boolean
  printings: CatalogPrinting[]
}

function fallbackFinishForPrinting(
  printing: Pick<CatalogPrinting, "finishes">,
  gameFinishes: readonly CardFinish[],
  preferFoil: boolean,
): CardFinish {
  if (preferFoil && printing.finishes.includes("foil")) return "foil"
  const listed = gameFinishes.find((option) => printing.finishes.includes(option))
  return listed ?? preferredFinish(printing)
}

function matchesActiveFinish(
  printing: Pick<CatalogPrinting, "finishes" | "variant">,
  activeFinish: CardFinish,
  activeVariant: string | undefined,
): boolean {
  const activeVariantKey = activeVariant?.toLowerCase()
  return activeVariantKey
    ? printing.variant?.toLowerCase() === activeVariantKey
    : (printing.finishes.length === 0 || printing.finishes.includes(activeFinish)) &&
        !(activeFinish === "foil" && printing.variant && isFoilTreatmentVariant(printing.variant))
}

export function resolvePrintingFinish(
  printing: Pick<CatalogPrinting, "finishes" | "variant">,
  activeFinish: CardFinish,
  activeVariant: string | undefined,
  gameFinishes: readonly CardFinish[],
): CardFinish {
  if (matchesActiveFinish(printing, activeFinish, activeVariant)) {
    return activeVariant ? preferredFinish(printing, "foil") : activeFinish
  }
  if (printing.variant && isFoilTreatmentVariant(printing.variant)) {
    return preferredFinish(printing, "foil")
  }
  return fallbackFinishForPrinting(printing, gameFinishes, Boolean(activeVariant))
}

export function groupPrintingsByFinish(
  printings: readonly CatalogPrinting[],
  activeFinish: CardFinish,
  activeVariant: string | undefined,
  gameFinishes: readonly CardFinish[],
): PrintingFinishGroup[] {
  if (printings.length === 0) return []
  const activeVariantKey = activeVariant?.toLowerCase()
  const activeKey = activeVariantKey ? `variant:${activeVariantKey}` : activeFinish
  const activeGroup: PrintingFinishGroup = {
    key: activeKey,
    finish: activeVariant ? "foil" : activeFinish,
    ...(activeVariant ? { variant: activeVariant } : {}),
    isActive: true,
    printings: [],
  }
  const standardGroups = new Map<CardFinish, PrintingFinishGroup>()
  const variantGroups = new Map<string, PrintingFinishGroup>()

  for (const printing of printings) {
    if (matchesActiveFinish(printing, activeFinish, activeVariant)) {
      activeGroup.printings.push(printing)
      continue
    }
    const resolvedFinish = resolvePrintingFinish(
      printing,
      activeFinish,
      activeVariant,
      gameFinishes,
    )
    if (printing.variant && isFoilTreatmentVariant(printing.variant)) {
      const key = printing.variant.toLowerCase()
      let group = variantGroups.get(key)
      if (!group) {
        group = {
          key: `variant:${key}`,
          finish: resolvedFinish,
          variant: printing.variant,
          isActive: false,
          printings: [],
        }
        variantGroups.set(key, group)
      }
      group.printings.push(printing)
      continue
    }
    let group = standardGroups.get(resolvedFinish)
    if (!group) {
      group = {
        key: resolvedFinish,
        finish: resolvedFinish,
        isActive: false,
        printings: [],
      }
      standardGroups.set(resolvedFinish, group)
    }
    group.printings.push(printing)
  }

  const ordered: PrintingFinishGroup[] = []
  if (activeGroup.printings.length > 0) ordered.push(activeGroup)
  for (const finish of gameFinishes) {
    const group = standardGroups.get(finish)
    if (group) {
      ordered.push(group)
      standardGroups.delete(finish)
    }
  }
  for (const group of standardGroups.values()) ordered.push(group)
  for (const group of variantGroups.values()) ordered.push(group)
  return ordered
}
