import { catalogDb } from "@/storage/catalogDb"
import type { CatalogDb, CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import { countsOtherStores } from "./otherStores"
import { systemCommerceCapabilities } from "./systemCapabilities"
import {
  CONDITION_MULTIPLIERS,
  type CardCondition,
  type CardFinish,
} from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import { systemDefinition } from "../../../convex/lib/systems"

export const PRICES_MAX_AGE_MS = 12 * 3_600_000
export const CHECKOUT_PRICES_MAX_AGE_MS = 2 * 3_600_000
export const STALE_PRICES_AGE_MS = 24 * 3_600_000

export function pricesAreStale(
  asOf: number | undefined,
  now: number,
  maxAgeMs = STALE_PRICES_AGE_MS,
): boolean {
  return asOf !== undefined && now - asOf >= maxAgeMs
}

const JAPANESE_SCRIPT = /[\u3040-\u30ff\u4e00-\u9fff\uff65-\uff9f]/

export function normalizePrintingName(name: string): string {
  if (JAPANESE_SCRIPT.test(name)) {
    return name
      .normalize("NFKC")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
      .trim()
  }
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function normalizeCardFinish(finish: string | undefined): CardFinish {
  if (
    finish === "foil" ||
    finish === "etched" ||
    finish === "reverse_holo" ||
    finish === "first_ed"
  ) {
    return finish
  }
  return "nonfoil"
}

export function preferredFinish(
  printing: { finishes: readonly string[] } | undefined,
  requested?: string,
): CardFinish {
  const finish = normalizeCardFinish(requested)
  if (!printing || printing.finishes.length === 0 || printing.finishes.includes(finish)) {
    return finish
  }
  if (printing.finishes.includes("nonfoil")) return "nonfoil"
  const first = printing.finishes[0]
  return normalizeCardFinish(first)
}

export interface PrintingPriceSummary {
  /** why: what totals add up: TCGplayer's price, or another store's when TCGplayer has none and the player counts those. */
  retailCents?: number
  /** why: another store's price, only when TCGplayer has none. */
  otherCents?: number
  otherStore?: OtherStore
  buylistCents?: number
  eurCents?: number
  updatedAt?: string
}

const RETAIL_FINISH_ORDER: readonly CardFinish[] = [
  "nonfoil",
  "foil",
  "reverse_holo",
  "first_ed",
  "etched",
]

function pickPriceCents(
  rows: readonly CatalogPrice[],
  source: "tcgplayer" | "cardkingdom" | "cardkingdom_buylist" | "cardmarket" | "manapool",
  finish: CardFinish,
  field: "retailCents" | "buylistCents",
): number | undefined {
  const sourceKey = source === "cardkingdom_buylist" ? "cardkingdom" : source
  return rows.find(
    (row) =>
      row.source === sourceKey &&
      row.finish === finish &&
      row[field] !== undefined &&
      row[field] > 0,
  )?.[field]
}

const OTHER_STORES = ["cardkingdom", "manapool"] as const
export type OtherStore = (typeof OTHER_STORES)[number]

function pickOtherStore(rows: readonly CatalogPrice[], finish: CardFinish) {
  for (const store of OTHER_STORES) {
    const cents = pickPriceCents(rows, store, finish, "retailCents")
    if (cents !== undefined) return { store, cents }
  }
  return undefined
}

export function summarizePrintingPrices(
  rows: readonly CatalogPrice[],
  finish = "nonfoil",
  condition = "NM",
  countOtherStores = countsOtherStores(),
): PrintingPriceSummary {
  if (rows.length === 0) return {}
  const normalizedFinish = normalizeCardFinish(finish)
  const multiplier = CONDITION_MULTIPLIERS[condition as CardCondition] ?? 1
  const scale = (cents: number | undefined) =>
    cents !== undefined && cents > 0 ? Math.round(cents * multiplier) : undefined

  const tcg = pickPriceCents(rows, "tcgplayer", normalizedFinish, "retailCents")
  const ckBuylist = pickPriceCents(rows, "cardkingdom_buylist", normalizedFinish, "buylistCents")
  const eur = pickPriceCents(rows, "cardmarket", normalizedFinish, "retailCents")
  const other = tcg === undefined ? pickOtherStore(rows, normalizedFinish) : undefined
  const otherCents = scale(other?.cents)
  return {
    retailCents: scale(tcg) ?? (countOtherStores ? otherCents : undefined),
    otherCents,
    otherStore: other?.store,
    buylistCents: scale(ckBuylist),
    eurCents: scale(eur),
    updatedAt: rows[0]?.updatedAt,
  }
}

export interface CardPrice {
  cents: number
  /** why: set only when TCGplayer has no price, so whoever shows this one names the store. */
  store?: OtherStore
}

export function bestCardPrice(
  rows: readonly CatalogPrice[] | undefined,
  condition: CardCondition = "NM",
): CardPrice | undefined {
  if (!rows || rows.length === 0) return undefined
  for (const finish of RETAIL_FINISH_ORDER) {
    const cents = summarizePrintingPrices(rows, finish, condition, false).retailCents
    if (cents !== undefined) return { cents }
  }
  for (const finish of RETAIL_FINISH_ORDER) {
    const other = pickOtherStore(rows, finish)
    if (other)
      return {
        cents: Math.round(other.cents * CONDITION_MULTIPLIERS[condition]),
        store: other.store,
      }
  }
  return undefined
}

export function summaryPrice(summary: PrintingPriceSummary): CardPrice | undefined {
  const cents = summary.otherCents ?? summary.retailCents
  return cents === undefined ? undefined : { cents, store: summary.otherStore }
}

/** why: what a price adds to a total: another store's counts only when the player chose that. */
export function countedCents(price: CardPrice | undefined): number | undefined {
  return price && (!price.store || countsOtherStores()) ? price.cents : undefined
}

// why: only ever shown beside the store's name, as that store lists it.
export function otherStorePrice(game: string, printingId: string, finish: string) {
  return pickOtherStore(
    catalogDb.getPricesForPrinting(game, printingId),
    normalizeCardFinish(finish),
  )
}

export function lookupPrintingPrice(
  game: string,
  printingId: string,
  finish = "nonfoil",
  condition = "NM",
): PrintingPriceSummary {
  const rows = catalogDb.getPricesForPrinting(game, printingId)
  return summarizePrintingPrices(rows, finish, condition)
}

function summarizeLocalizedPrintingPrice(
  game: string,
  entry: { printingId: string; finish: string; condition: string; language?: string },
  getRows: (catalogGame: string, printingId: string) => readonly CatalogPrice[] | undefined,
  countOtherStores?: boolean,
): PrintingPriceSummary {
  const catalogGame = localizedCatalogGame(game, entry.language)
  const localizedRows = getRows(catalogGame, entry.printingId)
  const rows =
    localizedRows && localizedRows.length > 0
      ? localizedRows
      : catalogGame !== game
        ? getRows(game, entry.printingId)
        : undefined
  return rows && rows.length > 0
    ? summarizePrintingPrices(rows, entry.finish, entry.condition, countOtherStores)
    : {}
}

export function unitPrice(
  game: string,
  entry: { printingId: string; finish: string; condition: string; language?: string },
): PrintingPriceSummary {
  return summarizeLocalizedPrintingPrice(game, entry, (catalogGame, printingId) =>
    catalogDb.getPricesForPrinting(catalogGame, printingId),
  )
}

export function unitRetailCents(
  game: string,
  entry: {
    printingId: string
    finish: string
    condition: string
    language?: string
    printingUnconfirmed?: boolean
  },
): number {
  return entry.printingUnconfirmed ? 0 : (unitPrice(game, entry).retailCents ?? 0)
}

export function bestPriceByPrinting(
  game: string,
  printingIds: readonly string[],
): Map<string, CardPrice> {
  const result = new Map<string, CardPrice>()
  if (printingIds.length === 0) return result
  const rowsByPrinting = catalogDb.getPricesBatch(game, printingIds)
  for (const [printingId, rows] of rowsByPrinting) {
    const price = bestCardPrice(rows)
    if (price) result.set(printingId, price)
  }
  return result
}

export function bestPricesForIds(
  game: string,
  printingIds: readonly (string | undefined)[],
): (CardPrice | undefined)[] {
  if (printingIds.length === 0 || !catalogDb.hasPrices(game)) {
    return new Array<CardPrice | undefined>(printingIds.length)
  }
  const directIds = printingIds.filter((id): id is string => id !== undefined)
  const directPrices =
    directIds.length > 0
      ? catalogDb.getPricesBatch(game, directIds)
      : new Map<string, CatalogPrice[]>()
  return printingIds.map((printingId) =>
    printingId ? bestCardPrice(directPrices.get(printingId)) : undefined,
  )
}

export interface ValuedCollectionEntry<
  T extends { printingId: string; finish: string; condition: string; quantity: number },
> {
  entry: T
  retailCents: number
  otherCents: number
  buylistCents: number
}

export function valueCollectionEntries<
  T extends {
    printingId: string
    finish: string
    condition: string
    quantity: number
    language?: string
    printingUnconfirmed?: boolean
  },
>(
  game: string,
  entries: readonly T[],
): {
  items: ValuedCollectionEntry<T>[]
  totals: { cards: number; retailCents: number; buylistCents: number }
} {
  if (entries.length === 0) {
    return { items: [], totals: { cards: 0, retailCents: 0, buylistCents: 0 } }
  }
  const printingIdsByCatalogGame = new Map<string, string[]>()
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    const catalogGame = localizedCatalogGame(game, entry.language)
    const ids = printingIdsByCatalogGame.get(catalogGame)
    if (ids) ids.push(entry.printingId)
    else printingIdsByCatalogGame.set(catalogGame, [entry.printingId])
    if (catalogGame !== game) {
      const baseIds = printingIdsByCatalogGame.get(game)
      if (baseIds) baseIds.push(entry.printingId)
      else printingIdsByCatalogGame.set(game, [entry.printingId])
    }
  }
  const pricesByCatalogGame = new Map<string, Map<string, CatalogPrice[]>>()
  for (const [catalogGame, printingIds] of printingIdsByCatalogGame) {
    pricesByCatalogGame.set(catalogGame, catalogDb.getPricesBatch(catalogGame, printingIds))
  }
  const summaryCache = new Map<string, PrintingPriceSummary>()
  const countOtherStores = countsOtherStores()
  const items: ValuedCollectionEntry<T>[] = new Array(entries.length)
  let cards = 0
  let retailCents = 0
  let buylistCents = 0
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    const catalogGame = localizedCatalogGame(game, entry.language)
    const cacheKey = `${catalogGame}\u0000${entry.printingId}\u0000${entry.finish}\u0000${entry.condition}`
    let summary = summaryCache.get(cacheKey)
    if (!summary) {
      summary = summarizeLocalizedPrintingPrice(
        game,
        entry,
        (catalogGame, printingId) => pricesByCatalogGame.get(catalogGame)?.get(printingId),
        countOtherStores,
      )
      summaryCache.set(cacheKey, summary)
    }
    const unitOther = entry.printingUnconfirmed ? 0 : (summary.otherCents ?? 0)
    const unitRetail = entry.printingUnconfirmed ? 0 : (summary.retailCents ?? 0)
    const unitBuylist = entry.printingUnconfirmed ? 0 : (summary.buylistCents ?? 0)
    items[i] = {
      entry,
      retailCents: unitRetail,
      otherCents: unitOther,
      buylistCents: unitBuylist,
    }
    cards += entry.quantity
    retailCents += unitRetail * entry.quantity
    buylistCents += unitBuylist * entry.quantity
  }
  return { items, totals: { cards, retailCents, buylistCents } }
}

export interface CardPrintingRef {
  name: string
  scryfallId?: string
  printingId?: string
  oracleId?: string
  cardId?: string
  setCode?: string
  collectorNumber?: string
}

export function statedPrintingId(card: {
  scryfallId?: string
  printingId?: string
}): string | undefined {
  return card.scryfallId ?? card.printingId
}

export type PrintingMatch = "nameWhenMissing" | "keepStated" | "statedOnly"

export interface ResolvedCardPrinting {
  printing?: CatalogPrinting
  guessed: boolean
  statedId?: string
  nameKey: string
}

type ResolveDb = Pick<CatalogDb, "getPrintingsBatch" | "findPrintingsByNamesBatch">

function wantsNameFallback(
  match: PrintingMatch,
  statedId: string | undefined,
  found: boolean,
): boolean {
  if (found) return false
  if (match === "statedOnly") return false
  if (match === "keepStated") return !statedId
  return true
}

export function resolveCardPrintings(
  game: string,
  cards: readonly CardPrintingRef[],
  options: { match?: PrintingMatch; db?: ResolveDb } = {},
): ResolvedCardPrinting[] {
  const match = options.match ?? "nameWhenMissing"
  const db = options.db ?? catalogDb
  const statedIds = cards.map((card) => statedPrintingId(card))
  const nameKeys = cards.map((card) => normalizePrintingName(card.name))
  const idsToFetch = statedIds.filter((id): id is string => Boolean(id))
  const byId =
    idsToFetch.length > 0
      ? db.getPrintingsBatch(game, idsToFetch)
      : new Map<string, CatalogPrinting>()
  const names: string[] = []
  const needName: boolean[] = new Array(cards.length)
  for (let i = 0; i < cards.length; i += 1) {
    const statedId = statedIds[i]
    const found = Boolean(statedId && byId.has(statedId))
    const fallback = Boolean(nameKeys[i]) && wantsNameFallback(match, statedId, found)
    needName[i] = fallback
    if (fallback) names.push(nameKeys[i])
  }
  const byName =
    names.length > 0
      ? db.findPrintingsByNamesBatch(game, names)
      : new Map<string, CatalogPrinting[]>()
  return cards.map((_, i) => {
    const statedId = statedIds[i]
    const fromId = statedId ? byId.get(statedId) : undefined
    const named = needName[i] ? (byName.get(nameKeys[i]) ?? []) : []
    const code = cards[i]?.collectorNumber?.trim().toLowerCase()
    const setCode = cards[i]?.setCode?.trim().toLowerCase()
    const coded = code
      ? named.filter(
          (row) =>
            row.collectorNumber.toLowerCase() === code && (!setCode || row.setCode === setCode),
        )
      : []
    const printing = fromId ?? coded.find((row) => !row.variant) ?? coded[0] ?? named[0]
    const pinned = Boolean(fromId) || coded.length === 1 || (coded.length > 1 && Boolean(setCode))
    return {
      printing,
      guessed: !pinned && named.length > 1,
      statedId,
      nameKey: nameKeys[i],
    }
  })
}

export function resolveCardPrinting(
  game: string,
  card: CardPrintingRef,
  options: { match?: PrintingMatch; db?: ResolveDb } = {},
): ResolvedCardPrinting {
  return resolveCardPrintings(game, [card], options)[0]
}

export function catalogSetIndex(game: string, setCode: string) {
  const byName = new Map<string, CatalogPrinting>()
  for (const row of catalogDb.findPrintingsBySet(game, setCode)) {
    if (!byName.has(row.name)) byName.set(row.name, row)
  }
  return byName.size ? byName : undefined
}

export interface ResolvedCardIdentity {
  statedId?: string
  nameKey: string
  cardId?: string
}

type IdentityDb = Pick<
  CatalogDb,
  "hasPrintings" | "getPrintingsBatch" | "findPrintingsByNamesBatch"
>

export function resolveCardIdentities(
  game: string,
  cards: readonly CardPrintingRef[],
  db: IdentityDb = catalogDb,
): ResolvedCardIdentity[] {
  const statedIds = cards.map((card) => statedPrintingId(card))
  const nameKeys = cards.map((card) => normalizePrintingName(card.name))
  const needsPrintingIds: string[] = []
  let needsCatalog = false
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    if (card.oracleId || card.cardId) continue
    needsCatalog = true
    const statedId = statedIds[i]
    if (statedId) needsPrintingIds.push(statedId)
  }
  const hasPrintings = needsCatalog && db.hasPrintings(game)
  const printingsById =
    hasPrintings && needsPrintingIds.length > 0
      ? db.getPrintingsBatch(game, needsPrintingIds)
      : new Map<string, CatalogPrinting>()
  const needsNames: string[] = []
  const directIds: (string | undefined)[] = new Array(cards.length)
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const statedId = statedIds[i]
    const cardId =
      card.oracleId ?? card.cardId ?? (statedId ? printingsById.get(statedId)?.cardId : undefined)
    directIds[i] = cardId
    if (!cardId && hasPrintings && nameKeys[i]) needsNames.push(nameKeys[i])
  }
  const byName =
    hasPrintings && needsNames.length > 0
      ? db.findPrintingsByNamesBatch(game, needsNames)
      : new Map<string, CatalogPrinting[]>()
  return cards.map((_, i) => ({
    statedId: statedIds[i],
    nameKey: nameKeys[i],
    cardId: directIds[i] ?? (nameKeys[i] ? byName.get(nameKeys[i])?.[0]?.cardId : undefined),
  }))
}

type RowLookup = Pick<CatalogDb, "getPrinting" | "findPrintingsByCardId" | "findPrintingsByName">

export type BatchPrintingLookup = Pick<
  CatalogDb,
  "getPrintingsBatch" | "findPrintingsByCardIdsBatch" | "findPrintingsByNamesBatch"
>

export interface ListPrintingsOptions<Db> {
  cardIdMayBePrinting?: boolean
  lonePrinting?: boolean
  db?: Db
}

function choosePrintings(
  identityList: readonly CatalogPrinting[] | undefined,
  hadIdentity: boolean,
  siblingList: readonly CatalogPrinting[] | undefined,
  nameList: readonly CatalogPrinting[] | undefined,
  lone: CatalogPrinting | undefined,
  lonePrinting: boolean,
): CatalogPrinting[] {
  if (identityList && identityList.length > 0) return [...identityList]
  if (!hadIdentity && siblingList && siblingList.length > 0) return [...siblingList]
  if (nameList && nameList.length > 0) return [...nameList]
  if (lonePrinting && lone) return [lone]
  return []
}

export function listCardPrintings(
  game: string,
  card: CardPrintingRef,
  options: ListPrintingsOptions<RowLookup> = {},
): CatalogPrinting[] {
  const db = options.db ?? catalogDb
  const statedId = statedPrintingId(card)
  const identity = card.oracleId ?? card.cardId
  let identityList: CatalogPrinting[] | undefined
  if (identity) {
    const resolved =
      options.cardIdMayBePrinting && identity
        ? (db.getPrinting(game, identity)?.cardId ?? identity)
        : identity
    identityList = db.findPrintingsByCardId(game, resolved)
  }
  let siblingList: CatalogPrinting[] | undefined
  let statedRow: CatalogPrinting | undefined
  if (!identity && statedId) {
    statedRow = db.getPrinting(game, statedId)
    if (statedRow) siblingList = db.findPrintingsByCardId(game, statedRow.cardId)
  }
  const chosen = choosePrintings(
    identityList,
    Boolean(identity),
    siblingList,
    undefined,
    undefined,
    false,
  )
  if (chosen.length > 0) return chosen
  const nameKey = normalizePrintingName(card.name)
  const byName = nameKey ? db.findPrintingsByName(game, nameKey) : undefined
  if (!statedRow && options.lonePrinting && statedId) {
    statedRow = db.getPrinting(game, statedId)
  }
  return choosePrintings(
    undefined,
    true,
    undefined,
    byName,
    statedRow,
    Boolean(options.lonePrinting),
  )
}

/** why: printing-level games (Pokémon) give each printing its own cardId, so those list by name. */
export function listSwitchablePrintings(
  game: string,
  card: { name: string; cardId?: string },
): CatalogPrinting[] {
  return listCardPrintings(
    game,
    systemCommerceCapabilities(game).printingLevelIdentity ? { name: card.name } : card,
    { cardIdMayBePrinting: true },
  )
}

export function listCardPrintingsBatch(
  game: string,
  cards: readonly CardPrintingRef[],
  options: ListPrintingsOptions<BatchPrintingLookup> = {},
): CatalogPrinting[][] {
  const db = options.db ?? catalogDb
  const statedIds = cards.map((card) => statedPrintingId(card))
  const identityIds = cards.map((card) => card.oracleId ?? card.cardId)
  const nameKeys = cards.map((card) => normalizePrintingName(card.name))

  const expandIds: string[] = []
  if (options.cardIdMayBePrinting) {
    for (const id of identityIds) if (id) expandIds.push(id)
  }
  const expanded =
    expandIds.length > 0
      ? db.getPrintingsBatch(game, expandIds)
      : new Map<string, CatalogPrinting>()
  const resolvedIdentity = identityIds.map((id) => {
    if (!id) return undefined
    if (!options.cardIdMayBePrinting) return id
    return expanded.get(id)?.cardId ?? id
  })
  const siblingIds: string[] = []
  for (let i = 0; i < cards.length; i += 1) {
    if (identityIds[i]) continue
    const statedId = statedIds[i]
    if (statedId) siblingIds.push(statedId)
  }
  const statedRows = new Map<string, CatalogPrinting>()
  if (siblingIds.length > 0) {
    for (const [id, row] of db.getPrintingsBatch(game, siblingIds)) statedRows.set(id, row)
  }
  const cardIdsToFetch = [
    ...new Set([
      ...resolvedIdentity.filter((id): id is string => Boolean(id)),
      ...[...statedRows.values()].map((row) => row.cardId),
    ]),
  ]
  const byCardId =
    cardIdsToFetch.length > 0
      ? db.findPrintingsByCardIdsBatch(game, cardIdsToFetch)
      : new Map<string, CatalogPrinting[]>()

  const names: string[] = []
  const unresolved: boolean[] = new Array(cards.length)
  for (let i = 0; i < cards.length; i += 1) {
    const identity = resolvedIdentity[i]
    const identityList = identity ? byCardId.get(identity) : undefined
    if (identityList && identityList.length > 0) {
      unresolved[i] = false
      continue
    }
    if (!identityIds[i]) {
      const statedId = statedIds[i]
      const row = statedId ? statedRows.get(statedId) : undefined
      const siblings = row ? byCardId.get(row.cardId) : undefined
      if (siblings && siblings.length > 0) {
        unresolved[i] = false
        continue
      }
    }
    unresolved[i] = true
    if (nameKeys[i]) names.push(nameKeys[i])
  }
  const byName =
    names.length > 0
      ? db.findPrintingsByNamesBatch(game, names)
      : new Map<string, CatalogPrinting[]>()

  if (options.lonePrinting) {
    const loneIds: string[] = []
    for (let i = 0; i < cards.length; i += 1) {
      if (!unresolved[i]) continue
      const named = nameKeys[i] ? byName.get(nameKeys[i]) : undefined
      if (named && named.length > 0) continue
      const statedId = statedIds[i]
      if (statedId && !statedRows.has(statedId)) loneIds.push(statedId)
    }
    if (loneIds.length > 0) {
      for (const [id, row] of db.getPrintingsBatch(game, loneIds)) statedRows.set(id, row)
    }
  }

  return cards.map((_, i) => {
    const identity = resolvedIdentity[i]
    const statedId = statedIds[i]
    const row = statedId ? statedRows.get(statedId) : undefined
    const siblings = row ? byCardId.get(row.cardId) : undefined
    return choosePrintings(
      identity ? byCardId.get(identity) : undefined,
      Boolean(identityIds[i]),
      siblings,
      unresolved[i] && nameKeys[i] ? byName.get(nameKeys[i]) : undefined,
      row,
      Boolean(options.lonePrinting),
    )
  })
}

export type RetailEstimateDb = BatchPrintingLookup & Pick<CatalogDb, "getPricesBatch">

export function estimateListPrices<T extends CardPrintingRef & { quantity: number }>(
  game: string,
  lists: readonly (readonly T[])[],
  db: RetailEstimateDb = catalogDb,
): { totalCents: number; pricedCards: number; unpricedCards: number }[] {
  const activeLists = lists.map((cards) => cards.filter((card) => card.quantity > 0))
  const allActive = activeLists.flat()
  if (allActive.length === 0) {
    return lists.map(() => ({ totalCents: 0, pricedCards: 0, unpricedCards: 0 }))
  }

  const exactRawIds = new Set<string>()
  for (const card of allActive) {
    const rawId = statedPrintingId(card)
    if (rawId) exactRawIds.add(rawId)
  }
  const pricesByPrinting: Map<string, CatalogPrice[]> =
    exactRawIds.size > 0 ? db.getPricesBatch(game, [...exactRawIds]) : new Map()
  const exactPriceByRawId = new Map<string, number>()
  for (const rawId of exactRawIds) {
    const cents = countedCents(bestCardPrice(pricesByPrinting.get(rawId)))
    if (cents !== undefined) exactPriceByRawId.set(rawId, cents)
  }

  const unresolved: T[] = []
  for (const card of allActive) {
    const rawId = statedPrintingId(card)
    if (rawId && exactPriceByRawId.has(rawId)) continue
    unresolved.push(card)
  }

  const fallbackPriceByCard = new Map<T, number>()
  if (unresolved.length > 0) {
    const groups = listCardPrintingsBatch(game, unresolved, { db })
    const extraPrintingIds = new Set<string>()
    for (const group of groups) {
      for (const printing of group) {
        if (!pricesByPrinting.has(printing.printingId)) extraPrintingIds.add(printing.printingId)
      }
    }
    if (extraPrintingIds.size > 0) {
      const extraPrices = db.getPricesBatch(game, [...extraPrintingIds])
      for (const [id, rows] of extraPrices) pricesByPrinting.set(id, rows)
    }
    for (let i = 0; i < unresolved.length; i += 1) {
      let lowest: CardPrice | undefined
      for (const printing of groups[i]) {
        const price = bestCardPrice(pricesByPrinting.get(printing.printingId))
        if (!price) continue
        // why: TCGplayer comes first here too, so another store's lower price never replaces its price.
        const better =
          !lowest ||
          (Boolean(lowest.store) === Boolean(price.store)
            ? price.cents < lowest.cents
            : !price.store)
        if (better) lowest = price
      }
      const cents = countedCents(lowest)
      if (cents !== undefined) fallbackPriceByCard.set(unresolved[i], cents)
    }
  }

  return activeLists.map((active) => {
    let totalCents = 0
    let pricedCards = 0
    let unpricedCards = 0
    for (const card of active) {
      const rawId = statedPrintingId(card)
      const unitCents =
        (rawId ? exactPriceByRawId.get(rawId) : undefined) ?? fallbackPriceByCard.get(card)
      if (unitCents !== undefined) {
        totalCents += unitCents * card.quantity
        pricedCards += card.quantity
      } else {
        unpricedCards += card.quantity
      }
    }
    return { totalCents, pricedCards, unpricedCards }
  })
}

export function isScryfallSystem(game: string): boolean {
  return systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
}

export function hasUncommonPrinting(
  game: string,
  card: {
    name: string
    oracleId?: string
    cardId?: string
  },
): boolean {
  if (!isScryfallSystem(game)) return false
  try {
    return listCardPrintings(game, card).some((printing) => printing.rarity === "uncommon")
  } catch {
    return false
  }
}
