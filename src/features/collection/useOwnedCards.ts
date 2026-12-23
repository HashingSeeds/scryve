import { useState } from "react"

import type {
  CollectionPageQuery,
  CollectionPlaceKey,
  PricedCollectionEntry,
} from "@/storage/localDbTypes"

import { collectionNames, collectionPage } from "./collectionView"

const PAGE = 200
const FILTER_BATCH = 500
const MAX_BATCH = 10_000

export interface OwnedCards {
  view: string
  places: readonly CollectionPlaceKey[]
  sort: CollectionPageQuery["sort"]
}

export interface OwnedFilter {
  needle?: string
  names?: readonly string[]
  matchesName?: (name: string) => boolean
  matchesCard?: (card: PricedCollectionEntry) => boolean
}

interface OwnedPage {
  rows: PricedCollectionEntry[]
  next: number | undefined
}

function readOwnedPage(
  { places, sort }: OwnedCards,
  { names, matchesCard }: Pick<OwnedFilter, "names" | "matchesCard">,
  start: number,
  limit: number,
): OwnedPage {
  if (!matchesCard) {
    const rows = collectionPage({ places, sort, names, offset: start, limit })
    return { rows, next: rows.length < limit ? undefined : start + limit }
  }
  const rows: PricedCollectionEntry[] = []
  let offset = start
  const batchSize = Math.min(Math.max(limit, FILTER_BATCH), MAX_BATCH)
  while (rows.length < limit) {
    const batch = collectionPage({ places, sort, names, offset, limit: batchSize })
    for (const card of batch) if (matchesCard(card)) rows.push(card)
    if (batch.length < batchSize) return { rows, next: undefined }
    offset += batchSize
  }
  return { rows, next: offset }
}

function matchingNames(owned: OwnedCards, { needle, names, matchesName }: OwnedFilter) {
  if (!needle && !names && !matchesName) return undefined
  const games = [...new Set(owned.places.map(({ game }) => game))]
  const found = names ?? collectionNames(games, needle ?? "")
  return matchesName ? found.filter(matchesName) : found
}

export function ownedCardsNamed(
  owned: OwnedCards,
  filter: OwnedFilter,
  names: readonly string[],
): PricedCollectionEntry[] {
  return readOwnedPage(
    owned,
    { names: matchingNames(owned, { ...filter, names }), matchesCard: filter.matchesCard },
    0,
    Number.MAX_SAFE_INTEGER,
  ).rows
}

function openOwned(owned: OwnedCards | undefined, filter: OwnedFilter | undefined, limit: number) {
  const names = owned && filter && matchingNames(owned, filter)
  const page: OwnedPage =
    owned && filter
      ? readOwnedPage(owned, { names, matchesCard: filter.matchesCard }, 0, limit)
      : { rows: [], next: undefined }
  return { owned, filter, names, ...page }
}

export function useOwnedCards(owned: OwnedCards | undefined, filter: OwnedFilter | undefined) {
  const [saved, setSaved] = useState(() => openOwned(owned, filter, PAGE))
  let current = saved
  if (saved.owned !== owned || saved.filter !== filter) {
    const sameView = saved.filter === filter && saved.owned?.view === owned?.view
    current = openOwned(owned, filter, sameView ? Math.max(PAGE, saved.rows.length) : PAGE)
    setSaved(current)
  }
  function loadMore() {
    const { next, names } = current
    if (!owned || !filter || next === undefined) return
    const page = readOwnedPage(owned, { names, matchesCard: filter.matchesCard }, next, PAGE)
    setSaved({ ...current, rows: [...current.rows, ...page.rows], next: page.next })
  }
  return { rows: current.rows, hasMore: current.next !== undefined, loadMore }
}
