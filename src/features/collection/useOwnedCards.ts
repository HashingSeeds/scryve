import { useState } from "react"

import { collectionNameKey } from "@/storage/collectionNameKey"
import type {
  CollectionPageQuery,
  CollectionPlaceKey,
  OwnedPrinting,
  PricedCollectionEntry,
} from "@/storage/localDbTypes"

import {
  collectionNames,
  collectionPage,
  collectionPricesSettling,
  ownedPrintings,
} from "./collectionView"

const PAGE = 200
const FILTER_BATCH = 500
const MAX_BATCH = 10_000

export interface OwnedCards {
  view: string
  places: readonly CollectionPlaceKey[]
  sort: CollectionPageQuery["sort"]
  unconfirmedOnly?: boolean
}

export interface OwnedFilter {
  needle?: string
  names?: readonly string[]
  retailCents?: CollectionPageQuery["retailCents"]
  matchesName?: (name: string) => boolean
  matchesCard?: (card: OwnedPrinting) => boolean
}

interface OwnedPage {
  rows: PricedCollectionEntry[]
  next: number | undefined
}

type RowQuery = Pick<CollectionPageQuery, "names" | "nameContains" | "retailCents">

function readOwnedPage(
  { places, sort, unconfirmedOnly }: OwnedCards,
  matching: RowQuery,
  matchesCard: OwnedFilter["matchesCard"],
  start: number,
  limit: number,
): OwnedPage {
  if (!matchesCard) {
    const rows = collectionPage({
      places,
      sort,
      unconfirmedOnly,
      ...matching,
      offset: start,
      limit,
    })
    return { rows, next: rows.length < limit ? undefined : start + limit }
  }
  const rows: PricedCollectionEntry[] = []
  let offset = start
  const batchSize = Math.min(Math.max(limit, FILTER_BATCH), MAX_BATCH)
  while (rows.length < limit) {
    const batch = collectionPage({
      places,
      sort,
      unconfirmedOnly,
      ...matching,
      offset,
      limit: batchSize,
    })
    for (const card of batch) {
      offset += 1
      if (matchesCard(card)) rows.push(card)
      if (rows.length === limit) return { rows, next: offset }
    }
    if (batch.length < batchSize) return { rows, next: undefined }
  }
  return { rows, next: offset }
}

function rowQuery(
  owned: OwnedCards,
  { needle, names, matchesName, retailCents }: OwnedFilter,
): RowQuery {
  if (!names && !matchesName) return { nameContains: needle, retailCents }
  const games = [...new Set(owned.places.map(({ game }) => game))]
  const found = names ?? collectionNames(games, needle ?? "")
  return { names: matchesName ? found.filter(matchesName) : found, retailCents }
}

export function ownedAmong(
  owned: OwnedCards,
  { needle, matchesName, matchesCard, retailCents }: OwnedFilter,
  names: readonly string[],
): OwnedPrinting[] {
  const key = collectionNameKey(needle ?? "")
  const printings = ownedPrintings({
    places: owned.places,
    unconfirmedOnly: owned.unconfirmedOnly,
    retailCents,
    names: names.filter(
      (name) => collectionNameKey(name).includes(key) && (!matchesName || matchesName(name)),
    ),
  })
  return matchesCard ? printings.filter(matchesCard) : printings
}

const pricesSettling = (owned: OwnedCards | undefined) =>
  collectionPricesSettling(owned?.places.map(({ game }) => game) ?? [])

function openOwned(owned: OwnedCards | undefined, filter: OwnedFilter | undefined, limit: number) {
  const matching = owned && filter ? rowQuery(owned, filter) : {}
  const page: OwnedPage =
    owned && filter
      ? readOwnedPage(owned, matching, filter.matchesCard, 0, limit)
      : { rows: [], next: undefined }
  return { owned, filter, matching, settling: pricesSettling(owned), ...page }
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
    const { next, matching } = current
    if (!owned || !filter || next === undefined) return
    // why: prices still loading reorder the rows already shown, so an offset would repeat some cards and skip others.
    if (current.settling || pricesSettling(owned)) {
      setSaved(openOwned(owned, filter, current.rows.length + PAGE))
      return
    }
    const page = readOwnedPage(owned, matching, filter.matchesCard, next, PAGE)
    setSaved({ ...current, rows: [...current.rows, ...page.rows], next: page.next })
  }
  return { rows: current.rows, hasMore: current.next !== undefined, loadMore }
}
