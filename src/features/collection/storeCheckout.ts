import { useSyncExternalStore } from "react"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { storage } from "@/utils/storage"

import {
  catalogCardKingdomNames,
  catalogCardKingdomOutOfStock,
  catalogHasManaPoolPrices,
  catalogSplitCardIds,
  normalizePrintingName,
} from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import {
  cardKingdomBuilderUrl,
  manaPoolDeckUrl,
  tcgplayerMassEntryUrl,
  type StoreCardInput,
} from "./storeLinks"

export const STORES = {
  cardkingdom: "Card Kingdom",
  manapool: "Mana Pool",
  tcgplayer: "TCGplayer",
} as const
export type Store = keyof typeof STORES

const PREFERRED_STORE_KEY = "scryve.checkout.preferredStore.v1"
const storeListeners = new Set<() => void>()

function isStore(value: string | undefined): value is Store {
  return value === "cardkingdom" || value === "manapool" || value === "tcgplayer"
}

function subscribePreferredStore(listener: () => void) {
  storeListeners.add(listener)
  return () => {
    storeListeners.delete(listener)
  }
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
export function checkoutStores(game: string) {
  return (Object.keys(STORES) as Store[]).filter(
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

// why: a cart line lets the store fill a card with any finish, foil included. TCGplayer sells etched as a separate product the pack has no id for, so its etched price can't be bought here.
function storeOffer(
  rows: readonly CatalogPrice[] | undefined,
  store: Store,
  outOfStock: ReadonlySet<string>,
): PrintingStoreOffer {
  const list = rows ?? []
  if (store === "manapool") {
    const lpPlus = list.filter(
      (row) => row.source === "manapool" && row.retailCents !== undefined && row.retailCents > 0,
    )
    if (lpPlus.length > 0) {
      return {
        cents: Math.min(...lpPlus.map((row) => row.retailCents!)),
        belowCondition: false,
        stockQty: lpPlus.find((row) => row.stockQty !== undefined)?.stockQty,
        carriedButOutOfStock: false,
      }
    }
    const belowLp = list.filter(
      (row) =>
        row.source === "manapool_below_lp" && row.retailCents !== undefined && row.retailCents > 0,
    )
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
  store: Store,
  outOfStock: ReadonlySet<string>,
) {
  return storeOffer(rows, store, outOfStock).cents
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
  // why: prefer an in-stock LP+ printing over an MP-or-lower-only printing on Mana Pool when choosing cheapest.
  const preferred = priced.filter((printing) => !offer(printing).belowCondition)
  const pool = preferred.length > 0 ? preferred : priced
  return pool.reduce((cheapest, printing) =>
    (offer(printing).cents ?? 0) < (offer(cheapest).cents ?? 0) ? printing : cheapest,
  )
}

export function checkoutPrintings(game: string, item: DeckOwnershipItem) {
  const byCard = catalogDb.findPrintingsByCardId(game, item.cardId)
  if (byCard.length > 0) return byCard
  const byName = catalogDb.findPrintingsByName(game, normalizePrintingName(item.name))
  if (byName.length > 0) return byName
  const chosen = item.printingId ? catalogDb.getPrinting(game, item.printingId) : undefined
  return chosen ? [chosen] : []
}

// why: TCGplayer lists a printing it has a product id for, priced or not; the others list what they have in stock, which is what they price.
export function storeSells(store: Store, printing: CatalogPrinting, cents: number | undefined) {
  return store === "tcgplayer" ? printing.tcgplayerId !== undefined : cents !== undefined
}

export function storePrintingCents(game: string, printingId: string, store: Store) {
  return storePrice(catalogDb.getPricesForPrinting(game, printingId), store, new Set())
}

export interface CheckoutCatalog {
  game: string
  missing: DeckOwnershipItem[]
  candidates: CatalogPrinting[][]
  candidatesByCardId: Map<string, CatalogPrinting[]>
  prices: Map<string, CatalogPrice[]>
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
    }
  }

  const byCard = catalogDb.findPrintingsByCardIdsBatch(
    game,
    missing.map((item) => item.cardId),
  )

  const unmatchedNames: string[] = []
  const normalizedByIndex: string[] = new Array(missing.length)
  for (let i = 0; i < missing.length; i += 1) {
    const item = missing[i]
    const matched = byCard.get(item.cardId)
    if (!matched || matched.length === 0) {
      const normalized = normalizePrintingName(item.name)
      normalizedByIndex[i] = normalized
      unmatchedNames.push(normalized)
    }
  }

  const byName =
    unmatchedNames.length > 0
      ? catalogDb.findPrintingsByNamesBatch(game, unmatchedNames)
      : new Map<string, CatalogPrinting[]>()

  const unmatchedPrintingIds: string[] = []
  for (let i = 0; i < missing.length; i += 1) {
    const item = missing[i]
    const matchedByCard = byCard.get(item.cardId)
    if (matchedByCard && matchedByCard.length > 0) continue
    const matchedByName = byName.get(normalizedByIndex[i])
    if (matchedByName && matchedByName.length > 0) continue
    if (item.printingId) unmatchedPrintingIds.push(item.printingId)
  }

  const byPrinting =
    unmatchedPrintingIds.length > 0
      ? catalogDb.getPrintingsBatch(game, unmatchedPrintingIds)
      : new Map<string, CatalogPrinting>()

  const allPrintingIds: string[] = []
  const candidates: CatalogPrinting[][] = missing.map((item, i) => {
    const matchedByCard = byCard.get(item.cardId)
    if (matchedByCard && matchedByCard.length > 0) {
      candidatesByCardId.set(item.cardId, matchedByCard)
      for (const printing of matchedByCard) allPrintingIds.push(printing.printingId)
      return matchedByCard
    }
    const matchedByName = byName.get(normalizedByIndex[i])
    if (matchedByName && matchedByName.length > 0) {
      candidatesByCardId.set(item.cardId, matchedByName)
      for (const printing of matchedByName) allPrintingIds.push(printing.printingId)
      return matchedByName
    }
    const chosen = item.printingId ? byPrinting.get(item.printingId) : undefined
    const list = chosen ? [chosen] : []
    candidatesByCardId.set(item.cardId, list)
    if (chosen) allPrintingIds.push(chosen.printingId)
    return list
  })

  const prices =
    allPrintingIds.length > 0
      ? catalogDb.getPricesBatch(game, allPrintingIds)
      : new Map<string, CatalogPrice[]>()

  const ckMeta = options.includeCardKingdomMeta
    ? {
        outOfStock: catalogCardKingdomOutOfStock(game),
        splitCards: catalogSplitCardIds(game),
        ckNames: catalogCardKingdomNames(game),
      }
    : undefined

  return { game, missing, candidates, candidatesByCardId, prices, ckMeta }
}

export function storePrintingCentsFromCatalog(
  catalog: CheckoutCatalog,
  printings: readonly CatalogPrinting[],
  store: Store,
): Map<string, number | undefined> {
  const outOfStock: ReadonlySet<string> =
    store === "cardkingdom" ? (catalog.ckMeta?.outOfStock ?? new Set()) : new Set()
  return new Map(
    printings.map((printing) => [
      printing.printingId,
      storePrice(catalog.prices.get(printing.printingId), store, outOfStock),
    ]),
  )
}

// why: Mass Entry rejects the whole list over one name it doesn't know (new precon cards), but takes TCGplayer product ids, so TCGplayer gets the chosen printing's id. Mana Pool gets its set and number.
export function planStoreCheckoutFromCatalog(
  catalog: CheckoutCatalog,
  store: Store,
  picks: PrintingPicks | "cheapest" = NO_PICKS,
): StoreCheckout {
  const { game, missing, candidates, prices } = catalog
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
      cached = storeOffer(prices.get(printing.printingId), store, outOfStock)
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
        : (picks.get(item.cardId) ?? item.printingId)
    const printing = picksPrinting
      ? (listed.find((entry) => entry.printingId === wanted) ?? cheapest ?? listed[0])
      : undefined
    const chosenOffers = (printing ? [printing] : listed).map(offerFor)
    const priced = chosenOffers.flatMap((entry) => entry.cents ?? [])
    const unitCents = priced.length > 0 ? Math.min(...priced) : undefined
    const belowCondition = printing
      ? offerFor(printing).belowCondition
      : chosenOffers.every((entry) => entry.belowCondition)
    const availableQty = printing
      ? offerFor(printing).stockQty
      : chosenOffers.every((entry) => entry.stockQty !== undefined)
        ? chosenOffers.reduce((sum, entry) => sum + (entry.stockQty ?? 0), 0)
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
        ? tcgplayerMassEntryUrl(cart)
        : store === "manapool"
          ? manaPoolDeckUrl(cart)
          : cardKingdomBuilderUrl(cart)
  return {
    store,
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
): StoreCheckout {
  return planStoreCheckoutFromCatalog(
    loadCheckoutCatalog(game, items, { includeCardKingdomMeta: store === "cardkingdom" }),
    store,
    picks,
  )
}

export function cheapestPicksForPlan(plan: StoreCheckout): PrintingPicks {
  return new Map(
    plan.lines.flatMap(({ item, cheapestPrintingId }) =>
      cheapestPrintingId ? [[item.cardId, cheapestPrintingId] as const] : [],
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
    plans.map((plan) => [plan.store, new Map(plan.lines.map((line) => [line.item.cardId, line]))]),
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

    for (const store of stores) {
      const line = byStoreLine.get(store)?.get(item.cardId)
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
        // why: shared totals and lowest-price badges only compare stores that can fulfill the card at default condition without a known shortage.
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
