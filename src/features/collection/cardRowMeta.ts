import type { DeckCard } from "@/features/decks/deckCards"

import { bestRetailCentsForIds, resolveCardIdentities } from "./cardPricing"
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

export function resolveCardRowMeta<T extends CardMetaTarget>(
  game: string,
  cards: readonly T[],
): Map<T, CardRowMeta> {
  const result = new Map<T, CardRowMeta>()
  if (cards.length === 0) return result

  const resolved = resolveCardIdentities(game, cards)
  const prices = bestRetailCentsForIds(
    game,
    resolved.map((identity) => identity.statedId),
  )
  const identities: { nameKey: string; cardId: string }[] = new Array(cards.length)
  const queryIds: string[] = []

  for (let i = 0; i < cards.length; i += 1) {
    const identity = resolved[i]
    const nameKey = `name:${identity.nameKey}`
    const cardId = identity.cardId ?? nameKey
    identities[i] = { nameKey, cardId }
    queryIds.push(cardId)
    if (cardId !== nameKey) queryIds.push(nameKey)
  }

  const ownedMap = ownedQuantitiesByCardId(game, queryIds)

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

  const prices = bestRetailCentsForIds(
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
