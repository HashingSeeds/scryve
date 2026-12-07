import { bestRetailPriceCents, normalizePrintingName } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogDb, CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import { CURVE_BUCKETS, type DeckAnalysis } from "./deckAnalysis"
import { cardSection, totalQuantity, type DeckCard } from "./deckCards"
import { canonicalDecklist } from "../../../convex/lib/deckFingerprint"

export type VersionChoice<Id extends string = string> = {
  id: Id
  versionNumber: number
  label: string
  cardQuantity: number
}

export type VersionCardDiff = {
  key: string
  name: string
  section: string
  quantity: number
  card: DeckCard
}

export type VersionCardsDiff = {
  added: VersionCardDiff[]
  cut: VersionCardDiff[]
  addedCount: number
  cutCount: number
  fromCardCount: number
  toCardCount: number
  cardCountDelta: number
}

export type MetricDelta = {
  from: number
  to: number
  delta: number
}

export type VersionAnalysisDiff = {
  hasData: boolean
  averageManaValue: MetricDelta
  lands: MetricDelta & { fromModal: number; toModal: number }
  ramp: MetricDelta
  curve: { bucket: number; from: number; to: number; delta: number }[]
  missing: number
}

export type DeckPriceEstimate = {
  totalCents: number
  pricedCards: number
  unpricedCards: number
}

export type VersionPriceDiff = {
  available: boolean
  fromCents: number
  toCents: number
  deltaCents: number
  unpricedCards: number
}

export function defaultComparePair<Id extends string>(
  versions: readonly { id: Id; versionNumber: number }[],
  activeId?: Id,
): { fromId: Id; toId: Id } | undefined {
  if (versions.length < 2) return undefined
  const ordered = [...versions].sort((a, b) => a.versionNumber - b.versionNumber)
  const activeIndex =
    activeId === undefined ? ordered.length - 1 : ordered.findIndex((row) => row.id === activeId)
  const targetIndex = activeIndex === -1 ? ordered.length - 1 : activeIndex
  if (targetIndex > 0) {
    return { fromId: ordered[targetIndex - 1].id, toId: ordered[targetIndex].id }
  }
  return { fromId: ordered[0].id, toId: ordered[ordered.length - 1].id }
}

function cardDiffKey(card: DeckCard) {
  return canonicalDecklist([{ ...card, quantity: 1 }])
}

export function diffVersionCards(
  fromCards: readonly DeckCard[],
  toCards: readonly DeckCard[],
): VersionCardsDiff {
  const entries = new Map<
    string,
    { key: string; name: string; section: string; quantity: number; card: DeckCard }
  >()
  for (const [cards, sign] of [
    [fromCards, -1],
    [toCards, 1],
  ] as const) {
    for (const card of cards) {
      if (card.quantity <= 0) continue
      const key = cardDiffKey(card)
      const existing = entries.get(key)
      entries.set(key, {
        key,
        name: existing?.name ?? card.name,
        section: existing?.section ?? cardSection(card),
        quantity: (existing?.quantity ?? 0) + card.quantity * sign,
        card: sign > 0 ? card : (existing?.card ?? card),
      })
    }
  }

  const added: VersionCardDiff[] = []
  const cut: VersionCardDiff[] = []
  let addedCount = 0
  let cutCount = 0

  for (const row of entries.values()) {
    if (row.quantity > 0) {
      added.push(row)
      addedCount += row.quantity
    } else if (row.quantity < 0) {
      cut.push(row)
      cutCount += Math.abs(row.quantity)
    }
  }

  const byName = (a: VersionCardDiff, b: VersionCardDiff) =>
    a.name.localeCompare(b.name) || a.section.localeCompare(b.section)
  added.sort(byName)
  cut.sort(byName)

  const fromCardCount = totalQuantity([...fromCards])
  const toCardCount = totalQuantity([...toCards])
  return {
    added,
    cut,
    addedCount,
    cutCount,
    fromCardCount,
    toCardCount,
    cardCountDelta: toCardCount - fromCardCount,
  }
}

export function diffDeckAnalysis(from: DeckAnalysis, to: DeckAnalysis): VersionAnalysisDiff {
  const hasData = from.detailed > 0 || to.detailed > 0
  const curve = Array.from({ length: CURVE_BUCKETS }, (_, bucket) => {
    const fromCount = from.curve[bucket] ?? 0
    const toCount = to.curve[bucket] ?? 0
    return { bucket, from: fromCount, to: toCount, delta: toCount - fromCount }
  })
  return {
    hasData,
    averageManaValue: {
      from: from.averageManaValue,
      to: to.averageManaValue,
      delta: to.averageManaValue - from.averageManaValue,
    },
    lands: {
      from: from.lands,
      to: to.lands,
      delta: to.lands - from.lands,
      fromModal: from.modalLands,
      toModal: to.modalLands,
    },
    ramp: {
      from: from.ramp,
      to: to.ramp,
      delta: to.ramp - from.ramp,
    },
    curve,
    // why: the same card is missing from both lists; the sum would double-count it.
    missing: Math.max(from.missing, to.missing),
  }
}

type PriceLookupDb = Pick<
  CatalogDb,
  | "getPrintingsBatch"
  | "findPrintingsByCardIdsBatch"
  | "findPrintingsByNamesBatch"
  | "getPricesBatch"
>

function priceCardLists(
  game: string,
  lists: readonly (readonly DeckCard[])[],
  db: PriceLookupDb,
): DeckPriceEstimate[] {
  const activeLists = lists.map((cards) => cards.filter((card) => card.quantity > 0))
  const allActive = activeLists.flat()
  if (allActive.length === 0) {
    return lists.map(() => ({ totalCents: 0, pricedCards: 0, unpricedCards: 0 }))
  }

  const exactRawIds = new Set<string>()
  for (const card of allActive) {
    const rawId = card.scryfallId ?? card.printingId
    if (rawId) exactRawIds.add(rawId)
  }
  const pricesByPrinting: Map<string, CatalogPrice[]> =
    exactRawIds.size > 0 ? db.getPricesBatch(game, [...exactRawIds]) : new Map()

  const exactPriceByRawId = new Map<string, number>()
  for (const rawId of exactRawIds) {
    const cents = bestRetailPriceCents(pricesByPrinting.get(rawId))
    if (cents !== undefined) exactPriceByRawId.set(rawId, cents)
  }

  const unresolved: DeckCard[] = []
  for (const card of allActive) {
    const rawId = card.scryfallId ?? card.printingId
    if (rawId && exactPriceByRawId.has(rawId)) continue
    unresolved.push(card)
  }

  const fallbackPriceByCard = new Map<DeckCard, number>()
  if (unresolved.length > 0) {
    const rawIdsNeedingCardId: string[] = []
    for (const card of unresolved) {
      const rawId = card.scryfallId ?? card.printingId
      if (rawId && !card.oracleId && !card.cardId) rawIdsNeedingCardId.push(rawId)
    }
    const exactPrintings =
      rawIdsNeedingCardId.length > 0
        ? db.getPrintingsBatch(game, rawIdsNeedingCardId)
        : new Map<string, CatalogPrinting>()

    const cardIdsToFetch: string[] = []
    const resolvedCardIds = new Map<DeckCard, string>()
    for (const card of unresolved) {
      const rawId = card.scryfallId ?? card.printingId
      const cardId =
        card.oracleId ?? card.cardId ?? (rawId ? exactPrintings.get(rawId)?.cardId : undefined)
      if (cardId) {
        resolvedCardIds.set(card, cardId)
        cardIdsToFetch.push(cardId)
      }
    }
    const printingsByCardId =
      cardIdsToFetch.length > 0
        ? db.findPrintingsByCardIdsBatch(game, cardIdsToFetch)
        : new Map<string, CatalogPrinting[]>()

    const namesToFetch: string[] = []
    const normalizedByCard = new Map<DeckCard, string>()
    for (const card of unresolved) {
      const cardId = resolvedCardIds.get(card)
      if (cardId && (printingsByCardId.get(cardId)?.length ?? 0) > 0) continue
      const normalized = normalizePrintingName(card.name)
      normalizedByCard.set(card, normalized)
      namesToFetch.push(normalized)
    }
    const printingsByName =
      namesToFetch.length > 0
        ? db.findPrintingsByNamesBatch(game, namesToFetch)
        : new Map<string, CatalogPrinting[]>()

    const fallbacksByCard = new Map<DeckCard, CatalogPrinting[]>()
    const extraPrintingIds = new Set<string>()
    for (const card of unresolved) {
      const cardId = resolvedCardIds.get(card)
      const byCard = cardId ? printingsByCardId.get(cardId) : undefined
      const normalized = normalizedByCard.get(card)
      const fallbacks =
        byCard && byCard.length > 0
          ? byCard
          : normalized
            ? (printingsByName.get(normalized) ?? [])
            : []
      if (fallbacks.length === 0) continue
      fallbacksByCard.set(card, fallbacks)
      for (const printing of fallbacks) {
        if (!pricesByPrinting.has(printing.printingId)) {
          extraPrintingIds.add(printing.printingId)
        }
      }
    }

    if (extraPrintingIds.size > 0) {
      const extraPrices = db.getPricesBatch(game, [...extraPrintingIds])
      for (const [id, rows] of extraPrices) pricesByPrinting.set(id, rows)
    }

    for (const [card, fallbacks] of fallbacksByCard) {
      let lowest: number | undefined
      for (const printing of fallbacks) {
        const cents = bestRetailPriceCents(pricesByPrinting.get(printing.printingId))
        if (cents !== undefined && (lowest === undefined || cents < lowest)) {
          lowest = cents
        }
      }
      if (lowest !== undefined) fallbackPriceByCard.set(card, lowest)
    }
  }

  return activeLists.map((active) => {
    let totalCents = 0
    let pricedCards = 0
    let unpricedCards = 0
    for (const card of active) {
      const rawId = card.scryfallId ?? card.printingId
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

export function estimateDeckPrice(
  game: string,
  cards: readonly DeckCard[],
  db: PriceLookupDb = catalogDb,
): DeckPriceEstimate {
  return priceCardLists(game, [cards], db)[0]
}

export function diffDeckPrices(
  game: string,
  fromCards: readonly DeckCard[],
  toCards: readonly DeckCard[],
  db: Pick<CatalogDb, "hasPrices"> & PriceLookupDb = catalogDb,
): VersionPriceDiff {
  if (!db.hasPrices(game)) {
    return {
      available: false,
      fromCents: 0,
      toCents: 0,
      deltaCents: 0,
      unpricedCards: Math.max(totalQuantity([...fromCards]), totalQuantity([...toCards])),
    }
  }
  const [from, to] = priceCardLists(game, [fromCards, toCards], db)
  const available = from.pricedCards > 0 || to.pricedCards > 0
  return {
    available,
    fromCents: from.totalCents,
    toCents: to.totalCents,
    deltaCents: to.totalCents - from.totalCents,
    unpricedCards: Math.max(from.unpricedCards, to.unpricedCards),
  }
}
