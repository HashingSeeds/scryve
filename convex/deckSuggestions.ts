import { HOUR, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, v } from "convex/values"

import { components } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { assertDeckSize, saveVersionCards } from "./decks"
import { requireUser } from "./lib/auth"
import { DEFAULT_DECK_GAME } from "./lib/deckGames"
import { versionFingerprint } from "./lib/deckKeys"
import { suggestionCard, sharedDeckVersion } from "./lib/deckShares"
import { isBlockedBetween, publicUsernameFor } from "./lib/moderation"
import { MAX_DECK_CARDS } from "./lib/policy"

const limiter = new RateLimiter(components.rateLimiter, {
  suggestDeck: { kind: "fixed window", rate: 10, period: HOUR },
})

const PAGE = 20
const SCAN = 200

export const submit = mutation({
  args: { token: v.string(), fingerprint: v.string(), cards: v.array(suggestionCard) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const found = await sharedDeckVersion(ctx, args.token)
    if (!found || found.share.mode !== "suggest")
      throw new ConvexError({
        code: "shared_deck_not_found",
        message: "This deck is not accepting suggestions",
      })
    if (await isBlockedBetween(ctx, found.deck.ownerUserId, user._id))
      throw new ConvexError({ code: "shared_deck_not_found", message: "This deck is not shared" })
    const game = found.deck.game ?? DEFAULT_DECK_GAME
    if ((await versionFingerprint(ctx, found.version._id, game)) !== args.fingerprint)
      throw new ConvexError({
        code: "suggestion_stale",
        message: "This deck changed while you were editing; start your suggestion again",
      })
    assertDeckSize(args.cards, game)
    if (!(await limiter.limit(ctx, "suggestDeck", { key: user._id })).ok)
      throw new ConvexError({
        code: "rate_limited",
        message: "Too many suggestions; try again later",
      })
    const suggestion = {
      versionId: found.version._id,
      fingerprint: args.fingerprint,
      cards: args.cards,
      createdAt: Date.now(),
    }
    const earlier = await ctx.db
      .query("deckSuggestions")
      .withIndex("by_deckId_and_fromUserId_and_status", (q) =>
        q.eq("deckId", found.deck._id).eq("fromUserId", user._id).eq("status", "pending"),
      )
      .first()
    if (earlier) {
      await ctx.db.patch(earlier._id, suggestion)
      return { suggestionId: earlier._id }
    }
    return {
      suggestionId: await ctx.db.insert("deckSuggestions", {
        ...suggestion,
        deckId: found.deck._id,
        fromUserId: user._id,
        status: "pending",
      }),
    }
  },
})

async function pendingFor(ctx: QueryCtx, deckId: Id<"decks">, limit: number) {
  const user = await requireUser(ctx)
  const deck = await ctx.db.get(deckId)
  if (!deck || deck.ownerUserId !== user._id) return []
  const rows = await ctx.db
    .query("deckSuggestions")
    .withIndex("by_deckId_and_status", (q) => q.eq("deckId", deckId).eq("status", "pending"))
    .take(SCAN)
  const visible = []
  for (const row of rows) {
    if (visible.length === limit) break
    if (!(await isBlockedBetween(ctx, user._id, row.fromUserId))) visible.push(row)
  }
  return visible
}

export const pendingCount = query({
  args: { deckId: v.id("decks") },
  handler: async (ctx, args) => (await pendingFor(ctx, args.deckId, SCAN)).length,
})

async function versionCards(ctx: QueryCtx, versionId: Id<"deckVersions">) {
  const cards = await ctx.db
    .query("deckCards")
    .withIndex("by_deck_version", (q) => q.eq("deckVersionId", versionId))
    .take(MAX_DECK_CARDS)
  return cards.map(({ _id: _, _creationTime: __, deckVersionId: ___, ...card }) => card)
}

export const list = query({
  args: { deckId: v.id("decks") },
  handler: async (ctx, args) => {
    const rows = await pendingFor(ctx, args.deckId, PAGE)
    const bases = new Map<Id<"deckVersions">, ReturnType<typeof versionCards>>()
    return await Promise.all(
      rows.map(async (row) => {
        const base = bases.get(row.versionId) ?? versionCards(ctx, row.versionId)
        bases.set(row.versionId, base)
        const from = await ctx.db.get(row.fromUserId)
        return {
          _id: row._id,
          cards: row.cards,
          createdAt: row.createdAt,
          from: from ? publicUsernameFor(from) : undefined,
          base: await base,
        }
      }),
    )
  },
})

export const setStatus = mutation({
  args: {
    suggestionId: v.id("deckSuggestions"),
    status: v.union(v.literal("applied"), v.literal("dismissed")),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const suggestion = await ctx.db.get(args.suggestionId)
    const deck = suggestion ? await ctx.db.get(suggestion.deckId) : null
    if (!suggestion || !deck || deck.ownerUserId !== user._id)
      throw new ConvexError({ code: "deck_not_found", message: "Deck not found" })
    if (suggestion.status !== "pending")
      throw new ConvexError({
        code: "suggestion_resolved",
        message: "This suggestion was already handled",
      })
    if (args.status === "applied") {
      const game = deck.game ?? DEFAULT_DECK_GAME
      if ((await versionFingerprint(ctx, suggestion.versionId, game)) !== suggestion.fingerprint)
        throw new ConvexError({
          code: "suggestion_stale",
          message: "The deck changed after this suggestion was sent; dismiss it instead",
        })
      await saveVersionCards(ctx, deck, suggestion.versionId, suggestion.cards)
    }
    await ctx.db.patch(args.suggestionId, { status: args.status })
  },
})
