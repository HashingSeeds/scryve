import type { DeckCard } from "@/features/decks/deckCards"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice } from "@/storage/catalogDbTypes"

import { normalizePrintingName, summarizePrintingPrices } from "./catalogSync"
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

const PRICE_FINISHES = ["nonfoil", "foil", "etched"]

function retailPriceCents(rows: readonly CatalogPrice[] | undefined): number | undefined {
  if (!rows || rows.length === 0) return undefined
  for (const finish of PRICE_FINISHES) {
    const summary = summarizePrintingPrices(rows, finish, "NM")
    // why: a zero TCGplayer listing must not hide a positive Card Kingdom retail price.
    const cents =
      (summary.retailCents !== undefined && summary.retailCents > 0
        ? summary.retailCents
        : undefined) ??
      (summary.ckRetailCents !== undefined && summary.ckRetailCents > 0
        ? summary.ckRetailCents
        : undefined)
    if (cents !== undefined) return cents
  }
  return undefined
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
    printingId ? retailPriceCents(directPrices.get(printingId)) : undefined,
  )
}

export function resolveCardRowMeta<T extends CardMetaTarget>(
  game: string,
  cards: readonly T[],
): Map<T, CardRowMeta> {
  const result = new Map<T, CardRowMeta>()
  if (cards.length === 0) return result

  const hasPrintings = catalogDb.hasPrintings(game)
  const cardIdByPrinting = new Map<string, string | undefined>()
  const cardIdByName = new Map<string, string | undefined>()

  const printingIds: (string | undefined)[] = new Array(cards.length)
  const identities: { nameKey: string; cardId: string }[] = new Array(cards.length)
  const queryIds: string[] = []

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    const printingId = card.scryfallId ?? card.printingId
    const normalized = normalizePrintingName(card.name)
    const nameKey = `name:${normalized}`
    let cardId = card.oracleId ?? card.cardId
    if (!cardId && hasPrintings && printingId) {
      if (!cardIdByPrinting.has(printingId)) {
        cardIdByPrinting.set(printingId, catalogDb.getPrinting(game, printingId)?.cardId)
      }
      cardId = cardIdByPrinting.get(printingId)
    }
    if (!cardId && hasPrintings) {
      if (!cardIdByName.has(normalized)) {
        cardIdByName.set(normalized, catalogDb.findPrintingsByName(game, normalized)[0]?.cardId)
      }
      cardId = cardIdByName.get(normalized)
    }
    const resolvedCardId = cardId ?? nameKey
    printingIds[i] = printingId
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
