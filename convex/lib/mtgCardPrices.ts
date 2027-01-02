import { v } from "convex/values"

import { priceCentsForFinish, type CardCondition, type CardFinish } from "./cardPricing"
import type { DecodedPrice, DecodedPrinting } from "./cardPricing"
import { normalizeCardName } from "./games/cards"

export const cardPricePrintingValidator = v.object({
  scryfallId: v.string(),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  tcgplayerId: v.optional(v.number()),
  usdCents: v.optional(v.number()),
  usdFoilCents: v.optional(v.number()),
  usdEtchedCents: v.optional(v.number()),
})

export const cardPriceRowValidator = v.object({
  name: v.string(),
  printings: v.array(cardPricePrintingValidator),
})

export type CardPricePrinting = {
  scryfallId: string
  setCode?: string
  collectorNumber?: string
  tcgplayerId?: number
  usdCents?: number
  usdFoilCents?: number
  usdEtchedCents?: number
}

export type CardPriceRow = {
  name: string
  printings: CardPricePrinting[]
}

export type PricePrintingSelector =
  { scryfallId: string } | { setCode: string; collectorNumber: string }

export type CardPriceFinish = Extract<CardFinish, "nonfoil" | "foil" | "etched">
export type CardPriceCondition = CardCondition

const positiveCents = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined

/** why: keep every priced printing so callers can price a chosen printing or condition; builders select the cheapest. */
export function buildMtgCardPriceRows(
  printings: readonly DecodedPrinting[],
  prices: readonly DecodedPrice[],
): CardPriceRow[] {
  const priceById = new Map(prices.map((price) => [price.printingId, price]))
  const byKey = new Map<string, CardPriceRow & { nameKey: string }>()
  for (const printing of printings) {
    const price = priceById.get(printing.printingId)
    if (!price) continue
    const usdCents = positiveCents(price.usdCents)
    const usdFoilCents = positiveCents(price.usdFoilCents)
    const usdEtchedCents = positiveCents(price.usdEtchedCents)
    if (usdCents === undefined && usdFoilCents === undefined && usdEtchedCents === undefined)
      continue
    const nameKey = normalizeCardName(printing.name)
    if (!nameKey) continue
    const row = byKey.get(nameKey) ?? { nameKey, name: printing.name, printings: [] }
    row.printings.push({
      scryfallId: printing.printingId,
      setCode: printing.setCode,
      collectorNumber: printing.collectorNumber,
      ...(printing.tcgplayerId === undefined ? {} : { tcgplayerId: printing.tcgplayerId }),
      ...(usdCents === undefined ? {} : { usdCents }),
      ...(usdFoilCents === undefined ? {} : { usdFoilCents }),
      ...(usdEtchedCents === undefined ? {} : { usdEtchedCents }),
    })
    byKey.set(nameKey, row)
  }
  return [...byKey.values()]
    .sort((left, right) =>
      left.nameKey < right.nameKey ? -1 : left.nameKey > right.nameKey ? 1 : 0,
    )
    .map(({ nameKey: _nameKey, ...row }) => row)
}

export function findPrinting(
  printings: readonly CardPricePrinting[],
  selector: PricePrintingSelector,
): CardPricePrinting | undefined {
  if ("scryfallId" in selector) {
    const wanted = selector.scryfallId.trim().toLowerCase()
    return printings.find((printing) => printing.scryfallId.toLowerCase() === wanted)
  }
  const setCode = selector.setCode.trim().toLowerCase()
  const collectorNumber = selector.collectorNumber.trim().toLowerCase()
  return printings.find(
    (printing) =>
      printing.setCode?.toLowerCase() === setCode &&
      printing.collectorNumber?.toLowerCase() === collectorNumber,
  )
}

export function quotePrinting(
  printings: readonly CardPricePrinting[],
  finish: CardPriceFinish,
  condition: CardPriceCondition,
) {
  let best: { cents: number; printing: CardPricePrinting } | undefined
  for (const printing of printings) {
    const cents = priceCentsForFinish(printing, finish, condition, "tcgplayer")
    if (cents === undefined || cents <= 0) continue
    if (
      !best ||
      cents < best.cents ||
      (cents === best.cents && printing.scryfallId < best.printing.scryfallId)
    )
      best = { cents, printing }
  }
  return best
}
