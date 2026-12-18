import { useSyncExternalStore } from "react"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting, CatalogStoreCondition } from "@/storage/catalogDbTypes"
import { storage } from "@/utils/storage"

import { listCardPrintings, listCardPrintingsBatch } from "./cardPricing"
import {
  catalogCardKingdomNames,
  catalogCardKingdomOutOfStock,
  catalogHasManaPoolPrices,
  catalogSplitCardIds,
} from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import {
  cardKingdomBuilderUrl,
  manaPoolDeckUrl,
  tcgplayerMassEntryUrl,
  type StoreCardInput,
} from "./storeLinks"
import { STORES, systemCommerceCapabilities, type Store } from "./systemCapabilities"
import type { CardCondition, CheckoutCondition } from "../../../convex/lib/cardPricing"

export type { CheckoutCondition, Store }
export { STORES }

export const CHECKOUT_CONDITIONS: readonly CheckoutCondition[] = ["NM", "LP+", "Any"]
export const DEFAULT_CHECKOUT_CONDITION: CheckoutCondition = "LP+"

const PREFERRED_STORE_KEY = "scryve.checkout.preferredStore.v1"
const PREFERRED_CONDITION_KEY = "scryve.checkout.preferredCondition.v1"
const storeListeners = new Set<() => void>()
const conditionListeners = new Set<() => void>()

function isStore(value: string | undefined): value is Store {
  return value === "cardkingdom" || value === "manapool" || value === "tcgplayer"
}

function isCheckoutCondition(value: string | undefined): value is CheckoutCondition {
  return value === "NM" || value === "LP+" || value === "Any"
}

function subscribePreferredStore(listener: () => void) {
  storeListeners.add(listener)
  return () => {
    storeListeners.delete(listener)
  }
}

function subscribePreferredCondition(listener: () => void) {
  conditionListeners.add(listener)
  return () => {
    conditionListeners.delete(listener)
  }
}

export function preferredCheckoutCondition(): CheckoutCondition {
  const saved = storage.getString(PREFERRED_CONDITION_KEY)
  return isCheckoutCondition(saved) ? saved : DEFAULT_CHECKOUT_CONDITION
}

export function setPreferredCheckoutCondition(condition: CheckoutCondition) {
  storage.set(PREFERRED_CONDITION_KEY, condition)
  for (const listener of conditionListeners) listener()
}

export function usePreferredCheckoutCondition(): CheckoutCondition {
  return useSyncExternalStore(
    subscribePreferredCondition,
    preferredCheckoutCondition,
    preferredCheckoutCondition,
  )
}

export function toBuyConditionForCheckout(condition: CheckoutCondition): CardCondition | undefined {
  if (condition === "NM") return "NM"
  if (condition === "LP+") return "LP"
  return undefined
}

export function preferredCheckoutStore(game: string): Store {
  const available = checkoutStores(game)
  const saved = storage.getString(PREFERRED_STORE_KEY)
  if (isStore(saved) && available.includes(saved)) return saved
  return available[0] ?? "cardkingdom"
}

export function setPreferredCheckoutStore(store: Store) {
  storage.set(PREFERRED_STORE_KEY, store)
  for (const listener of storeListeners) listener()
}

export function usePreferredCheckoutStore(game: string): Store {
  return useSyncExternalStore(
    subscribePreferredStore,
    () => preferredCheckoutStore(game),
    () => preferredCheckoutStore(game),
  )
}

// why: a catalog synced before Mana Pool joined the prices pack, or while its feed was down, has no Mana Pool prices and would list every card as not available there.
export function checkoutStores(game: string): Store[] {
  return systemCommerceCapabilities(game).stores.filter(
    (store) => store !== "manapool" || catalogHasManaPoolPrices(game),
  )
}

// why: Card Kingdom's builder takes names only and fills each with its cheapest copy in stock; the other stores' carts take the printing.
export function choosesPrinting(store: Store) {
  return store !== "cardkingdom"
}

export type CheckoutProblem = "unknown_card" | "out_of_stock" | "not_sold"

export type CheckoutLine = {
  item: DeckOwnershipItem
  problem?: CheckoutProblem
  printing?: CatalogPrinting
  cheapestPrintingId?: string
  unitCents?: number
  availableQty?: number
  belowCondition?: boolean
}

// why: the cart starts from the deck's printings, and the player swaps cards (one, or all to the cheapest) for this order without touching the deck. Oracle id to printing id.
export type PrintingPicks = ReadonlyMap<string, string>

export const NO_PICKS: PrintingPicks = new Map()

// why: each store prices printings differently and keeps its own picks, so a single-card pick or cart launch at one store leaves the others alone.
export type StorePicks = Readonly<Partial<Record<Store, PrintingPicks>>>

export const NO_STORE_PICKS: StorePicks = {}

export type StoreCheckout = {
  store: Store
  condition: CheckoutCondition
  lines: CheckoutLine[]
  cardCount: number
  totalMissingCount: number
  totalCents: number
  unpricedCount: number
  outOfStockCount: number
  notSoldCount: number
  unknownCount: number
  lowStockCount: number
  belowConditionCount: number
  url?: string
}

export type StoreComparisonRow = {
  item: DeckOwnershipItem
  byStore: Partial<Record<Store, CheckoutLine>>
  lowestLineCents?: number
  lowestStore?: Store
  hasGapOrWarning: boolean
}

export type StoreComparison = {
  stores: Store[]
  plans: StoreCheckout[]
  rows: StoreComparisonRow[]
  sharedCardCount: number
  sharedLineCount: number
  sharedTotals: Partial<Record<Store, number>>
  lowestSharedCents?: number
  lowestSharedStore?: Store
  gapRowCount: number
}

interface PrintingStoreOffer {
  cents?: number
  belowCondition: boolean
  stockQty?: number
  carriedButOutOfStock: boolean
}

function conditionTierOffer(
  row: CatalogStoreCondition,
  condition: CheckoutCondition,
): { cents?: number; stockQty?: number; belowCondition: boolean } {
  const primary =
    condition === "NM"
      ? { cents: row.nmCents, qty: row.nmQty }
      : condition === "LP+"
        ? { cents: row.lpCents, qty: row.lpQty }
        : { cents: row.anyCents, qty: row.anyQty }
  if (primary.cents !== undefined && primary.cents > 0) {
    return { cents: primary.cents, stockQty: primary.qty, belowCondition: false }
  }
  const fallback =
    condition === "NM"
      ? row.lpCents !== undefined && row.lpCents > 0
        ? { cents: row.lpCents, qty: row.lpQty }
        : { cents: row.anyCents, qty: row.anyQty }
      : condition === "LP+"
        ? { cents: row.anyCents, qty: row.anyQty }
        : undefined
  if (fallback && fallback.cents !== undefined && fallback.cents > 0) {
    return { cents: fallback.cents, stockQty: fallback.qty, belowCondition: true }
  }
  return { belowCondition: false }
}

// why: a cart line lets the store fill a card with any finish, foil included. TCGplayer sells etched as a separate product the pack has no id for, so its etched price can't be bought here.
function storeOffer(
  rows: readonly CatalogPrice[] | undefined,
  conditionRows: readonly CatalogStoreCondition[] | undefined,
  store: Store,
  outOfStock: ReadonlySet<string>,
  condition: CheckoutCondition,
): PrintingStoreOffer {
  const list = rows ?? []
  const condRow =
    store === "cardkingdom" || store === "manapool"
      ? conditionRows?.find((entry) => entry.store === store)
      : undefined
  if (condRow) {
    const tiered = conditionTierOffer(condRow, condition)
    if (tiered.cents !== undefined) {
      return {
        cents: tiered.cents,
        belowCondition: tiered.belowCondition,
        stockQty: tiered.stockQty,
        carriedButOutOfStock: false,
      }
    }
    const carriedButOutOfStock =
      store === "cardkingdom" &&
      list.some(
        (row) =>
          row.source === "cardkingdom" && row.retailCents !== undefined && row.retailCents > 0,
      )
    return { belowCondition: false, carriedButOutOfStock }
  }

  if (store === "manapool") {
    const lpPlus = list.filter(
      (row) => row.source === "manapool" && row.retailCents !== undefined && row.retailCents > 0,
    )
    const belowLp = list.filter(
      (row) =>
        row.source === "manapool_below_lp" && row.retailCents !== undefined && row.retailCents > 0,
    )
    if (condition === "Any") {
      const all = [...lpPlus, ...belowLp]
      if (all.length > 0) {
        return {
          cents: Math.min(...all.map((row) => row.retailCents!)),
          belowCondition: false,
          stockQty: all.find((row) => row.stockQty !== undefined)?.stockQty,
          carriedButOutOfStock: false,
        }
      }
      return { belowCondition: false, carriedButOutOfStock: false }
    }
    if (lpPlus.length > 0) {
      return {
        cents: Math.min(...lpPlus.map((row) => row.retailCents!)),
        belowCondition: false,
        stockQty: lpPlus.find((row) => row.stockQty !== undefined)?.stockQty,
        carriedButOutOfStock: false,
      }
    }
    if (belowLp.length > 0) {
      return {
        cents: Math.min(...belowLp.map((row) => row.retailCents!)),
        belowCondition: true,
        stockQty: belowLp.find((row) => row.stockQty !== undefined)?.stockQty,
        carriedButOutOfStock: false,
      }
    }
    return { belowCondition: false, carriedButOutOfStock: false }
  }

  let carriedButOutOfStock = false
  const inStockRows: CatalogPrice[] = []
  for (const row of list) {
    if (row.source !== store) continue
    if (store === "tcgplayer" && row.finish === "etched") continue
    if (row.retailCents === undefined || row.retailCents <= 0) continue
    const oosKey = row.finish === "foil" ? `${row.printingId}:foil` : row.printingId
    if (outOfStock.has(oosKey)) {
      carriedButOutOfStock = true
      continue
    }
    inStockRows.push(row)
  }
  if (inStockRows.length === 0) {
    return { belowCondition: false, carriedButOutOfStock }
  }
  const cents = Math.min(...inStockRows.map((row) => row.retailCents!))
  // why: Card Kingdom tracks nonfoil and foil stock separately; if either finish has 4+ copies (undefined stockQty), total stock for this printing is not low.
  const stockQty =
    store === "cardkingdom" && inStockRows.every((row) => row.stockQty !== undefined)
      ? inStockRows.reduce((sum, row) => sum + (row.stockQty ?? 0), 0)
      : undefined
  return { cents, belowCondition: false, stockQty, carriedButOutOfStock: false }
}

function storePrice(
  rows: readonly CatalogPrice[] | undefined,
  conditionRows: readonly CatalogStoreCondition[] | undefined,
  store: Store,
  outOfStock: ReadonlySet<string>,
  condition: CheckoutCondition,
) {
  return storeOffer(rows, conditionRows, store, outOfStock, condition).cents
}

// why: both stores list split and aftermath cards (Fire // Ice) by full name and other multi-face cards by front face, and reject the rest.
function storeCardName(name: string, split: boolean) {
  return split ? name : name.split(" // ")[0]
}

function cheapestPrinting(
  listed: readonly CatalogPrinting[],
  offer: (printing: CatalogPrinting) => PrintingStoreOffer,
) {
  const priced = listed.filter((printing) => offer(printing).cents !== undefined)
  if (priced.length === 0) return undefined
  // why: prefer a printing that meets the chosen minimum condition over a lower-condition fallback when choosing cheapest.
  const preferred = priced.filter((printing) => !offer(printing).belowCondition)
  const pool = preferred.length > 0 ? preferred : priced
  return pool.reduce((cheapest, printing) =>
    (offer(printing).cents ?? 0) < (offer(cheapest).cents ?? 0) ? printing : cheapest,
  )
}

export function checkoutPrintings(game: string, item: DeckOwnershipItem) {
  return listCardPrintings(
    game,
    { name: item.name, cardId: item.cardId, printingId: item.printingId },
    { lonePrinting: true },
  )
}

// why: TCGplayer lists a printing it has a product id for, priced or not; the others list what they have in stock, which is what they price.
export function storeSells(store: Store, printing: CatalogPrinting, cents: number | undefined) {
  return store === "tcgplayer" ? printing.tcgplayerId !== undefined : cents !== undefined
}

export function storePrintingCents(
  game: string,
  printingId: string,
  store: Store,
  condition: CheckoutCondition = DEFAULT_CHECKOUT_CONDITION,
) {
  return storePrice(
    catalogDb.getPricesForPrinting(game, printingId),
    catalogDb.getStoreConditionsForPrinting(game, printingId),
    store,
    new Set(),
    condition,
  )
}

export interface CheckoutCatalog {
  game: string
  missing: DeckOwnershipItem[]
  candidates: CatalogPrinting[][]
  candidatesByCardId: Map<string, CatalogPrinting[]>
  prices: Map<string, CatalogPrice[]>
  storeConditions: Map<string, CatalogStoreCondition[]>
  ckMeta?: {
    outOfStock: ReadonlySet<string>
    splitCards: ReadonlySet<string>
    ckNames: ReadonlyMap<string, string>
  }
}

export function loadCheckoutCatalog(
  game: string,
  items: readonly DeckOwnershipItem[],
  options: { includeCardKingdomMeta?: boolean } = {},
): CheckoutCatalog {
  const missing = items.filter((item) => item.missing > 0)
  const candidatesByCardId = new Map<string, CatalogPrinting[]>()
  if (missing.length === 0 || !catalogDb.hasPrintings(game)) {
    return {
      game,
      missing,
      candidates: missing.map(() => []),
      candidatesByCardId,
      prices: new Map(),
      storeConditions: new Map(),
    }
  }

  const candidates = listCardPrintingsBatch(
    game,
    missing.map((item) => ({
      name: item.name,
      cardId: item.cardId,
      printingId: item.printingId,
    })),
    { lonePrinting: true },
  )
  const allPrintingIds: string[] = []
  for (let i = 0; i < missing.length; i += 1) {
    const list = candidates[i]
    candidatesByCardId.set(missing[i].cardId, list)
    for (const printing of list) allPrintingIds.push(printing.printingId)
  }

  const prices =
    allPrintingIds.length > 0
      ? catalogDb.getPricesBatch(game, allPrintingIds)
      : new Map<string, CatalogPrice[]>()
  const storeConditions =
    allPrintingIds.length > 0
      ? catalogDb.getStoreConditionsBatch(game, allPrintingIds)
      : new Map<string, CatalogStoreCondition[]>()

  const ckMeta = options.includeCardKingdomMeta
    ? {
        outOfStock: catalogCardKingdomOutOfStock(game),
        splitCards: catalogSplitCardIds(game),
        ckNames: catalogCardKingdomNames(game),
      }
    : undefined

  return { game, missing, candidates, candidatesByCardId, prices, storeConditions, ckMeta }
}

export function storePrintingCentsFromCatalog(
  catalog: CheckoutCatalog,
  printings: readonly CatalogPrinting[],
  store: Store,
  condition: CheckoutCondition = DEFAULT_CHECKOUT_CONDITION,
): Map<string, number | undefined> {
  const outOfStock: ReadonlySet<string> =
    store === "cardkingdom" ? (catalog.ckMeta?.outOfStock ?? new Set()) : new Set()
  return new Map(
    printings.map((printing) => [
      printing.printingId,
      storePrice(
        catalog.prices.get(printing.printingId),
        catalog.storeConditions.get(printing.printingId),
        store,
        outOfStock,
        condition,
      ),
    ]),
  )
}

// why: Mass Entry rejects the whole list over one name it doesn't know (new precon cards), but takes TCGplayer product ids, so TCGplayer gets the chosen printing's id. Mana Pool gets its set and number.
export function planStoreCheckoutFromCatalog(
  catalog: CheckoutCatalog,
  store: Store,
  picks: PrintingPicks | "cheapest" = NO_PICKS,
  condition: CheckoutCondition = DEFAULT_CHECKOUT_CONDITION,
): StoreCheckout {
  const { game, missing, candidates, prices, storeConditions } = catalog
  let ckMeta = catalog.ckMeta
  if (store === "cardkingdom" && !ckMeta && missing.length > 0) {
    ckMeta = {
      outOfStock: catalogCardKingdomOutOfStock(game),
      splitCards: catalogSplitCardIds(game),
      ckNames: catalogCardKingdomNames(game),
    }
    catalog.ckMeta = ckMeta
  }
  const outOfStock: ReadonlySet<string> =
    store === "cardkingdom" ? (ckMeta?.outOfStock ?? new Set()) : new Set()
  const splitCards: ReadonlySet<string> =
    store === "cardkingdom" ? (ckMeta?.splitCards ?? new Set()) : new Set()
  const ckNames: ReadonlyMap<string, string> =
    store === "cardkingdom" ? (ckMeta?.ckNames ?? new Map()) : new Map()
  const offerCache = new Map<string, PrintingStoreOffer>()
  const offerFor = (printing: CatalogPrinting) => {
    let cached = offerCache.get(printing.printingId)
    if (!cached) {
      cached = storeOffer(
        prices.get(printing.printingId),
        storeConditions.get(printing.printingId),
        store,
        outOfStock,
        condition,
      )
      offerCache.set(printing.printingId, cached)
    }
    return cached
  }
  const sold = (printing: CatalogPrinting) => storeSells(store, printing, offerFor(printing).cents)
  const picksPrinting = choosesPrinting(store)

  const cart: StoreCardInput[] = []
  let totalCents = 0
  let totalMissingCount = 0
  let unpricedCount = 0
  let outOfStockCount = 0
  let notSoldCount = 0
  let unknownCount = 0
  let lowStockCount = 0
  let belowConditionCount = 0
  const lines = missing.map((item, index): CheckoutLine => {
    totalMissingCount += item.missing
    const printings = candidates[index]
    if (printings.length === 0) {
      unknownCount += 1
      return { item, problem: "unknown_card" }
    }
    const listed = printings.filter(sold)
    if (listed.length === 0) {
      const problem: CheckoutProblem = printings.some(
        (printing) => offerFor(printing).carriedButOutOfStock,
      )
        ? "out_of_stock"
        : "not_sold"
      if (problem === "out_of_stock") outOfStockCount += 1
      else notSoldCount += 1
      return { item, problem }
    }
    const cardId = listed[0].cardId
    const cheapest = picksPrinting ? cheapestPrinting(listed, offerFor) : undefined
    const wanted =
      picks === "cheapest"
        ? (cheapest?.printingId ?? item.printingId)
        : (picks.get(checkoutRowKey(item)) ?? picks.get(item.cardId) ?? item.printingId)
    const printing = picksPrinting
      ? (listed.find((entry) => entry.printingId === wanted) ?? cheapest ?? listed[0])
      : undefined
    const chosenOffers = (printing ? [printing] : listed).map(offerFor)
    // why: when a store picks across printings (Card Kingdom), prefer printings that meet the chosen condition over cheaper lower-condition copies.
    const matchingOffers = !printing
      ? chosenOffers.filter((entry) => !entry.belowCondition)
      : chosenOffers
    const effectiveOffers = matchingOffers.length > 0 ? matchingOffers : chosenOffers
    const priced = effectiveOffers.flatMap((entry) => entry.cents ?? [])
    const unitCents = priced.length > 0 ? Math.min(...priced) : undefined
    const belowCondition = printing
      ? offerFor(printing).belowCondition
      : effectiveOffers.every((entry) => entry.belowCondition)
    const availableQty = printing
      ? offerFor(printing).stockQty
      : effectiveOffers.every((entry) => entry.stockQty !== undefined)
        ? effectiveOffers.reduce((sum, entry) => sum + (entry.stockQty ?? 0), 0)
        : undefined
    const lowStock = availableQty !== undefined && availableQty < item.missing
    if (lowStock) lowStockCount += 1
    if (belowCondition) belowConditionCount += 1
    cart.push(
      printing
        ? {
            // why: Mana Pool finds every layout by front face plus set and number, and rejects Scryfall's full name for reversible cards (Blood Crypt // Blood Crypt).
            name: printing.name.split(" // ")[0],
            quantity: item.missing,
            tcgplayerId: printing.tcgplayerId,
            setCode: printing.setCode,
            collectorNumber: printing.collectorNumber,
          }
        : {
            name: ckNames.get(cardId) ?? storeCardName(item.name, splitCards.has(cardId)),
            quantity: item.missing,
          },
    )
    if (unitCents === undefined) unpricedCount += 1
    else totalCents += unitCents * item.missing
    return {
      item,
      printing,
      cheapestPrintingId: cheapest?.printingId,
      unitCents,
      ...(lowStock ? { availableQty } : {}),
      ...(belowCondition ? { belowCondition: true } : {}),
    }
  })

  const cardCount = cart.reduce((sum, card) => sum + (card.quantity ?? 0), 0)
  const url =
    cart.length === 0
      ? undefined
      : store === "tcgplayer"
        ? tcgplayerMassEntryUrl(cart, { game })
        : store === "manapool"
          ? manaPoolDeckUrl(cart)
          : cardKingdomBuilderUrl(cart)
  return {
    store,
    condition,
    lines,
    cardCount,
    totalMissingCount,
    totalCents,
    unpricedCount,
    outOfStockCount,
    notSoldCount,
    unknownCount,
    lowStockCount,
    belowConditionCount,
    url,
  }
}

export function planStoreCheckout(
  game: string,
  items: readonly DeckOwnershipItem[],
  store: Store,
  picks: PrintingPicks = NO_PICKS,
  condition: CheckoutCondition = DEFAULT_CHECKOUT_CONDITION,
): StoreCheckout {
  return planStoreCheckoutFromCatalog(
    loadCheckoutCatalog(game, items, { includeCardKingdomMeta: store === "cardkingdom" }),
    store,
    picks,
    condition,
  )
}

export function cheapestPicksForPlan(plan: StoreCheckout): PrintingPicks {
  return new Map(
    plan.lines.flatMap(({ item, cheapestPrintingId }) =>
      cheapestPrintingId ? [[checkoutRowKey(item), cheapestPrintingId] as const] : [],
    ),
  )
}

export function compareStoreCheckouts(
  plans: readonly StoreCheckout[],
  options: { includeLowStock?: boolean } = {},
): StoreComparison {
  const includeLowStock = options.includeLowStock ?? true
  const stores = plans.map((plan) => plan.store)
  const firstLines = plans[0]?.lines ?? []
  const byStoreLine = new Map<Store, Map<string, CheckoutLine>>(
    plans.map((plan) => [
      plan.store,
      new Map(plan.lines.map((line) => [checkoutRowKey(line.item), line])),
    ]),
  )

  const sharedTotals: Partial<Record<Store, number>> = Object.fromEntries(
    stores.map((store) => [store, 0]),
  )
  let sharedCardCount = 0
  let sharedLineCount = 0
  let gapRowCount = 0

  const rows: StoreComparisonRow[] = firstLines.map(({ item }) => {
    const byStore: Partial<Record<Store, CheckoutLine>> = {}
    const comparableOffers: { store: Store; cents: number }[] = []
    let allPriced = stores.length > 0
    let hasGapOrWarning = false

    const rowKey = checkoutRowKey(item)
    for (const store of stores) {
      const line = byStoreLine.get(store)?.get(rowKey)
      if (!line) {
        allPriced = false
        hasGapOrWarning = true
        continue
      }
      byStore[store] = line
      const isWarn = Boolean(
        line.belowCondition || (includeLowStock && line.availableQty !== undefined),
      )
      if (line.problem || line.unitCents === undefined || line.unitCents <= 0) {
        allPriced = false
        hasGapOrWarning = true
      } else if (isWarn) {
        // why: shared totals and lowest-price badges only compare stores that can fulfill the card at the chosen condition without a known shortage.
        allPriced = false
        hasGapOrWarning = true
      } else {
        comparableOffers.push({ store, cents: line.unitCents * item.missing })
      }
    }

    if (allPriced) {
      sharedLineCount += 1
      sharedCardCount += item.missing
      for (const store of stores) {
        const line = byStore[store]!
        sharedTotals[store] = (sharedTotals[store] ?? 0) + line.unitCents! * item.missing
      }
    }
    if (hasGapOrWarning) gapRowCount += 1

    const lowestLineCents =
      comparableOffers.length >= 2
        ? Math.min(...comparableOffers.map((offer) => offer.cents))
        : undefined
    const lineWinners =
      lowestLineCents !== undefined
        ? comparableOffers.filter((offer) => offer.cents === lowestLineCents)
        : []
    const lowestStore = lineWinners.length === 1 ? lineWinners[0].store : undefined

    return {
      item,
      byStore,
      lowestLineCents,
      lowestStore,
      hasGapOrWarning,
    }
  })

  const lowestSharedCents =
    sharedLineCount > 0 && stores.length >= 2
      ? Math.min(...stores.map((store) => sharedTotals[store] ?? Number.POSITIVE_INFINITY))
      : undefined
  const sharedWinners =
    lowestSharedCents !== undefined
      ? stores.filter((store) => sharedTotals[store] === lowestSharedCents)
      : []
  const lowestSharedStore = sharedWinners.length === 1 ? sharedWinners[0] : undefined

  return {
    stores,
    plans: [...plans],
    rows,
    sharedCardCount,
    sharedLineCount,
    sharedTotals,
    lowestSharedCents,
    lowestSharedStore,
    gapRowCount,
  }
}

export function needsDecision(line: CheckoutLine) {
  return line.problem !== undefined || line.unitCents === undefined
}

export type StoreOffer = { store: Store; line: CheckoutLine }
export type StoreOfferCandidate = { store: Store; line: CheckoutLine }
export type StoreOfferLookup = ReadonlyMap<string, readonly StoreOfferCandidate[]>

export function checkoutRowKey(item: DeckOwnershipItem): string {
  const identity =
    item.printingId ??
    item.card.printingId ??
    item.card.scryfallId ??
    item.card.providerCardId ??
    item.card.name
  return `${item.cardId}\0${identity}`
}

export function indexStoreOffers(plans: readonly StoreCheckout[]): StoreOfferLookup {
  const index = new Map<string, StoreOfferCandidate[]>()
  for (const plan of plans) {
    for (const line of plan.lines) {
      const key = checkoutRowKey(line.item)
      const entry = { store: plan.store, line }
      const list = index.get(key)
      if (list) list.push(entry)
      else index.set(key, [entry])
    }
  }
  return index
}

export function findStoreLine(
  lookup: StoreOfferLookup,
  store: Store,
  rowKey: string,
): CheckoutLine | undefined {
  return lookup.get(rowKey)?.find((entry) => entry.store === store)?.line
}

export function otherStoreOffer(
  lookup: StoreOfferLookup,
  store: Store,
  rowKey: string,
  stale = false,
): StoreOffer | undefined {
  let best: { offer: StoreOffer; warningCount: number; cents: number } | undefined
  for (const candidate of lookup.get(rowKey) ?? []) {
    if (candidate.store === store) continue
    const { line } = candidate
    if (line.problem) continue
    const shortStock =
      !stale && line.availableQty !== undefined && line.availableQty < line.item.missing
    const warningCount =
      (shortStock ? 1 : 0) + (line.belowCondition ? 1 : 0) + (line.unitCents === undefined ? 1 : 0)
    const cents = line.unitCents ?? Number.POSITIVE_INFINITY
    if (
      !best ||
      warningCount < best.warningCount ||
      (warningCount === best.warningCount && cents < best.cents)
    ) {
      best = { offer: { store: candidate.store, line }, warningCount, cents }
    }
  }
  return best?.offer
}

export function splitStoreCheckout(
  catalog: CheckoutCatalog,
  store: Store,
  moves: ReadonlyMap<string, Store>,
  picks: StorePicks,
  condition: CheckoutCondition,
): StoreCheckout[] {
  const stores = [...new Set([store, ...moves.values()])]
  const carts = stores.map((id) => {
    const kept = catalog.missing.flatMap((item, index) =>
      (moves.get(checkoutRowKey(item)) ?? store) === id ? [index] : [],
    )
    return planStoreCheckoutFromCatalog(
      {
        ...catalog,
        missing: kept.map((index) => catalog.missing[index]),
        candidates: kept.map((index) => catalog.candidates[index]),
      },
      id,
      picks[id],
      condition,
    )
  })
  return carts.filter((cart) => cart.cardCount > 0)
}
