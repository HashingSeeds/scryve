import { catalogPricesRevision } from "@/storage/catalogDb"
import { collectionDb } from "@/storage/localDb"
import type {
  CollectionPageQuery,
  CollectionPlaceTotal,
  OwnedPrinting,
  PricedCollectionEntry,
  PriceGroup,
} from "@/storage/localDbTypes"

import { valueCollectionEntries } from "./cardPricing"
import { currentCollectionScope, notifyCollection } from "./collectionStore"
import { countsOtherStores } from "./otherStores"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"

const PRICE_STEP = 10
const READ_BUDGET_MS = 30
const FRAME_BUDGET_MS = 6
const PROGRESS_MS = 1_000

const pricingJobs = new Set<string>()
const jobKey = (scope: string, game: string) => `${game}/${scope}`

// why: stored prices include other stores' or not, so changing that choice reprices the collection. App versions that don't store the other store's price used "tcgplayer", so their work is redone too.
const priceRule = () => (countsOtherStores() ? "count" : "show")

function pricesRevision(game: string): string | undefined {
  const revision = catalogPricesRevision(game)
  const japanese = localizedCatalogGame(game, "ja")
  if (japanese === game) return revision && `${priceRule()}|${revision}`
  const localized = catalogPricesRevision(japanese)
  return revision || localized ? `${priceRule()}|${revision ?? ""}|${localized ?? ""}` : undefined
}

function priceGroups(scope: string, game: string, groups: readonly PriceGroup[]) {
  const { items } = valueCollectionEntries(
    game,
    groups.map((group) => ({ ...group, quantity: 1 })),
  )
  collectionDb.setPrices(
    scope,
    game,
    items.map(({ entry, retailCents, otherCents, buylistCents }) => ({
      group: entry,
      retailCents,
      otherCents,
      buylistCents,
    })),
  )
}

function createPricingWalk(scope: string, game: string) {
  let walking: string | undefined
  let after: PriceGroup | undefined
  return () => {
    const revision = pricesRevision(game)
    if (revision === undefined) return false
    const finished = collectionDb.pricedRevision(scope, game) === revision
    if (!finished && walking !== revision) {
      walking = revision
      after = undefined
      // why: a walk cut short leaves mixed prices, so the last finished revision no longer describes them.
      collectionDb.setPricedRevision(scope, game, "")
    }
    const unpriced = collectionDb.unpricedGroups(scope, game, PRICE_STEP)
    if (unpriced.length > 0) {
      priceGroups(scope, game, unpriced)
      return true
    }
    if (finished) return false
    const groups = collectionDb.priceGroupsAfter(scope, game, after, PRICE_STEP)
    if (groups.length > 0) priceGroups(scope, game, groups)
    if (groups.length < PRICE_STEP) collectionDb.setPricedRevision(scope, game, revision)
    after = groups.at(-1)
    return true
  }
}

function runFor(budgetMs: number, step: () => boolean): boolean {
  const started = performance.now()
  while (performance.now() - started < budgetMs) if (!step()) return false
  return true
}

// why: a few steps run before the read, so an edit shows its price at once; a refresh of the whole collection continues between frames.
function settlePrices(scope: string, game: string) {
  const key = jobKey(scope, game)
  if (pricingJobs.has(key)) return
  const step = createPricingWalk(scope, game)
  if (!runFor(READ_BUDGET_MS, step)) return
  pricingJobs.add(key)
  let shownAt = Date.now()
  const next = () => {
    let more = false
    try {
      more = runFor(FRAME_BUDGET_MS, step)
    } finally {
      if (!more) pricingJobs.delete(key)
    }
    if (!more || Date.now() - shownAt >= PROGRESS_MS) {
      shownAt = Date.now()
      if (currentCollectionScope() === scope) notifyCollection()
    }
    if (more) setTimeout(next, 0)
  }
  setTimeout(next, 0)
}

export function collectionPricesSettling(games: readonly string[]): boolean {
  const scope = currentCollectionScope()
  return games.some((game) => pricingJobs.has(jobKey(scope, game)))
}

export function collectionTotals(games: readonly string[]): CollectionPlaceTotal[] {
  const scope = currentCollectionScope()
  for (const game of games) settlePrices(scope, game)
  return collectionDb.totals(scope, games)
}

/** why: unlike collectionTotals, this never starts repricing, so a caller that needs only a count costs nothing on screen. */
export function collectionEntryCount(games: readonly string[]): number {
  return collectionDb
    .totals(currentCollectionScope(), games)
    .reduce((sum, place) => sum + place.entries, 0)
}

export function collectionNames(games: readonly string[], needle: string): string[] {
  return collectionDb.names(currentCollectionScope(), games, needle)
}

export function collectionPage(query: CollectionPageQuery): PricedCollectionEntry[] {
  return collectionDb.page(currentCollectionScope(), query)
}

export function ownedPrintings(
  query: Pick<CollectionPageQuery, "places" | "names" | "retailCents" | "unconfirmedOnly">,
): OwnedPrinting[] {
  return collectionDb.printings(currentCollectionScope(), query)
}
