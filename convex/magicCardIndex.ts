import { ConvexError, v } from "convex/values"

import { internalMutation, internalQuery } from "./_generated/server"
import type { QueryCtx } from "./_generated/server"
import { normalizeCardName } from "./lib/games/cards"
import { magicIndexCardValidator } from "./lib/magicIndex"

const INDEX_GAME = "magic-index"
const MAX_INDEX_BATCH = 200
const MAX_SWEEP_BATCH = 500

async function indexState(ctx: QueryCtx) {
  return await ctx.db
    .query("cardDatasetSyncs")
    .withIndex("by_game", (q) => q.eq("game", INDEX_GAME))
    .unique()
}

export const datasetSync = internalQuery({
  args: {},
  handler: async (ctx) => await indexState(ctx),
})

export const writeDatasetBatch = internalMutation({
  args: {
    version: v.string(),
    storedVersion: v.optional(v.string()),
    offset: v.number(),
    cards: v.array(magicIndexCardValidator),
  },
  handler: async (ctx, args) => {
    if (!args.version.trim())
      throw new ConvexError({ code: "invalid_version", message: "Missing index version" })
    if (!Number.isSafeInteger(args.offset) || args.offset < 0)
      throw new ConvexError({ code: "invalid_offset", message: "Invalid index offset" })
    if (args.cards.length > MAX_INDEX_BATCH)
      throw new ConvexError({ code: "batch_too_large", message: "Index batch is too large" })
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
      if (
        card.manaValue !== undefined &&
        (!Number.isFinite(card.manaValue) || card.manaValue < 0 || card.manaValue > 100)
      )
        throw new ConvexError({ code: "invalid_card", message: "Card mana value is invalid" })
      if (card.typeLine !== undefined && card.typeLine.length > 200)
        throw new ConvexError({ code: "invalid_card", message: "Card type line is too long" })
      if (card.colorIdentity !== undefined && !/^[WUBRG]*$/.test(card.colorIdentity))
        throw new ConvexError({ code: "invalid_card", message: "Card color identity is invalid" })
      if (card.legalFormats.length > 32)
        throw new ConvexError({ code: "invalid_card", message: "Card has too many legal formats" })
      const nameKey = normalizeCardName(name)
      const existing = await ctx.db
        .query("magicCardIndex")
        .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
        .first()
      const value = {
        version: args.version,
        name,
        nameKey,
        ...(card.manaValue === undefined ? {} : { manaValue: card.manaValue }),
        ...(card.typeLine ? { typeLine: card.typeLine } : {}),
        ...(card.colorIdentity === undefined ? {} : { colorIdentity: card.colorIdentity }),
        legalFormats: [...new Set(card.legalFormats)],
      }
      if (existing) await ctx.db.replace(existing._id, value)
      else await ctx.db.insert("magicCardIndex", value)
    }
    const nextIndex = args.offset + args.cards.length
    const value = {
      game: INDEX_GAME,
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
      .query("magicCardIndex")
      .withIndex("by_name_key")
      .paginate({ numItems: MAX_SWEEP_BATCH, cursor: args.cursor })
    for (const card of page.page) {
      if (card.version !== args.version) await ctx.db.delete(card._id)
    }
    if (page.isDone) {
      await ctx.db.replace(state._id, { game: INDEX_GAME, version: args.version })
      return { cursor: null }
    }
    await ctx.db.patch(state._id, {
      pending: { ...pending, sweepCursor: page.continueCursor },
    })
    return { cursor: page.continueCursor }
  },
})
