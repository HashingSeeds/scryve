import { v } from "convex/values"

import { internalMutation, query } from "./_generated/server"
import { requireUser } from "./lib/auth"
import { hasFeature, PREMIUM_FEATURES } from "./lib/entitlements"

export const current = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx)
    const [proDecksLimit, deckVersions, vendor, store] = await Promise.all([
      hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit),
      hasFeature(ctx, user, PREMIUM_FEATURES.deckVersions),
      hasFeature(ctx, user, PREMIUM_FEATURES.vendor),
      hasFeature(ctx, user, PREMIUM_FEATURES.store),
    ])
    return {
      // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code -- History is free; `true` keeps installed clients from showing the retired upsell.
      fullHistory: true,
      proDecksLimit,
      unlimitedDecks: proDecksLimit,
      // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code -- Deck stats are free; `true` keeps installed clients from showing the retired upsell.
      deckAnalytics: true,
      deckVersions,
      vendor,
      store,
    }
  },
})

export const setUserFeature = internalMutation({
  args: {
    clerkUserId: v.string(),
    feature: v.string(),
    enabled: v.boolean(),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique()
    if (!user) return null
    const feature =
      args.feature === PREMIUM_FEATURES.unlimitedDecks
        ? PREMIUM_FEATURES.proDecksLimit
        : args.feature
    const features =
      feature === PREMIUM_FEATURES.proDecksLimit
        ? [PREMIUM_FEATURES.proDecksLimit, PREMIUM_FEATURES.unlimitedDecks]
        : [feature]
    const ids = await Promise.all(
      features.map(async (feature) => {
        const existing = await ctx.db
          .query("userEntitlements")
          .withIndex("by_user_and_feature", (q) => q.eq("userId", user._id).eq("feature", feature))
          .unique()
        const value = {
          feature,
          enabled: args.enabled,
          source: args.source,
          updatedAt: Date.now(),
        }
        if (existing) {
          await ctx.db.patch(existing._id, value)
          return existing._id
        }
        return await ctx.db.insert("userEntitlements", { userId: user._id, ...value })
      }),
    )
    return ids[0]
  },
})
