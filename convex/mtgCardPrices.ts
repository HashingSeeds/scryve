import { ConvexError, v } from "convex/values"

import { internalMutation, internalQuery } from "./_generated/server"
import type { QueryCtx } from "./_generated/server"
import { normalizeCardName } from "./lib/games/cards"
import { cardPriceRowValidator } from "./lib/mtgCardPrices"

const PRICE_INDEX_GAME = "mtg-card-prices"
const MAX_PRICE_BATCH = 200
const MAX_PRICE_SWEEP_BATCH = 500

async function indexState(ctx: QueryCtx) {
  return await ctx.db
    .query("cardDatasetSyncs")
    .withIndex("by_game", (q) => q.eq("game", PRICE_INDEX_GAME))
    .unique()
}

export const datasetSync = internalQuery({
  args: {},
  handler: async (ctx) => await indexState(ctx),
})

export const writeDatasetBatch = internalMutation({
  args: {
    version: v.string(),
    asOf: v.number(),
    storedVersion: v.optional(v.string()),
    offset: v.number(),
    cards: v.array(cardPriceRowValidator),
  },
  handler: async (ctx, args) => {
    if (!args.version.trim())
      throw new ConvexError({ code: "invalid_version", message: "Missing price version" })
    if (!Number.isFinite(args.asOf))
      throw new ConvexError({ code: "invalid_as_of", message: "Invalid price timestamp" })
    if (!Number.isSafeInteger(args.offset) || args.offset < 0)
      throw new ConvexError({ code: "invalid_offset", message: "Invalid price offset" })
    if (args.cards.length > MAX_PRICE_BATCH)
      throw new ConvexError({ code: "batch_too_large", message: "Price batch is too large" })
    const state = await indexState(ctx)
    const pending = state?.pending
    const resume = pending?.version === args.version && args.offset === pending.nextIndex
    const restart = args.offset === 0 && state?.version === args.storedVersion
    if (!resume && !restart) return null
    const startedAt = resume ? pending.startedAt : Date.now()
    for (const card of args.cards) {
      const name = card.name.trim()
      if (!name || name.length > 300)
        throw new ConvexError({ code: "invalid_card", message: "Card name is invalid" })
      for (const quote of [card.nonfoil, card.foil]) {
        if (quote && (!Number.isFinite(quote.cents) || quote.cents <= 0))
          throw new ConvexError({ code: "invalid_price", message: "Card price is invalid" })
      }
      const nameKey = normalizeCardName(name)
      if (!nameKey) throw new ConvexError({ code: "invalid_card", message: "Card name is invalid" })
      const existing = await ctx.db
        .query("mtgCardPrices")
        .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
        .first()
      const value = {
        version: args.version,
        asOf: args.asOf,
        name,
        nameKey,
        ...(card.nonfoil === undefined ? {} : { nonfoil: card.nonfoil }),
        ...(card.foil === undefined ? {} : { foil: card.foil }),
      }
      if (existing) await ctx.db.replace(existing._id, value)
      else await ctx.db.insert("mtgCardPrices", value)
    }
    const nextIndex = args.offset + args.cards.length
    const value = {
      game: PRICE_INDEX_GAME,
      ...(state?.version === undefined ? {} : { version: state.version }),
      pending: { version: args.version, nextIndex, startedAt },
    }
    if (state) await ctx.db.replace(state._id, value)
    else await ctx.db.insert("cardDatasetSyncs", value)
    return nextIndex
  },
})

export const sweepDatasetBatch = internalMutation({
  args: {
    version: v.string(),
    total: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const state = await indexState(ctx)
    const pending = state?.pending
    if (
      !state ||
      pending?.version !== args.version ||
      pending.nextIndex < args.total ||
      (pending.sweepCursor ?? null) !== args.cursor
    )
      return null
    const page = await ctx.db
      .query("mtgCardPrices")
      .withIndex("by_name_key")
      .paginate({ numItems: MAX_PRICE_SWEEP_BATCH, cursor: args.cursor })
    for (const card of page.page) {
      if (card.version !== args.version) await ctx.db.delete(card._id)
    }
    if (page.isDone) {
      await ctx.db.replace(state._id, { game: PRICE_INDEX_GAME, version: args.version })
      return { cursor: null }
    }
    await ctx.db.patch(state._id, {
      pending: { ...pending, sweepCursor: page.continueCursor },
    })
    return { cursor: page.continueCursor }
  },
})

export const lookup = internalQuery({
  args: { nameKeys: v.array(v.string()) },
  handler: async (ctx, args) => {
    const found: {
      nameKey: string
      name: string
      asOf: number
      nonfoil?: {
        cents: number
        scryfallId: string
        setCode?: string
        collectorNumber?: string
        tcgplayerId?: number
      }
      foil?: {
        cents: number
        scryfallId: string
        setCode?: string
        collectorNumber?: string
        tcgplayerId?: number
      }
    }[] = []
    for (const nameKey of new Set(args.nameKeys)) {
      const card = await ctx.db
        .query("mtgCardPrices")
        .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
        .first()
      if (!card) continue
      found.push({
        nameKey,
        name: card.name,
        asOf: card.asOf,
        ...(card.nonfoil === undefined ? {} : { nonfoil: card.nonfoil }),
        ...(card.foil === undefined ? {} : { foil: card.foil }),
      })
    }
    return found
  },
})
