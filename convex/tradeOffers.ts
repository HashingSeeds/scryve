import { HOUR, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, v } from "convex/values"

import { components, internal } from "./_generated/api"
import type { QueryCtx } from "./_generated/server"
import { internalMutation, mutation } from "./_generated/server"
import { requireUser } from "./lib/auth"
import { shareToken } from "./lib/deckShares"
import { publicUsernameFor } from "./lib/moderation"
import { safeHttpsCardUrl } from "./lib/pullLists"
import { isSystemId } from "./lib/systems"
import {
  MAX_TRADE_OFFER_CARDS,
  MAX_TRADE_OFFER_WANTS,
  TRADE_OFFER_LIFETIME_MS,
  tradeOfferCardValidator,
  tradeOfferWantValidator,
  type TradeOfferCard,
  type TradeOfferWant,
} from "./lib/tradeOffers"

const rateLimiter = new RateLimiter(components.rateLimiter, {
  publishTradeOffer: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
})

const MAX_TEXT_LENGTH = 200
const MAX_QUANTITY = 999
const MAX_PRICE_CENTS = 100_000_000

function cleanRow<T extends TradeOfferCard | TradeOfferWant>(row: T): T {
  const { imageUrl, ...clean } = row
  const fits = Object.values(clean).every(
    (value) => typeof value !== "string" || value.length <= MAX_TEXT_LENGTH,
  )
  const priced =
    row.priceCents === undefined ||
    (Number.isInteger(row.priceCents) && row.priceCents >= 0 && row.priceCents <= MAX_PRICE_CENTS)
  const counted =
    Number.isInteger(row.quantity) && row.quantity >= 1 && row.quantity <= MAX_QUANTITY
  if (!row.name.trim() || !fits || !priced || !counted)
    throw new ConvexError({
      code: "invalid_trade_card",
      message: "A card in this trade is invalid",
    })
  const safeUrl = safeHttpsCardUrl(imageUrl)
  return { ...clean, ...(safeUrl ? { imageUrl: safeUrl } : {}) } as T
}

/** why: a player has one link per game, so sharing again updates the link people already have and restarts its week. */
export const publish = mutation({
  args: {
    game: v.string(),
    wants: v.array(tradeOfferWantValidator),
    cards: v.array(tradeOfferCardValidator),
  },
  handler: async (ctx, { game, wants, cards }) => {
    const user = await requireUser(ctx)
    if (!(await rateLimiter.limit(ctx, "publishTradeOffer", { key: user._id })).ok)
      throw new ConvexError({
        code: "rate_limited",
        message: "Too many trades shared; try again later",
      })
    if (!isSystemId(game))
      throw new ConvexError({ code: "invalid_game", message: "Game system is invalid" })
    if (wants.length + cards.length === 0)
      throw new ConvexError({ code: "empty_trade", message: "Add a card to this trade" })
    if (wants.length > MAX_TRADE_OFFER_WANTS || cards.length > MAX_TRADE_OFFER_CARDS)
      throw new ConvexError({ code: "trade_too_large", message: "This trade has too many cards" })

    const now = Date.now()
    const content = {
      wants: wants.map(cleanRow),
      cards: cards.map(cleanRow),
      updatedAt: now,
      expiresAt: now + TRADE_OFFER_LIFETIME_MS,
    }
    const existing = await ctx.db
      .query("tradeOffers")
      .withIndex("by_ownerUserId_and_game", (q) => q.eq("ownerUserId", user._id).eq("game", game))
      .unique()
    const token = existing?.token ?? shareToken()
    const offerId =
      existing?._id ??
      (await ctx.db.insert("tradeOffers", { ownerUserId: user._id, game, token, ...content }))
    if (existing) await ctx.db.patch(existing._id, content)
    await ctx.scheduler.runAt(content.expiresAt, internal.tradeOffers.expire, { offerId })
    return { token, expiresAt: content.expiresAt }
  },
})

/** why: queries cannot watch the clock, so the offer is deleted when its week ends. Sharing again moves `expiresAt`, and the earlier job then leaves it alone. */
export const expire = internalMutation({
  args: { offerId: v.id("tradeOffers") },
  handler: async (ctx, { offerId }) => {
    const offer = await ctx.db.get(offerId)
    if (offer && offer.expiresAt <= Date.now()) await ctx.db.delete(offerId)
    return null
  },
})

export const revoke = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const user = await requireUser(ctx)
    const offer = await ctx.db
      .query("tradeOffers")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique()
    if (offer?.ownerUserId === user._id) await ctx.db.delete(offer._id)
    return null
  },
})

export async function loadTradeOfferByToken(ctx: QueryCtx, token: string) {
  const offer = await ctx.db
    .query("tradeOffers")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique()
  if (!offer) return null
  const owner = await ctx.db.get(offer.ownerUserId)
  if (!owner) return null
  const identity = await ctx.auth.getUserIdentity()
  const ownerName = publicUsernameFor(owner)
  return {
    token,
    game: offer.game,
    wants: offer.wants,
    cards: offer.cards,
    expiresAt: offer.expiresAt,
    isOwner: identity?.subject === owner.clerkUserId,
    ...(ownerName ? { ownerName } : {}),
  }
}
