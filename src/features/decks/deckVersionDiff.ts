import { normalizePrintingName, summarizePrintingPrices } from "@/features/collection/catalogSync"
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

function printingRetailCents(rows: readonly CatalogPrice[] | undefined): number | undefined {
  if (!rows || rows.length === 0) return undefined
  const nonfoil = summarizePrintingPrices(rows, "nonfoil", "NM").retailCents
  if (nonfoil !== undefined) return nonfoil
  const fallback = rows.flatMap((row) =>
    (row.source === "tcgplayer" || row.source === "cardkingdom") && row.retailCents !== undefined
      ? [row.retailCents]
      : [],
  )
  return fallback.length > 0 ? Math.min(...fallback) : undefined
}

function candidatePrintings(
  db: Pick<CatalogDb, "getPrinting" | "findPrintingsByCardId" | "findPrintingsByName">,
  game: string,
  card: DeckCard,
): { exact?: CatalogPrinting; fallbacks: CatalogPrinting[] } {
  const rawPrintingId = card.scryfallId ?? card.printingId
  const exact = rawPrintingId ? db.getPrinting(game, rawPrintingId) : undefined
  const cardId = card.oracleId ?? card.cardId ?? exact?.cardId
  const byCard = cardId ? db.findPrintingsByCardId(game, cardId) : []
  const fallbacks =
    byCard.length > 0 ? byCard : db.findPrintingsByName(game, normalizePrintingName(card.name))
  return { exact, fallbacks }
}

export function estimateDeckPrice(
  game: string,
  cards: readonly DeckCard[],
  db: Pick<
    CatalogDb,
    "getPrinting" | "findPrintingsByCardId" | "findPrintingsByName" | "getPricesBatch"
  > = catalogDb,
): DeckPriceEstimate {
  const active = cards.filter((card) => card.quantity > 0)
  if (active.length === 0) {
    return { totalCents: 0, pricedCards: 0, unpricedCards: 0 }
  }

  const resolved = active.map((card) => ({
    card,
    candidates: candidatePrintings(db, game, card),
  }))

  const printingIds = new Set<string>()
  for (const { card, candidates } of resolved) {
    const rawId = card.scryfallId ?? card.printingId
    if (rawId) printingIds.add(rawId)
    if (candidates.exact) printingIds.add(candidates.exact.printingId)
    for (const printing of candidates.fallbacks) printingIds.add(printing.printingId)
  }

  const pricesByPrinting =
    printingIds.size > 0 ? db.getPricesBatch(game, [...printingIds]) : new Map()

  let totalCents = 0
  let pricedCards = 0
  let unpricedCards = 0

  for (const { card, candidates } of resolved) {
    let unitCents: number | undefined
    const rawId = card.scryfallId ?? card.printingId
    if (candidates.exact) {
      unitCents = printingRetailCents(pricesByPrinting.get(candidates.exact.printingId))
    } else if (rawId) {
      unitCents = printingRetailCents(pricesByPrinting.get(rawId))
    }
    if (unitCents === undefined && candidates.fallbacks.length > 0) {
      const prices = candidates.fallbacks.flatMap((printing) => {
        const cents = printingRetailCents(pricesByPrinting.get(printing.printingId))
        return cents === undefined ? [] : [cents]
      })
      if (prices.length > 0) unitCents = Math.min(...prices)
    }

    if (unitCents !== undefined) {
      totalCents += unitCents * card.quantity
      pricedCards += card.quantity
    } else {
      unpricedCards += card.quantity
    }
  }

  return { totalCents, pricedCards, unpricedCards }
}

export function diffDeckPrices(
  game: string,
  fromCards: readonly DeckCard[],
  toCards: readonly DeckCard[],
  db: Pick<
    CatalogDb,
    "hasPrices" | "getPrinting" | "findPrintingsByCardId" | "findPrintingsByName" | "getPricesBatch"
  > = catalogDb,
): VersionPriceDiff {
  const from = estimateDeckPrice(game, fromCards, db)
  const to = estimateDeckPrice(game, toCards, db)
  const available = db.hasPrices(game) && (from.pricedCards > 0 || to.pricedCards > 0)
  return {
    available,
    fromCents: from.totalCents,
    toCents: to.totalCents,
    deltaCents: to.totalCents - from.totalCents,
    unpricedCards: Math.max(from.unpricedCards, to.unpricedCards),
  }
}
