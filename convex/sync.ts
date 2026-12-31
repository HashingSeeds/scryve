import { paginationOptsValidator, paginationResultValidator } from "convex/server"
import { ConvexError, v, type Infer } from "convex/values"

import type { Doc } from "./_generated/dataModel"
import { mutation, query } from "./_generated/server"
import { applyCollectionCardChanges } from "./lib/collectionCards"
import {
  assertSyncBatch,
  limitSyncWrite,
  MAX_SYNC_BATCH,
  MAX_SYNC_RECORDS,
  maxSyncRecordsForUser,
  pulledSyncRecordValidator,
  requireSyncUser,
  syncRecordValidator,
} from "./lib/sync"

type PulledRecord = Infer<typeof pulledSyncRecordValidator>

function pulledRecord({
  _id,
  _creationTime,
  ownerUserId: _ownerUserId,
  ...record
}: Doc<"syncRecords">): PulledRecord {
  return record
}

const isLive = (record: { deletedAt?: number } | null) =>
  record !== null && record.deletedAt === undefined

// why: devices watch only this number; watching records re-reads them on every write.
export const head = query({
  args: { expectedOwnerId: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const user = await requireSyncUser(ctx, args.expectedOwnerId)
    const head = await ctx.db
      .query("syncHeads")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", user._id))
      .unique()
    return head?.revision ?? 0
  },
})

// why: a one-shot pull; watching it would re-run every page on every write. A page can end inside a revision, so keep `since` fixed across pages and checkpoint the highest revision only after the last one.
export const changesSince = query({
  args: {
    expectedOwnerId: v.string(),
    since: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(pulledSyncRecordValidator),
  handler: async (ctx, args) => {
    const user = await requireSyncUser(ctx, args.expectedOwnerId)
    const { numItems, endCursor } = args.paginationOpts
    // why: `endCursor` overrides `numItems`, which would let one pull read past the page cap.
    if (
      !Number.isSafeInteger(numItems) ||
      numItems < 1 ||
      numItems > MAX_SYNC_BATCH ||
      endCursor != null
    )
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

// why: a losing record may sit below the device's cursor, so `rejected` returns the winner or the device never sees it. The cap is a result, not a throw, so the rate limit charge still commits.
export const push = mutation({
  args: { expectedOwnerId: v.string(), records: v.array(syncRecordValidator) },
  returns: v.union(
    v.object({
      status: v.literal("applied"),
      revision: v.number(),
      rejected: v.array(pulledSyncRecordValidator),
    }),
    v.object({ status: v.literal("limit_reached"), limit: v.number() }),
  ),
  handler: async (ctx, args) => {
    const user = await requireSyncUser(ctx, args.expectedOwnerId)
    assertSyncBatch(args.records)
    await limitSyncWrite(ctx, user, args.records.length)

    const head = await ctx.db
      .query("syncHeads")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", user._id))
      .unique()
    const writes = await Promise.all(
      args.records.map(async (record) => ({
        record,
        existing: await ctx.db
          .query("syncRecords")
          .withIndex("by_owner_and_type_and_id", (q) =>
            q.eq("ownerUserId", user._id).eq("type", record.type).eq("id", record.id),
          )
          .unique(),
      })),
    )
    const rejected = writes.flatMap(({ record, existing }) =>
      existing && existing.updatedAt >= record.updatedAt ? [pulledRecord(existing)] : [],
    )
    const applied = writes.filter(
      ({ record, existing }) => !existing || existing.updatedAt < record.updatedAt,
    )
    const previousRevision = head?.revision ?? 0
    if (applied.length === 0)
      return { status: "applied" as const, revision: previousRevision, rejected }

    const previousLive = head?.liveRecords ?? 0
    const liveRecords = applied.reduce(
      (count, { record, existing }) => count + Number(isLive(record)) - Number(isLive(existing)),
      previousLive,
    )
    if (liveRecords > MAX_SYNC_RECORDS && liveRecords > previousLive) {
      const limit = await maxSyncRecordsForUser(ctx, user)
      if (liveRecords > limit) return { status: "limit_reached" as const, limit }
    }

    const revision = previousRevision + 1
    for (const { record, existing } of applied) {
      const stored = { ...record, ownerUserId: user._id, revision }
      if (existing) await ctx.db.replace(existing._id, stored)
      else await ctx.db.insert("syncRecords", stored)
    }
    if (head) await ctx.db.patch(head._id, { revision, liveRecords })
    else await ctx.db.insert("syncHeads", { ownerUserId: user._id, revision, liveRecords })
    await applyCollectionCardChanges(
      ctx,
      user._id,
      applied.map(({ record, existing }) => ({ previous: existing ?? null, next: record })),
    )
    return { status: "applied" as const, revision, rejected }
  },
})
