import { HOUR, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, v, type Infer } from "convex/values"

import { requireUser } from "./auth"
import { hasFeature, PREMIUM_FEATURES } from "./entitlements"
import { components } from "../_generated/api"
import type { Doc } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"

// why: about 4 MB of writes at the size cap, well inside one mutation's 16 MiB and 16k-document limits.
export const MAX_SYNC_BATCH = 500
// why: an abuse guard against unbounded storage, not a product cap. Counts records that are not deleted.
export const MAX_SYNC_RECORDS = 100_000
const MAX_SYNC_ID_LENGTH = 128
// why: a real entry's text is a few hundred characters; this bounds bytes, which the row rate limit cannot.
const MAX_RECORD_TEXT = 4096

const recordFields = {
  id: v.string(),
  updatedAt: v.number(),
  // why: a tombstone, so devices that pulled the record before learn it is gone.
  deletedAt: v.optional(v.number()),
}

// why: mirrors StoredCollectionEntry in src/storage/localDbTypes.ts.
const collectionEntryRecord = v.object({
  type: v.literal("collectionEntry"),
  ...recordFields,
  game: v.string(),
  cardId: v.string(),
  printingId: v.string(),
  name: v.string(),
  setCode: v.string(),
  collectorNumber: v.string(),
  finish: v.string(),
  condition: v.string(),
  language: v.string(),
  edition: v.optional(v.string()),
  quantity: v.number(),
  binderId: v.optional(v.string()),
  acquiredCents: v.optional(v.number()),
  notes: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  createdAt: v.number(),
})

// why: mirrors StoredBinder. `kind` is a plain string so new places need no backend change.
const binderRecord = v.object({
  type: v.literal("binder"),
  ...recordFields,
  kind: v.string(),
  name: v.string(),
  game: v.optional(v.string()),
  defaultSetCode: v.optional(v.string()),
  createdAt: v.number(),
  archivedAt: v.optional(v.number()),
})

// why: one table and one revision stream for every synced type, so a new type (decks) is a new union member.
export const syncRecordValidator = v.union(collectionEntryRecord, binderRecord)
export type SyncRecord = Infer<typeof syncRecordValidator>

const storedFields = { ownerUserId: v.id("users"), revision: v.number() }
export const storedSyncRecordValidator = v.union(
  collectionEntryRecord.extend(storedFields),
  binderRecord.extend(storedFields),
)

const pulledFields = { revision: v.number() }
export const pulledSyncRecordValidator = v.union(
  collectionEntryRecord.extend(pulledFields),
  binderRecord.extend(pulledFields),
)

const syncRateLimiter = new RateLimiter(components.rateLimiter, {
  // why: counted in records. A 30k-entry collection uploads in one burst; the cap of 100k takes a few hours.
  syncRecords: { kind: "token bucket", rate: 30_000, period: HOUR, capacity: 30_000 },
})

export async function limitSyncWrite(ctx: MutationCtx, user: Doc<"users">, count: number) {
  const result = await syncRateLimiter.limit(ctx, "syncRecords", { key: user._id, count })
  if (!result.ok)
    throw new ConvexError({
      code: "rate_limited",
      message: `Try syncing again in ${Math.ceil(result.retryAfter / 1000)} seconds.`,
      retryAfterMs: result.retryAfter,
    })
}

// why: a client replays queued calls after an account switch, so each names the account it was made for.
export async function requireSyncOwner(ctx: QueryCtx | MutationCtx, expectedOwnerId: string) {
  const user = await requireUser(ctx)
  if (user.clerkUserId !== expectedOwnerId)
    throw new ConvexError({ code: "sync_owner_changed", message: "The signed-in account changed" })
  return user
}

// why: collection sync is Pro; deck sync uses requireSyncOwner alone, since every signed-in account syncs its decks.
export async function requireSyncUser(ctx: QueryCtx | MutationCtx, expectedOwnerId: string) {
  const user = await requireSyncOwner(ctx, expectedOwnerId)
  if (!(await hasFeature(ctx, user, PREMIUM_FEATURES.proDecksLimit)))
    throw new ConvexError({ code: "pro_required", message: "Pro is required to sync" })
  return user
}

function invalidBatch(message: string) {
  return new ConvexError({ code: "invalid_sync_batch", message })
}

// why: unique ids let push decide every record before writing any, and a NaN or Infinity time would win or lose every later write.
export function assertSyncBatch(records: readonly SyncRecord[]) {
  if (records.length < 1 || records.length > MAX_SYNC_BATCH)
    throw invalidBatch(`Send 1–${MAX_SYNC_BATCH} records per batch`)
  const keys = new Set(records.map((record) => `${record.type}:${record.id}`))
  if (keys.size !== records.length) throw invalidBatch("A batch may hold each record once")
  for (const record of records) {
    const text = Object.values(record).reduce<number>(
      (sum, value) => sum + (typeof value === "string" ? value.length : 0),
      0,
    )
    if (record.id.length < 1 || record.id.length > MAX_SYNC_ID_LENGTH || text > MAX_RECORD_TEXT)
      throw invalidBatch("A synced record is too large")
    if (Object.values(record).some((value) => typeof value === "number" && !Number.isFinite(value)))
      throw invalidBatch("A synced record has an invalid number")
  }
}
