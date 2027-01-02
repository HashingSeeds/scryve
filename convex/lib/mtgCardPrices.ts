import { v } from "convex/values"

import type { DecodedPrice, DecodedPrinting } from "./cardPricing"
import { normalizeCardName } from "./games/cards"

export const cardPriceQuoteValidator = v.object({
  cents: v.number(),
  scryfallId: v.string(),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  tcgplayerId: v.optional(v.number()),
})

export const cardPriceRowValidator = v.object({
  name: v.string(),
  nonfoil: v.optional(cardPriceQuoteValidator),
  foil: v.optional(cardPriceQuoteValidator),
})

export type CardPriceQuote = {
  cents: number
  scryfallId: string
  setCode?: string
  collectorNumber?: string
  tcgplayerId?: number
}

export type CardPriceRow = {
  name: string
  nonfoil?: CardPriceQuote
  foil?: CardPriceQuote
}

function betterQuote(current: CardPriceQuote | undefined, next: CardPriceQuote) {
  if (!current) return true
  if (next.cents !== current.cents) return next.cents < current.cents
  return next.scryfallId < current.scryfallId
}

/** why: buy suggestions need one TCGPlayer price per card name; the cheapest near-mint printing matches what a player finds first. */
export function buildMtgCardPriceRows(
  printings: readonly DecodedPrinting[],
  prices: readonly DecodedPrice[],
): CardPriceRow[] {
  const priceById = new Map(prices.map((price) => [price.printingId, price]))
  const byKey = new Map<string, CardPriceRow & { nameKey: string }>()
  const quote = (
    printing: DecodedPrinting,
    cents: number | undefined,
  ): CardPriceQuote | undefined =>
    cents === undefined || cents <= 0
      ? undefined
      : {
          cents,
          scryfallId: printing.printingId,
          setCode: printing.setCode,
          collectorNumber: printing.collectorNumber,
          ...(printing.tcgplayerId === undefined ? {} : { tcgplayerId: printing.tcgplayerId }),
        }
  for (const printing of printings) {
    const price = priceById.get(printing.printingId)
    if (!price) continue
    const nonfoil = quote(printing, price.usdCents)
    const foil = quote(printing, price.usdFoilCents)
    if (!nonfoil && !foil) continue
    const nameKey = normalizeCardName(printing.name)
    if (!nameKey) continue
    const row = byKey.get(nameKey) ?? { nameKey, name: printing.name }
    if (nonfoil && betterQuote(row.nonfoil, nonfoil)) row.nonfoil = nonfoil
    if (foil && betterQuote(row.foil, foil)) row.foil = foil
    byKey.set(nameKey, row)
  }
  return [...byKey.values()]
    .sort((left, right) =>
      left.nameKey < right.nameKey ? -1 : left.nameKey > right.nameKey ? 1 : 0,
    )
    .map(({ nameKey: _nameKey, ...row }) => row)
}
