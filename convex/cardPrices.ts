import { ConvexError, v } from "convex/values"

import { internal } from "./_generated/api"
import { action } from "./_generated/server"
import { normalizeCardName } from "./lib/games/cards"

const MAX_PRICE_CARDS = 25

type PriceQuote = {
  cents: number
  scryfallId: string
  setCode?: string
  collectorNumber?: string
  tcgplayerId?: number
}

type PricedCard = {
  name: string
  found: boolean
  asOf?: number
  nonfoil?: PriceQuote
  foil?: PriceQuote
}

/** why: prices come from the app's own TCGPlayer pack synced into Convex, so the tool matches in-app prices. */
export const priceCards = action({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args): Promise<{ cards: PricedCard[] }> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity)
      throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
    if (args.names.length > MAX_PRICE_CARDS)
      throw new ConvexError({ code: "too_many_cards", message: "Price at most 25 cards at once" })
    const names = args.names.map((name) => name.trim())
    const keys = names.map((name) => normalizeCardName(name))
    const rows: Array<{
      nameKey: string
      name: string
      asOf: number
      nonfoil?: PriceQuote
      foil?: PriceQuote
    }> = await ctx.runQuery(internal.mtgCardPrices.lookup, { nameKeys: keys })
    const byKey = new Map(rows.map((row) => [row.nameKey, row]))
    return {
      cards: names.map((name, index) => {
        const row = byKey.get(keys[index]!)
        if (!row) return { name, found: false }
        return {
          name: row.name,
          found: true,
          asOf: row.asOf,
          ...(row.nonfoil === undefined ? {} : { nonfoil: row.nonfoil }),
          ...(row.foil === undefined ? {} : { foil: row.foil }),
        }
      }),
    }
  },
})
