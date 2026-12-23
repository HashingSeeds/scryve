import { currentCollectionScope } from "@/features/collection/collectionStore"
import { loadString, onStorageClear, remove, saveString } from "@/utils/storage"

import type { GuestDeckPayload } from "./guestDeck"

export type DeckScanLostCard = GuestDeckPayload["cards"][number]

const failedLostCardsByKey = new Map<string, DeckScanLostCard[]>()
onStorageClear(() => failedLostCardsByKey.clear())

export function lostCardsStorageKey(
  deckVersionKey: string | undefined,
  scope = currentCollectionScope(),
): string | undefined {
  if (!deckVersionKey) return undefined
  return `deckScan.lostCards.${scope}.${deckVersionKey}`
}

export function loadUnresolvedLostCards(
  deckVersionKey: string | undefined,
  scope = currentCollectionScope(),
): DeckScanLostCard[] {
  const key = lostCardsStorageKey(deckVersionKey, scope)
  if (!key) return []
  const failed = failedLostCardsByKey.get(key)
  if (failed) {
    saveUnresolvedLostCards(deckVersionKey, failed, scope)
    return [...failed]
  }
  const raw = loadString(key)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is DeckScanLostCard =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as { name?: unknown }).name === "string" &&
        typeof (entry as { quantity?: unknown }).quantity === "number",
    )
  } catch {
    return []
  }
}

export function saveUnresolvedLostCards(
  deckVersionKey: string | undefined,
  cards: readonly DeckScanLostCard[],
  scope = currentCollectionScope(),
): boolean {
  const key = lostCardsStorageKey(deckVersionKey, scope)
  if (!key) return true
  if (cards.length === 0) {
    remove(key)
    if (loadString(key) === undefined) {
      failedLostCardsByKey.delete(key)
      return true
    }
    if (saveString(key, "[]") && loadString(key) === "[]") {
      failedLostCardsByKey.delete(key)
      return true
    }
    failedLostCardsByKey.set(key, [])
    return false
  }
  if (saveString(key, JSON.stringify(cards))) {
    failedLostCardsByKey.delete(key)
    return true
  }
  failedLostCardsByKey.set(key, [...cards])
  return false
}

export function migrateUnresolvedLostCards(
  fromVersionKey: string | undefined,
  toVersionKey: string | undefined,
  scope = currentCollectionScope(),
): void {
  if (!fromVersionKey || !toVersionKey || fromVersionKey === toVersionKey) return
  const fromCards = loadUnresolvedLostCards(fromVersionKey, scope)
  if (fromCards.length === 0) return
  const toCards = loadUnresolvedLostCards(toVersionKey, scope)
  saveUnresolvedLostCards(toVersionKey, [...toCards, ...fromCards], scope)
  saveUnresolvedLostCards(fromVersionKey, [], scope)
}
