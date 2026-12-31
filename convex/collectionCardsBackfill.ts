import { v } from "convex/values"

import { internal } from "./_generated/api"
import { internalMutation } from "./_generated/server"
import { applyCollectionCardDelta, collectionCardDeltas } from "./lib/collectionCards"

const RECORD_BATCH = 500
const CLEAR_BATCH = 500

/** why: each user's rows are cleared and rebuilt from syncRecords in pages, so rerunning after a crash is safe. */
export const backfillCollectionCards = internalMutation({
  args: { usersCursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const active = await ctx.db.query("collectionBackfills").first()
    if (active) {
      if (active.stage === "clear") {
        const rows = await ctx.db
          .query("collectionCards")
          .withIndex("by_owner", (q) => q.eq("ownerUserId", active.ownerUserId))
          .take(CLEAR_BATCH)
        if (rows.length > 0) {
          for (const row of rows) await ctx.db.delete(row._id)
        } else {
          await ctx.db.patch(active._id, {
            stage: "build",
            recordCursor: null,
            updatedAt: Date.now(),
          })
        }
        await ctx.scheduler.runAfter(0, internal.collectionCardsBackfill.backfillCollectionCards, {
          usersCursor: null,
        })
        return null
      }
      const page = await ctx.db
        .query("syncRecords")
        .withIndex("by_owner_and_revision", (q) => q.eq("ownerUserId", active.ownerUserId))
        .paginate({ cursor: active.recordCursor, numItems: RECORD_BATCH })
      const deltas = collectionCardDeltas(page.page.map((next) => ({ next })))
      for (const delta of deltas) await applyCollectionCardDelta(ctx, active.ownerUserId, delta)
      if (page.isDone) {
        const { usersDone, nextUsersCursor } = active
        await ctx.db.delete(active._id)
        if (!usersDone)
          await ctx.scheduler.runAfter(
            0,
            internal.collectionCardsBackfill.backfillCollectionCards,
            { usersCursor: nextUsersCursor },
          )
      } else {
        await ctx.db.patch(active._id, {
          recordCursor: page.continueCursor,
          updatedAt: Date.now(),
        })
        await ctx.scheduler.runAfter(0, internal.collectionCardsBackfill.backfillCollectionCards, {
          usersCursor: null,
        })
      }
      return null
    }
    const users = await ctx.db.query("users").paginate({ cursor: args.usersCursor, numItems: 1 })
    const user = users.page[0]
    if (!user) return null
    await ctx.db.insert("collectionBackfills", {
      ownerUserId: user._id,
      stage: "clear",
      recordCursor: null,
      usersDone: users.isDone,
      nextUsersCursor: users.isDone ? null : users.continueCursor,
      updatedAt: Date.now(),
    })
    await ctx.scheduler.runAfter(0, internal.collectionCardsBackfill.backfillCollectionCards, {
      usersCursor: null,
    })
    return null
  },
})
