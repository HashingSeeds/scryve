import { ConvexError, v } from "convex/values"

import { internal } from "./_generated/api"
import { action } from "./_generated/server"
import { limitCardLookup } from "./lib/deckRateLimits"
import { fetchScryfall, objectRecord } from "./lib/scryfall"

const PRICE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_PRICE_CARDS = 25

type CardPrice = {
  scryfallId: string
  usdCents?: number
  usdFoilCents?: number
  fetchedAt: number
}

type PricedCard = {
  scryfallId: string
  usdCents?: number
  usdFoilCents?: number
  fetchedAt: number | null
}

function centsFromUsd(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return undefined
  const dollars = Number(value)
  if (!Number.isFinite(dollars) || dollars < 0) return undefined
  return Math.round(dollars * 100)
}

/** why: MVP price source is Scryfall; swap this action to the app's TCGPlayer price pack without changing the tool shape. */
export const priceCards = action({
  args: { scryfallIds: v.array(v.string()) },
  handler: async (ctx, args): Promise<PricedCard[]> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity)
      throw new ConvexError({ code: "unauthenticated", message: "Authentication required" })
    if (args.scryfallIds.length > MAX_PRICE_CARDS)
      throw new ConvexError({ code: "too_many_cards", message: "Price at most 25 cards at once" })
    const ids = [
      ...new Set(
        args.scryfallIds
          .map((id) => id.trim().toLowerCase())
          .filter((id) => /^[0-9a-f-]{36}$/.test(id)),
      ),
    ]
    if (ids.length === 0) return []
    const now = Date.now()
    const cached: CardPrice[] = await ctx.runQuery(internal.deckMcp.cachedPrices, {
      scryfallIds: ids,
    })
    const prices = new Map(cached.map((price) => [price.scryfallId, price]))
    const stale = ids.filter((id) => {
      const cachedPrice = prices.get(id)
      return !cachedPrice || now - cachedPrice.fetchedAt >= PRICE_TTL_MS
    })
    if (stale.length > 0) {
      await limitCardLookup(ctx)
      const response = await fetchScryfall(ctx, "/cards/collection", {
        method: "POST",
        body: JSON.stringify({ identifiers: stale.map((id) => ({ id })) }),
      })
      if (response.status === 429)
        throw new ConvexError({
          code: "scryfall_rate_limited",
          message: "Scryfall requests are paused. Try again shortly.",
        })
      if (!response.ok)
        throw new ConvexError({
          code: "scryfall_unavailable",
          message: "Price lookup is temporarily unavailable",
        })
      const payload = objectRecord(await response.json().catch(() => null))
      const items = Array.isArray(payload?.data) ? payload.data : []
      const fresh: CardPrice[] = []
      for (const item of items) {
        const card = objectRecord(item)
        const id = typeof card?.id === "string" ? card.id.toLowerCase() : ""
        if (!id || !stale.includes(id)) continue
        const cardPrices = objectRecord(card?.prices)
        const usdCents = centsFromUsd(cardPrices?.usd)
        const usdFoilCents = centsFromUsd(cardPrices?.usd_foil)
        fresh.push({
          scryfallId: id,
          ...(usdCents === undefined ? {} : { usdCents }),
          ...(usdFoilCents === undefined ? {} : { usdFoilCents }),
          fetchedAt: now,
        })
      }
      if (fresh.length > 0) {
        await ctx.runMutation(internal.deckMcp.cachePrices, { prices: fresh })
        for (const price of fresh) prices.set(price.scryfallId, price)
      }
    }
    return ids.map((id) => {
      const price = prices.get(id)
      return {
        scryfallId: id,
        ...(price?.usdCents === undefined ? {} : { usdCents: price.usdCents }),
        ...(price?.usdFoilCents === undefined ? {} : { usdFoilCents: price.usdFoilCents }),
        fetchedAt: price?.fetchedAt ?? null,
      }
    })
  },
})
