import type { DeckCard } from "@/features/decks/deckCards"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice } from "@/storage/catalogDbTypes"

import { bestRetailPriceCents, normalizePrintingName } from "./catalogSync"
import { ownedQuantitiesByCardId } from "./collectionStore"
import type { DeckOwnershipSummary } from "./deckOwnership"

export interface CardMetaTarget {
  name: string
  oracleId?: string
  cardId?: string
  scryfallId?: string
  printingId?: string
}

export interface CardRowMeta {
  priceCents?: number
  owned: number
}

export interface DeckCardRowMeta extends CardRowMeta {
  needed: number
}

function resolveBatchPrices(
  game: string,
  printingIds: readonly (string | undefined)[],
): (number | undefined)[] {
  if (printingIds.length === 0 || !catalogDb.hasPrices(game)) {
    return new Array<number | undefined>(printingIds.length)
  }

  const directIds = printingIds.filter((id): id is string => id !== undefined)
  const directPrices =
    directIds.length > 0
      ? catalogDb.getPricesBatch(game, directIds)
      : new Map<string, CatalogPrice[]>()

  return printingIds.map((printingId) =>
    printingId ? bestRetailPriceCents(directPrices.get(printingId)) : undefined,
  )
}

export function resolveCardRowMeta<T extends CardMetaTarget>(
  game: string,
  cards: readonly T[],
): Map<T, CardRowMeta> {
  const result = new Map<T, CardRowMeta>()
  if (cards.length === 0) return result

  const hasPrintings = catalogDb.hasPrintings(game)
  const printingIds: (string | undefined)[] = new Array(cards.length)
  const normalizedNames: string[] = new Array(cards.length)
  const unresolvedPrintingIds: string[] = []

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const printingId = card.scryfallId ?? card.printingId
    printingIds[i] = printingId
    normalizedNames[i] = normalizePrintingName(card.name)
    if (!card.oracleId && !card.cardId && hasPrintings && printingId) {
      unresolvedPrintingIds.push(printingId)
    }
  }

  const printingsById =
    unresolvedPrintingIds.length > 0
      ? catalogDb.getPrintingsBatch(game, unresolvedPrintingIds)
      : new Map()

  const unresolvedNames: string[] = []
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const printingId = printingIds[i]
    const cardId =
      card.oracleId ??
      card.cardId ??
      (printingId ? printingsById.get(printingId)?.cardId : undefined)
    if (!cardId && hasPrintings) unresolvedNames.push(normalizedNames[i])
  }

  const printingsByName =
    unresolvedNames.length > 0
      ? catalogDb.findPrintingsByNamesBatch(game, unresolvedNames)
      : new Map()

  const identities: { nameKey: string; cardId: string }[] = new Array(cards.length)
  const queryIds: string[] = []

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const printingId = printingIds[i]
    const normalized = normalizedNames[i]
    const nameKey = `name:${normalized}`
    const cardId =
      card.oracleId ??
      card.cardId ??
      (printingId ? printingsById.get(printingId)?.cardId : undefined) ??
      printingsByName.get(normalized)?.[0]?.cardId
    const resolvedCardId = cardId ?? nameKey
    identities[i] = { nameKey, cardId: resolvedCardId }
    queryIds.push(resolvedCardId)
    if (resolvedCardId !== nameKey) queryIds.push(nameKey)
  }

  const ownedMap = ownedQuantitiesByCardId(game, queryIds)
  const prices = resolveBatchPrices(game, printingIds)

  for (let i = 0; i < cards.length; i += 1) {
    const id = identities[i]
    const owned =
      id.cardId === id.nameKey
        ? (ownedMap.get(id.nameKey) ?? 0)
        : (ownedMap.get(id.cardId) ?? 0) + (ownedMap.get(id.nameKey) ?? 0)
    result.set(cards[i], { priceCents: prices[i], owned })
  }

  return result
}

export function resolveDeckCardRowMeta(
  game: string,
  cards: readonly DeckCard[],
  ownership: DeckOwnershipSummary,
): Map<DeckCard, DeckCardRowMeta> {
  const result = new Map<DeckCard, DeckCardRowMeta>()
  if (cards.length === 0) return result

  const prices = resolveBatchPrices(
    game,
    cards.map((card) => card.scryfallId ?? card.printingId),
  )

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const item = ownership.byCard.get(card)
    result.set(card, {
      priceCents: prices[i],
      owned: item?.owned ?? 0,
      needed: item?.needed ?? card.quantity,
    })
  }

  return result
}
