import { type Infer, v } from "convex/values"

export const MAX_TRADE_OFFER_CARDS = 300
export const MAX_TRADE_OFFER_WANTS = 60
export const TRADE_OFFER_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000

const card = v.object({
  name: v.string(),
  cardId: v.string(),
  quantity: v.number(),
  priceCents: v.optional(v.number()),
  imageUrl: v.optional(v.string()),
})

export const tradeOfferCardValidator = card.extend({
  printingId: v.string(),
  setCode: v.string(),
  collectorNumber: v.string(),
  finish: v.string(),
  condition: v.string(),
  language: v.string(),
})

/** why: a missing set or finish means any of them will do. */
export const tradeOfferWantValidator = card.extend({
  setCode: v.optional(v.string()),
  finish: v.optional(v.string()),
})

export type TradeOfferCard = Infer<typeof tradeOfferCardValidator>
export type TradeOfferWant = Infer<typeof tradeOfferWantValidator>
