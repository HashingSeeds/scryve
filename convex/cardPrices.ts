import { ConvexError, v } from "convex/values"

import { internal } from "./_generated/api"
import { action } from "./_generated/server"
import { priceCentsForFinish } from "./lib/cardPricing"
import { normalizeCardName } from "./lib/games/cards"
import {
  findPrinting,
  quotePrinting,
  type CardPriceCondition,
  type CardPriceFinish,
  type CardPricePrinting,
} from "./lib/mtgCardPrices"

const MAX_PRICE_CARDS = 25

const conditionValidator = v.union(
  v.literal("NM"),
  v.literal("LP"),
  v.literal("MP"),
  v.literal("HP"),
  v.literal("DMG"),
)
const finishValidator = v.union(v.literal("nonfoil"), v.literal("foil"), v.literal("etched"))
const printingValidator = v.union(
  v.object({ scryfallId: v.string() }),
  v.object({ setCode: v.string(), collectorNumber: v.string() }),
)

type QuotedPrinting = {
  scryfallId: string
  setCode?: string
  collectorNumber?: string
  tcgplayerId?: number
}

type PricedCard = {
  name: string
  found: boolean
  condition: CardPriceCondition
  finish: CardPriceFinish
  priceCents: number | null
  asOf: number | null
  printing: QuotedPrinting | null
  error?: "printing_not_found" | "no_price_for_finish"
}

function printingSummary(printing: CardPricePrinting): QuotedPrinting {
  return {
    scryfallId: printing.scryfallId,
    ...(printing.setCode === undefined ? {} : { setCode: printing.setCode }),
    ...(printing.collectorNumber === undefined
      ? {}
      : { collectorNumber: printing.collectorNumber }),
    ...(printing.tcgplayerId === undefined ? {} : { tcgplayerId: printing.tcgplayerId }),
  }
}

/** why: prices come from the app's own TCGPlayer pack synced into Convex, so the tool matches in-app prices and condition rules. */
export const priceCards = action({
  args: {
    cards: v.array(
      v.object({
        name: v.string(),
        condition: conditionValidator,
        finish: finishValidator,
        printing: v.optional(printingValidator),
      }),
    ),
  },
  handler: async (ctx, args): Promise<{ cards: PricedCard[] }> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity)
      throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
    if (args.cards.length > MAX_PRICE_CARDS)
      throw new ConvexError({ code: "too_many_cards", message: "Price at most 25 cards at once" })
    const keys = args.cards.map((card) => normalizeCardName(card.name.trim()))
    const rows: Array<{
      nameKey: string
      name: string
      asOf: number
      printings: CardPricePrinting[]
    }> = await ctx.runQuery(internal.mtgCardPrices.lookup, { nameKeys: keys })
    const byKey = new Map(rows.map((row) => [row.nameKey, row]))
    return {
      cards: args.cards.map((request, index) => {
        const base = {
          name: request.name.trim(),
          condition: request.condition,
          finish: request.finish,
        }
        const row = byKey.get(keys[index]!)
        if (!row)
          return {
            ...base,
            found: false,
            priceCents: null,
            asOf: null,
            printing: null,
          }
        const cardBase = { ...base, name: row.name, found: true, asOf: row.asOf }
        if (request.printing) {
          const matched = findPrinting(row.printings, request.printing)
          if (!matched)
            return {
              ...cardBase,
              priceCents: null,
              printing: null,
              error: "printing_not_found" as const,
            }
          const cents = priceCentsForFinish(matched, request.finish, request.condition, "tcgplayer")
          if (cents === undefined || cents <= 0)
            return {
              ...cardBase,
              priceCents: null,
              printing: null,
              error: "no_price_for_finish" as const,
            }
          return { ...cardBase, priceCents: cents, printing: printingSummary(matched) }
        }
        const quote = quotePrinting(row.printings, request.finish, request.condition)
        if (!quote)
          return {
            ...cardBase,
            priceCents: null,
            printing: null,
            error: "no_price_for_finish" as const,
          }
        return { ...cardBase, priceCents: quote.cents, printing: printingSummary(quote.printing) }
      }),
    }
  },
})
