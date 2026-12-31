import { ConvexError, v } from "convex/values"

import { internalQuery } from "./_generated/server"
import { requireUser } from "./lib/auth"
import { hasFeature, PREMIUM_FEATURES } from "./lib/entitlements"

const COLLECTION_SCAN_LIMIT = 5000

export const ownedCards = internalQuery({
  args: { names: v.array(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!(await hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit)))
      throw new ConvexError({ code: "pro_required", message: "Pro is required to sync" })
    const wanted = new Set(args.names.map((name) => name.trim().toLowerCase()))
    // why: scans at most 5,000 entries per call so a large Pro collection cannot time out; replace with an owned-by-name aggregate once collections exceed it.
    const records = await ctx.db
      .query("syncRecords")
      .withIndex("by_owner_and_type_and_id", (q) =>
        q.eq("ownerUserId", user._id).eq("type", "collectionEntry"),
      )
      .take(COLLECTION_SCAN_LIMIT + 1)
    const owned = new Map<string, { name: string; quantity: number }>()
    for (const record of records.slice(0, COLLECTION_SCAN_LIMIT)) {
      if (record.type !== "collectionEntry" || record.deletedAt !== undefined) continue
      const key = record.name.trim().toLowerCase()
      if (!wanted.has(key)) continue
      const entry = owned.get(key)
      if (entry) entry.quantity += record.quantity
      else owned.set(key, { name: record.name, quantity: record.quantity })
    }
    return { owned: [...owned.values()], truncated: records.length > COLLECTION_SCAN_LIMIT }
  },
})
