import { collectionNameKey } from "@/storage/collectionNameKey"
import type {
  CollectionPageQuery,
  CollectionPlaceKey,
  CollectionPlaceTotal,
  OwnedPrinting,
  PricedCollectionEntry,
} from "@/storage/localDbTypes"

import { listCollectionEntries, valuedCollection } from "./collectionStore"

const placeKey = ({ game, binderId }: CollectionPlaceKey) => `${game}/${binderId ?? ""}`

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byName = (a: PricedCollectionEntry, b: PricedCollectionEntry) =>
  compareText(collectionNameKey(a.entry.name), collectionNameKey(b.entry.name)) ||
  compareText(a.entry.id, b.entry.id)
const stackValue = ({ entry, retailCents }: PricedCollectionEntry) => retailCents * entry.quantity

const COMPARE = {
  value: (a, b) => stackValue(b) - stackValue(a) || byName(a, b),
  valueLow: (a, b) =>
    Number(!a.retailCents) - Number(!b.retailCents) ||
    stackValue(a) - stackValue(b) ||
    byName(a, b),
  name: byName,
  recent: (a, b) => b.entry.updatedAt - a.entry.updatedAt || compareText(a.entry.id, b.entry.id),
} as const satisfies Record<
  CollectionPageQuery["sort"],
  (a: PricedCollectionEntry, b: PricedCollectionEntry) => number
>

export function collectionPricesSettling(_games: readonly string[]): boolean {
  return false
}

export function collectionEntryCount(games: readonly string[]): number {
  return listCollectionEntries().filter(({ game }) => games.includes(game)).length
}

export function collectionTotals(games: readonly string[]): CollectionPlaceTotal[] {
  const totals = new Map<string, CollectionPlaceTotal>()
  for (const game of games)
    for (const { entry, retailCents, otherCents, buylistCents } of valuedCollection(game)) {
      const key = placeKey(entry)
      const total = totals.get(key) ?? {
        game,
        binderId: entry.binderId,
        entries: 0,
        cards: 0,
        unconfirmedCards: 0,
        retailCents: 0,
        otherCards: 0,
        otherCents: 0,
        buylistCents: 0,
      }
      total.entries += 1
      total.cards += entry.quantity
      if (entry.printingUnconfirmed) total.unconfirmedCards += entry.quantity
      total.retailCents += retailCents * entry.quantity
      if (otherCents > 0) total.otherCards += entry.quantity
      total.otherCents += otherCents * entry.quantity
      total.buylistCents += buylistCents * entry.quantity
      totals.set(key, total)
    }
  return [...totals.values()]
}

export function collectionNames(games: readonly string[], needle: string): string[] {
  const key = collectionNameKey(needle)
  const names = new Set(
    games.flatMap((game) => valuedCollection(game).map(({ entry }) => entry.name)),
  )
  return [...names].filter((name) => collectionNameKey(name).includes(key))
}

export function collectionPage(query: CollectionPageQuery): PricedCollectionEntry[] {
  const places = new Set(query.places.map(placeKey))
  const names = query.names && new Set(query.names.map(collectionNameKey))
  const needle = collectionNameKey(query.nameContains ?? "")
  return [...new Set(query.places.map(({ game }) => game))]
    .flatMap((game) => valuedCollection(game))
    .filter(
      ({ entry, retailCents }) =>
        places.has(placeKey(entry)) &&
        (!query.unconfirmedOnly || entry.printingUnconfirmed) &&
        (!query.retailCents ||
          (retailCents >= query.retailCents.min && retailCents <= query.retailCents.max)) &&
        (names
          ? names.has(collectionNameKey(entry.name))
          : collectionNameKey(entry.name).includes(needle)),
    )
    .sort(COMPARE[query.sort])
    .slice(query.offset, query.offset + query.limit)
}

export function ownedPrintings(
  query: Pick<CollectionPageQuery, "places" | "names" | "retailCents" | "unconfirmedOnly">,
): OwnedPrinting[] {
  return collectionPage({ ...query, sort: "name", offset: 0, limit: Number.MAX_SAFE_INTEGER })
}
