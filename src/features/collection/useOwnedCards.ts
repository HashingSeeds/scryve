import { useState } from "react"

import { collectionNameKey } from "@/storage/collectionNameKey"
import type {
  CollectionPageQuery,
  CollectionPlaceKey,
  OwnedPrinting,
  PricedCollectionEntry,
} from "@/storage/localDbTypes"

import { collectionNames, collectionPage, ownedPrintings } from "./collectionView"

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
  matchesCard?: (card: OwnedPrinting) => boolean
}

interface OwnedPage {
  rows: PricedCollectionEntry[]
  next: number | undefined
}

type NameQuery = Pick<CollectionPageQuery, "names" | "nameContains">

function readOwnedPage(
  { places, sort }: OwnedCards,
  named: NameQuery,
  matchesCard: OwnedFilter["matchesCard"],
  start: number,
  limit: number,
): OwnedPage {
  if (!matchesCard) {
    const rows = collectionPage({ places, sort, ...named, offset: start, limit })
    return { rows, next: rows.length < limit ? undefined : start + limit }
  }
  const rows: PricedCollectionEntry[] = []
  let offset = start
  const batchSize = Math.min(Math.max(limit, FILTER_BATCH), MAX_BATCH)
  while (rows.length < limit) {
    const batch = collectionPage({ places, sort, ...named, offset, limit: batchSize })
    for (const card of batch) if (matchesCard(card)) rows.push(card)
    if (batch.length < batchSize) return { rows, next: undefined }
    offset += batchSize
  }
  return { rows, next: offset }
}

function nameQuery(owned: OwnedCards, { needle, names, matchesName }: OwnedFilter): NameQuery {
  if (!names && !matchesName) return { nameContains: needle }
  const games = [...new Set(owned.places.map(({ game }) => game))]
  const found = names ?? collectionNames(games, needle ?? "")
  return { names: matchesName ? found.filter(matchesName) : found }
}

export function ownedAmong(
  owned: OwnedCards,
  { needle, matchesName, matchesCard }: OwnedFilter,
  names: readonly string[],
): OwnedPrinting[] {
  const key = collectionNameKey(needle ?? "")
  const printings = ownedPrintings({
    places: owned.places,
    names: names.filter(
      (name) => collectionNameKey(name).includes(key) && (!matchesName || matchesName(name)),
    ),
  })
  return matchesCard ? printings.filter(matchesCard) : printings
}

function openOwned(owned: OwnedCards | undefined, filter: OwnedFilter | undefined, limit: number) {
  const named = owned && filter ? nameQuery(owned, filter) : {}
  const page: OwnedPage =
    owned && filter
      ? readOwnedPage(owned, named, filter.matchesCard, 0, limit)
      : { rows: [], next: undefined }
  return { owned, filter, named, ...page }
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
    const { next, named } = current
    if (!owned || !filter || next === undefined) return
    const page = readOwnedPage(owned, named, filter.matchesCard, next, PAGE)
    setSaved({ ...current, rows: [...current.rows, ...page.rows], next: page.next })
  }
  return { rows: current.rows, hasMore: current.next !== undefined, loadMore }
}
