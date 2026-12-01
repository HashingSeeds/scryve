import { paginationOptsValidator, paginationResultValidator } from "convex/server"
import { ConvexError, v, type Infer } from "convex/values"

import type { Doc } from "./_generated/dataModel"
import { mutation, query } from "./_generated/server"
import {
  assertSyncRecord,
  limitSyncWrite,
  MAX_SYNC_BATCH,
  MAX_SYNC_RECORDS,
  pulledSyncRecordValidator,
  requireSyncUser,
  syncRecordValidator,
} from "./lib/sync"

function pulledRecord({
  _id,
  _creationTime,
  ownerUserId: _ownerUserId,
  ...record
}: Doc<"syncRecords">): Infer<typeof pulledSyncRecordValidator> {
  return record
}

// why: devices watch only this number; watching records re-reads them on every write.
export const head = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const user = await requireSyncUser(ctx)
    const head = await ctx.db
      .query("syncHeads")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", user._id))
      .unique()
    return head?.revision ?? 0
  },
})

// why: a one-shot pull. Watching it would re-run every page on every write.
export const changesSince = query({
  args: { since: v.number(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(pulledSyncRecordValidator),
  handler: async (ctx, args) => {
    const user = await requireSyncUser(ctx)
    const { numItems } = args.paginationOpts
    if (!Number.isSafeInteger(numItems) || numItems < 1 || numItems > MAX_SYNC_BATCH)
      throw new ConvexError({
        code: "invalid_page_size",
        message: `Request 1–${MAX_SYNC_BATCH} records per page`,
      })
    const result = await ctx.db
      .query("syncRecords")
      .withIndex("by_owner_and_revision", (q) =>
        q.eq("ownerUserId", user._id).gt("revision", args.since),
      )
      .paginate(args.paginationOpts)
    return { ...result, page: result.page.map(pulledRecord) }
  },
})

// why: a losing record may sit below the device's cursor, so `rejected` returns the winner or the device never sees it.
export const push = mutation({
  args: { records: v.array(syncRecordValidator) },
  returns: v.object({ revision: v.number(), rejected: v.array(pulledSyncRecordValidator) }),
  handler: async (ctx, args) => {
    const user = await requireSyncUser(ctx)
    if (args.records.length < 1 || args.records.length > MAX_SYNC_BATCH)
      throw new ConvexError({
        code: "invalid_batch_size",
        message: `Send 1–${MAX_SYNC_BATCH} records per batch`,
      })
    for (const record of args.records) assertSyncRecord(record)
    await limitSyncWrite(ctx, user, args.records.length)

    const head = await ctx.db
      .query("syncHeads")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", user._id))
      .unique()
    const revision = (head?.revision ?? 0) + 1
    let liveRecords = head?.liveRecords ?? 0
    let applied = 0
    const rejected: Infer<typeof pulledSyncRecordValidator>[] = []
    for (const record of args.records) {
      const existing = await ctx.db
        .query("syncRecords")
        .withIndex("by_owner_and_type_and_id", (q) =>
          q.eq("ownerUserId", user._id).eq("type", record.type).eq("id", record.id),
        )
        .unique()
      if (existing && existing.updatedAt >= record.updatedAt) {
        rejected.push(pulledRecord(existing))
        continue
      }
      const stored = { ...record, ownerUserId: user._id, revision }
      if (existing) await ctx.db.replace(existing._id, stored)
      else await ctx.db.insert("syncRecords", stored)
      liveRecords +=
        Number(record.deletedAt === undefined) -
        Number(existing !== null && existing.deletedAt === undefined)
      applied += 1
    }
    if (applied === 0) return { revision: revision - 1, rejected }
    if (liveRecords > MAX_SYNC_RECORDS && liveRecords > (head?.liveRecords ?? 0))
      throw new ConvexError({
        code: "sync_limit_reached",
        message: `Sync holds at most ${MAX_SYNC_RECORDS.toLocaleString("en-US")} records`,
      })
    if (head) await ctx.db.patch(head._id, { revision, liveRecords })
    else await ctx.db.insert("syncHeads", { ownerUserId: user._id, revision, liveRecords })
    return { revision, rejected }
  },
})
