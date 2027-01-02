"use node"

import { internal } from "./_generated/api"
import { env, internalAction, type ActionCtx } from "./_generated/server"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  MTG_PRICES_URL,
  MTG_PRINTINGS_URL,
} from "./lib/cardPricing"
import { buildMtgCardPriceRows, type CardPriceRow } from "./lib/mtgCardPrices"

const PRICE_BATCH = 200
const SYNC_BUDGET_MS = 8 * 60 * 1000
const FETCH_TIMEOUT_MS = 180_000
const MIN_PRICED_CARDS = 10_000

async function fetchJson(url: string) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Price pack returned status ${response.status} from ${url}`)
  return await response.json()
}

async function loadPriceIndex(): Promise<{
  version: string
  asOf: number
  cards: CardPriceRow[]
}> {
  const [printingsJson, pricesJson] = await Promise.all([
    fetchJson(MTG_PRINTINGS_URL),
    fetchJson(MTG_PRICES_URL),
  ])
  const printings = decodeMtgPrintingsPack(printingsJson)
  const prices = decodeMtgPricesPack(pricesJson)
  const cards = buildMtgCardPriceRows(printings.printings, prices.prices)
  if (cards.length < MIN_PRICED_CARDS)
    throw new Error(`Refusing to index ${cards.length} priced cards`)
  return { version: `printings-v2|${prices.version}|${prices.asOf}`, asOf: prices.asOf, cards }
}

/** why: Node, because the two app price packs are about 40 MB of JSON, past the default runtime's memory cap. */
async function syncMtgCardPrices(ctx: ActionCtx): Promise<null> {
  const state = await ctx.runQuery(internal.mtgCardPrices.datasetSync, {})
  const { version, asOf, cards } = await loadPriceIndex()
  if (state?.version === version) return null
  const pending = state?.pending?.version === version ? state.pending : undefined
  const startedAt = Date.now()
  let offset = pending?.nextIndex ?? 0
  while (offset < cards.length) {
    if (Date.now() - startedAt > SYNC_BUDGET_MS) {
      await ctx.scheduler.runAfter(0, internal.mtgCardPricesSync.sync, {})
      return null
    }
    const next = await ctx.runMutation(internal.mtgCardPrices.writeDatasetBatch, {
      version,
      asOf,
      ...(state?.version === undefined ? {} : { storedVersion: state.version }),
      offset,
      cards: cards.slice(offset, offset + PRICE_BATCH),
    })
    if (next === null) return null
    offset = next
  }
  let cursor: string | null = pending?.sweepCursor ?? null
  do {
    if (Date.now() - startedAt > SYNC_BUDGET_MS) {
      await ctx.scheduler.runAfter(0, internal.mtgCardPricesSync.sync, {})
      return null
    }
    const swept = await ctx.runMutation(internal.mtgCardPrices.sweepDatasetBatch, {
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
  handler: async (ctx) => await syncMtgCardPrices(ctx),
})

/** why: previews set CARD_CATALOG_SYNC=off so each new deployment skips downloading the price packs. */
export const syncScheduled = internalAction({
  args: {},
  handler: async (ctx) => (env.CARD_CATALOG_SYNC === "off" ? null : await syncMtgCardPrices(ctx)),
})
