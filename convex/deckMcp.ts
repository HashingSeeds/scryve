import { paginationOptsValidator } from "convex/server"
import { ConvexError, v } from "convex/values"

import { internalMutation, internalQuery } from "./_generated/server"
import type { QueryCtx } from "./_generated/server"
import { requireUser } from "./lib/auth"
import { hasFeature, PREMIUM_FEATURES } from "./lib/entitlements"
import { normalizeCardName } from "./lib/games/cards"

const MAX_METADATA_KEYS = 600

async function requireProUser(ctx: QueryCtx) {
  const user = await requireUser(ctx)
  if (!(await hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit)))
    throw new ConvexError({ code: "pro_required", message: "Pro is required to sync" })
  return user
}

export const ownedCards = internalQuery({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireProUser(ctx)
    const owned: { name: string; quantity: number }[] = []
    for (const key of new Set(args.names.map((name) => normalizeCardName(name)))) {
      if (!key) continue
      const rows = await ctx.db
        .query("collectionCards")
        .withIndex("by_owner_and_name_key", (q) => q.eq("ownerUserId", user._id).eq("nameKey", key))
        .take(20)
      if (rows.length === 0) continue
      owned.push({
        name: rows[0]!.name,
        quantity: rows.reduce((total, row) => total + row.quantity, 0),
      })
    }
    return { owned, truncated: false }
  },
})

export const ownedCardsPage = internalQuery({
  args: { game: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const user = await requireProUser(ctx)
    const { numItems, endCursor } = args.paginationOpts
    if (!Number.isSafeInteger(numItems) || numItems < 1 || numItems > 500 || endCursor != null)
      throw new ConvexError({
        code: "invalid_page_size",
        message: "Request 1–500 cards per page",
      })
    const result = await ctx.db
      .query("collectionCards")
      .withIndex("by_owner_and_game_and_name_key", (q) =>
        q.eq("ownerUserId", user._id).eq("game", args.game),
      )
      .paginate(args.paginationOpts)
    return {
      ...result,
      page: result.page.map((card) => ({
        nameKey: card.nameKey,
        name: card.name,
        quantity: card.quantity,
        ...(card.manaValue === undefined ? {} : { manaValue: card.manaValue }),
        ...(card.typeLine === undefined ? {} : { typeLine: card.typeLine }),
        ...(card.colorIdentity === undefined ? {} : { colorIdentity: card.colorIdentity }),
      })),
    }
  },
})

export const cardIndexMetadata = internalQuery({
  args: { nameKeys: v.array(v.string()) },
  handler: async (ctx, args) => {
    await requireUser(ctx)
    const keys = [...new Set(args.nameKeys)]
    if (keys.length > MAX_METADATA_KEYS)
      throw new ConvexError({ code: "too_many_cards", message: "Too many cards requested at once" })
    const found: {
      nameKey: string
      manaValue?: number
      typeLine?: string
      colorIdentity?: string
      legalFormats: string[]
    }[] = []
    for (const nameKey of keys) {
      const card = await ctx.db
        .query("magicCardIndex")
        .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
        .first()
      if (!card) continue
      found.push({
        nameKey,
        ...(card.manaValue === undefined ? {} : { manaValue: card.manaValue }),
        ...(card.typeLine === undefined ? {} : { typeLine: card.typeLine }),
        ...(card.colorIdentity === undefined ? {} : { colorIdentity: card.colorIdentity }),
        legalFormats: card.legalFormats,
      })
    }
    return found
  },
})

export const cachedPrices = internalQuery({
  args: { scryfallIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const found: {
      scryfallId: string
      usdCents?: number
      usdFoilCents?: number
      fetchedAt: number
    }[] = []
    for (const scryfallId of args.scryfallIds) {
      const price = await ctx.db
        .query("cardPrices")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", scryfallId))
        .first()
      if (!price) continue
      found.push({
        scryfallId: price.scryfallId,
        ...(price.usdCents === undefined ? {} : { usdCents: price.usdCents }),
        ...(price.usdFoilCents === undefined ? {} : { usdFoilCents: price.usdFoilCents }),
        fetchedAt: price.fetchedAt,
      })
    }
    return found
  },
})

export const cachePrices = internalMutation({
  args: {
    prices: v.array(
      v.object({
        scryfallId: v.string(),
        usdCents: v.optional(v.number()),
        usdFoilCents: v.optional(v.number()),
        fetchedAt: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    for (const price of args.prices) {
      const existing = await ctx.db
        .query("cardPrices")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", price.scryfallId))
        .first()
      const value = {
        scryfallId: price.scryfallId,
        ...(price.usdCents === undefined ? {} : { usdCents: price.usdCents }),
        ...(price.usdFoilCents === undefined ? {} : { usdFoilCents: price.usdFoilCents }),
        fetchedAt: price.fetchedAt,
      }
      if (existing) await ctx.db.replace(existing._id, value)
      else await ctx.db.insert("cardPrices", value)
    }
    return null
  },
})
