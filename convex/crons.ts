import { cronJobs } from "convex/server"

import { internal } from "./_generated/api"
import { internalMutation } from "./_generated/server"
import { GAME_PROVIDERS } from "./lib/games/providers"

const DAY_MS = 24 * 60 * 60 * 1000

// why: client outboxes retry unsent operations with no age limit, so receipts outlive any realistic offline stretch.
export const RECEIPT_RETENTION_MS = 365 * DAY_MS
export const RECEIPT_PRUNE_BATCH_SIZE = 100

// why: deckVersionSyncReceipts stays until syncCreateVersion has another duplicate guard; its receipt is the only one.
// why: revenueCatWebhookEvents stays because a resent old TRANSFER would revoke Pro from users who resubscribed since.
const RECEIPT_TABLES = [
  "gamePublishReceipts",
  "gameCompletionReceipts",
  "deckSyncReceipts",
] as const

export const pruneOldReceipts = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - RECEIPT_RETENTION_MS
    let remaining = RECEIPT_PRUNE_BATCH_SIZE
    for (const table of RECEIPT_TABLES) {
      const expired = await ctx.db
        .query(table)
        .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
        .take(remaining)
      for (const receipt of expired) await ctx.db.delete(receipt._id)
      remaining -= expired.length
      if (remaining === 0) break
    }
    const hasMore = remaining === 0
    if (hasMore) await ctx.scheduler.runAfter(0, internal.crons.pruneOldReceipts, {})
    return { deleted: RECEIPT_PRUNE_BATCH_SIZE - remaining, hasMore }
  },
})

const crons = cronJobs()

crons.hourly("abandon stale connected games", { minuteUTC: 17 }, internal.games.cleanupStaleGames)
crons.interval(
  "prune resolved preconstructed deck cache",
  { hours: 24 },
  internal.deckImports.pruneResolvedPreconstructedCache,
  {},
)
crons.interval(
  "purge expired moderation reports",
  { hours: 24 },
  internal.moderation.purgeExpiredReports,
  {},
)
crons.interval(
  "restart stalled account deletions",
  { minutes: 15 },
  internal.accountDeletion.restartStalledIdentityDeletions,
  {},
)
crons.interval("prune old receipts", { hours: 24 }, internal.crons.pruneOldReceipts, {})
crons.cron("send renewal reminders", "0 * * * *", internal.notifications.remindRenewals, {})
// why: every deployment pays for each run, and Apollo's /apollo/events hook already delivers replies as they happen.
crons.interval(
  "pull feedback answers from Apollo",
  { minutes: 15 },
  internal.feedback.pullApollo,
  {},
)

crons.interval("refresh deck catalogs", { hours: 24 }, internal.deckCatalogs.refreshScheduled, {})
crons.interval("check rules updates", { hours: 1 }, internal.rulesSources.checkScheduled, {})

for (const [game, { catalog }] of Object.entries(GAME_PROVIDERS)) {
  if (catalog.bulk)
    crons.interval(`sync ${game} cards`, { hours: 24 }, internal.cardDatasetSync.syncScheduled, {
      game,
    })
}
crons.interval(
  "sync magic card index",
  { hours: 24 },
  internal.magicCardIndexSync.syncScheduled,
  {},
)
crons.interval("sync mtg card prices", { hours: 6 }, internal.mtgCardPricesSync.syncScheduled, {})

export default crons
