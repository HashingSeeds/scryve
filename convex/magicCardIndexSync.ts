"use node"

import { internal } from "./_generated/api"
import { env, internalAction, type ActionCtx } from "./_generated/server"
import { MAGIC_DATASET_URL } from "./lib/magicDataset"
import { parseMagicIndexDataset, type MagicIndexCard } from "./lib/magicIndex"

const INDEX_BATCH = 200
const SYNC_BUDGET_MS = 5 * 60 * 1000
const MIN_INDEX_CARDS = 10_000
const DATASET_TIMEOUT_MS = 120_000

async function loadMagicIndex(): Promise<{ version: string; cards: MagicIndexCard[] }> {
  const response = await fetch(MAGIC_DATASET_URL, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(DATASET_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Magic dataset download failed with status ${response.status}`)
  const parsed = parseMagicIndexDataset((await response.json()) as unknown)
  if (!parsed) throw new Error("Magic dataset is invalid")
  if (parsed.cards.length < MIN_INDEX_CARDS)
    throw new Error(`Refusing to index ${parsed.cards.length} Magic cards`)
  return parsed
}

async function syncMagicIndex(ctx: ActionCtx): Promise<null> {
  const state = await ctx.runQuery(internal.magicCardIndex.datasetSync, {})
  const { version, cards } = await loadMagicIndex()
  if (state?.version === version) return null
  const pending = state?.pending?.version === version ? state.pending : undefined
  const startedAt = Date.now()
  let offset = pending?.nextIndex ?? 0
  while (offset < cards.length) {
    if (Date.now() - startedAt > SYNC_BUDGET_MS) {
      await ctx.scheduler.runAfter(0, internal.magicCardIndexSync.sync, {})
      return null
    }
    const next = await ctx.runMutation(internal.magicCardIndex.writeDatasetBatch, {
      version,
      ...(state?.version === undefined ? {} : { storedVersion: state.version }),
      offset,
      cards: cards.slice(offset, offset + INDEX_BATCH),
    })
    if (next === null) return null
    offset = next
  }
  let cursor: string | null = pending?.sweepCursor ?? null
  do {
    if (Date.now() - startedAt > SYNC_BUDGET_MS) {
      await ctx.scheduler.runAfter(0, internal.magicCardIndexSync.sync, {})
      return null
    }
    const swept = await ctx.runMutation(internal.magicCardIndex.sweepDatasetBatch, {
      version,
      total: cards.length,
      cursor,
    })
    if (swept === null) return null
    cursor = swept.cursor
  } while (cursor !== null)
  return null
}

export const sync = internalAction({
  args: {},
  handler: async (ctx) => await syncMagicIndex(ctx),
})

/** why: previews set CARD_CATALOG_SYNC=off so each new deployment skips the 30 MB dataset download. */
export const syncScheduled = internalAction({
  args: {},
  handler: async (ctx) => (env.CARD_CATALOG_SYNC === "off" ? null : await syncMagicIndex(ctx)),
})
