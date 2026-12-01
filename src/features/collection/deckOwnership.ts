import type { DeckCard } from "@/features/decks/deckCards"
import { catalogDb } from "@/storage/catalogDb"

import { normalizePrintingName } from "./catalogSync"
import {
  listBinders,
  listCollectionEntries,
  ownedQuantitiesByCardId,
  type CopyMove,
  type StoredBinder,
  type StoredCollectionEntry,
} from "./collectionStore"

export interface DeckOwnershipItem {
  name: string
  cardId: string
  printingId?: string
  card: DeckCard
  needed: number
  owned: number
  missing: number
}

export interface DeckOwnershipSummary {
  totalCards: number
  ownedCards: number
  missingCards: number
  items: DeckOwnershipItem[]
}

interface DeckNeed {
  name: string
  nameKey: string
  needed: number
  printingId?: string
  card: DeckCard
}

function deckNeeds(game: string, cards: readonly DeckCard[]) {
  const byCardId = new Map<string, DeckNeed>()
  for (const card of cards) {
    if (card.quantity <= 0) continue
    const printingId = card.scryfallId ?? card.printingId
    const normalized = normalizePrintingName(card.name)
    const nameKey = `name:${normalized}`
    // why: collection entries take the catalog's card ID, falling back to the name key, so a deck card without one resolves the same way.
    const cardId =
      card.oracleId ??
      card.cardId ??
      (printingId ? catalogDb.getPrinting(game, printingId)?.cardId : undefined) ??
      catalogDb.findPrintingsByName(game, normalized)[0]?.cardId ??
      nameKey
    const existing = byCardId.get(cardId)
    if (existing) {
      existing.needed += card.quantity
    } else {
      byCardId.set(cardId, { name: card.name, nameKey, needed: card.quantity, printingId, card })
    }
  }
  return byCardId
}

export function computeDeckOwnership(
  game: string,
  cards: readonly DeckCard[],
): DeckOwnershipSummary {
  const byCardId = deckNeeds(game, cards)

  // why: a copy scanned before the catalog knew the card is stored under its name key; a group keyed by that name already counts it.
  const ownedMap = ownedQuantitiesByCardId(game, [
    ...byCardId.keys(),
    ...[...byCardId.values()].map((info) => info.nameKey),
  ])

  let totalCards = 0
  let ownedCards = 0
  let missingCards = 0
  const items: DeckOwnershipItem[] = []

  for (const [cardId, info] of byCardId) {
    const owned =
      (ownedMap.get(cardId) ?? 0) +
      (byCardId.has(info.nameKey) ? 0 : (ownedMap.get(info.nameKey) ?? 0))
    const covered = Math.min(info.needed, owned)
    const missing = Math.max(0, info.needed - owned)

    totalCards += info.needed
    ownedCards += covered
    missingCards += missing
    items.push({
      name: info.name,
      cardId,
      printingId: info.printingId,
      card: info.card,
      needed: info.needed,
      owned,
      missing,
    })
  }

  return { totalCards, ownedCards, missingCards, items }
}

export interface DeckPullGroup {
  place: StoredBinder | undefined
  cards: number
  copies: DeckPullCopies[]
  moves: CopyMove[]
}

export interface DeckPullCopies {
  name: string
  quantity: number
}

export interface DeckPullList {
  total: number
  groups: DeckPullGroup[]
  missing: DeckPullCopies[]
}

export function planDeckPull(game: string, cards: readonly DeckCard[]): DeckPullList {
  const needs = deckNeeds(game, cards)
  const places = new Map(listBinders().map((binder) => [binder.id, binder]))
  const inUse = (binderId: string | undefined) =>
    binderId !== undefined && places.get(binderId)?.kind === "deck"
  const entriesByCardId = new Map<string, StoredCollectionEntry[]>()
  for (const entry of listCollectionEntries({ game })) {
    const list = entriesByCardId.get(entry.cardId) ?? []
    list.push(entry)
    entriesByCardId.set(entry.cardId, list)
  }

  const groups = new Map<string | undefined, DeckPullGroup>()
  const missing: DeckPullList["missing"] = []
  let total = 0
  for (const [cardId, need] of needs) {
    total += need.needed
    const copies = [
      ...(entriesByCardId.get(cardId) ?? []),
      ...(needs.has(need.nameKey) ? [] : (entriesByCardId.get(need.nameKey) ?? [])),
    ].sort((a, b) => Number(inUse(a.binderId)) - Number(inUse(b.binderId)))
    let left = need.needed
    for (const copy of copies) {
      if (left <= 0) break
      const quantity = Math.min(left, copy.quantity)
      left -= quantity
      const group = groups.get(copy.binderId) ?? {
        place: copy.binderId === undefined ? undefined : places.get(copy.binderId),
        cards: 0,
        copies: [],
        moves: [],
      }
      group.cards += quantity
      const copies = group.copies.find((card) => card.name === need.name)
      if (copies) copies.quantity += quantity
      else group.copies.push({ name: need.name, quantity })
      group.moves.push({ id: copy.id, quantity })
      groups.set(copy.binderId, group)
    }
    if (left > 0) missing.push({ name: need.name, quantity: left })
  }

  return {
    total,
    groups: [...groups.values()].sort(
      (a, b) =>
        Number(a.place?.kind === "deck") - Number(b.place?.kind === "deck") || b.cards - a.cards,
    ),
    missing,
  }
}
