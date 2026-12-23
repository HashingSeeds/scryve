import { currentCollectionScope } from "@/features/collection/collectionStore"
import { loadString, onStorageClear, remove, saveString } from "@/utils/storage"

import type { GuestDeckPayload } from "./guestDeck"

export type DeckScanLostCard = GuestDeckPayload["cards"][number]

const failedLostCardsByKey = new Map<string, DeckScanLostCard[]>()
const failedIncludedSourcesByKey = new Map<string, Set<string>>()
const sessionAliasesByScope = new Map<string, Map<string, string>>()

onStorageClear(() => {
  failedLostCardsByKey.clear()
  failedIncludedSourcesByKey.clear()
  sessionAliasesByScope.clear()
})

function aliasStorageKey(scope: string): string {
  return `deckScan.lostCardsAliases.${scope}`
}

function readPersistedAliases(scope: string): Record<string, string> {
  const raw = loadString(aliasStorageKey(scope))
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value && value !== key) {
        result[key] = value
      }
    }
    return result
  } catch {
    return {}
  }
}

function writePersistedAliases(scope: string, aliases: Record<string, string>): void {
  const key = aliasStorageKey(scope)
  const entries = Object.keys(aliases)
  if (entries.length === 0) {
    remove(key)
    if (loadString(key) != null) saveString(key, "{}")
    return
  }
  saveString(key, JSON.stringify(aliases))
}

function recordVersionAlias(fromVersionKey: string, toVersionKey: string, scope: string): void {
  let scopeMap = sessionAliasesByScope.get(scope)
  if (!scopeMap) {
    scopeMap = new Map()
    sessionAliasesByScope.set(scope, scopeMap)
  }
  scopeMap.set(fromVersionKey, toVersionKey)
  const persisted = readPersistedAliases(scope)
  if (persisted[fromVersionKey] !== toVersionKey) {
    persisted[fromVersionKey] = toVersionKey
    writePersistedAliases(scope, persisted)
  }
}

function clearPersistedAlias(fromVersionKey: string, scope: string): void {
  const persisted = readPersistedAliases(scope)
  if (!(fromVersionKey in persisted)) return
  delete persisted[fromVersionKey]
  writePersistedAliases(scope, persisted)
}

function resolveVersionKey(deckVersionKey: string, scope: string): string {
  const sessionMap = sessionAliasesByScope.get(scope)
  const persisted = readPersistedAliases(scope)
  let current = deckVersionKey
  const visited = new Set<string>()
  while (!visited.has(current)) {
    visited.add(current)
    const next = sessionMap?.get(current) ?? persisted[current]
    if (!next || next === current) break
    current = next
  }
  return current
}

function sourceKeysForTarget(targetVersionKey: string, scope: string): string[] {
  const sources = new Set<string>()
  const sessionMap = sessionAliasesByScope.get(scope)
  if (sessionMap) {
    for (const [fromKey, toKey] of sessionMap.entries()) {
      if (toKey === targetVersionKey || resolveVersionKey(toKey, scope) === targetVersionKey) {
        if (fromKey !== targetVersionKey) sources.add(fromKey)
      }
    }
  }
  const persisted = readPersistedAliases(scope)
  for (const [fromKey, toKey] of Object.entries(persisted)) {
    if (toKey === targetVersionKey || resolveVersionKey(toKey, scope) === targetVersionKey) {
      if (fromKey !== targetVersionKey) sources.add(fromKey)
    }
  }
  return [...sources]
}

export function lostCardsStorageKey(
  deckVersionKey: string | undefined,
  scope = currentCollectionScope(),
): string | undefined {
  if (!deckVersionKey) return undefined
  return `deckScan.lostCards.${scope}.${deckVersionKey}`
}

function parseLostCards(raw: string | null | undefined): DeckScanLostCard[] {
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

function readRawLostCards(key: string): DeckScanLostCard[] {
  const failed = failedLostCardsByKey.get(key)
  if (failed) return [...failed]
  return parseLostCards(loadString(key))
}

function clearRawLostCards(key: string): boolean {
  remove(key)
  if (loadString(key) == null) {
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

function writeRawLostCards(key: string, cards: readonly DeckScanLostCard[]): boolean {
  if (cards.length === 0) return clearRawLostCards(key)
  if (saveString(key, JSON.stringify(cards))) {
    failedLostCardsByKey.delete(key)
    return true
  }
  failedLostCardsByKey.set(key, [...cards])
  return false
}

function clearPersistedSources(sourceKeys: Iterable<string>, scope: string): void {
  for (const sourceKey of sourceKeys) {
    const sourceStorageKey = lostCardsStorageKey(sourceKey, scope)
    if (sourceStorageKey) clearRawLostCards(sourceStorageKey)
    clearPersistedAlias(sourceKey, scope)
  }
}

function tryMigrateSourceToTarget(
  fromVersionKey: string,
  toVersionKey: string,
  scope: string,
): DeckScanLostCard[] {
  const fromStorageKey = lostCardsStorageKey(fromVersionKey, scope)
  const toStorageKey = lostCardsStorageKey(toVersionKey, scope)
  if (!fromStorageKey || !toStorageKey || fromStorageKey === toStorageKey) return []
  const fromCards = readRawLostCards(fromStorageKey)
  if (fromCards.length === 0) {
    clearPersistedAlias(fromVersionKey, scope)
    return []
  }
  const toCards = readRawLostCards(toStorageKey)
  const merged = [...toCards, ...fromCards]
  if (saveString(toStorageKey, JSON.stringify(merged))) {
    failedLostCardsByKey.delete(toStorageKey)
    const includedSources = failedIncludedSourcesByKey.get(toStorageKey)
    failedIncludedSourcesByKey.delete(toStorageKey)
    if (includedSources) clearPersistedSources(includedSources, scope)
    clearRawLostCards(fromStorageKey)
    clearPersistedAlias(fromVersionKey, scope)
    return []
  }
  return fromCards
}

export function loadUnresolvedLostCards(
  deckVersionKey: string | undefined,
  scope = currentCollectionScope(),
): DeckScanLostCard[] {
  if (!deckVersionKey) return []
  const resolvedKey = resolveVersionKey(deckVersionKey, scope)
  const key = lostCardsStorageKey(resolvedKey, scope)
  if (!key) return []
  const alreadyIncluded = failedIncludedSourcesByKey.get(key)
  const pendingFromSources: DeckScanLostCard[] = []
  for (const sourceKey of sourceKeysForTarget(resolvedKey, scope)) {
    if (alreadyIncluded?.has(sourceKey)) continue
    pendingFromSources.push(...tryMigrateSourceToTarget(sourceKey, resolvedKey, scope))
  }
  const failed = failedLostCardsByKey.get(key)
  if (failed) {
    if (pendingFromSources.length === 0) {
      if (writeRawLostCards(key, failed)) {
        const includedSources = failedIncludedSourcesByKey.get(key)
        failedIncludedSourcesByKey.delete(key)
        if (includedSources) clearPersistedSources(includedSources, scope)
      }
    }
    return pendingFromSources.length > 0 ? [...failed, ...pendingFromSources] : [...failed]
  }
  const targetCards = parseLostCards(loadString(key))
  return pendingFromSources.length > 0 ? [...targetCards, ...pendingFromSources] : targetCards
}

export function saveUnresolvedLostCards(
  deckVersionKey: string | undefined,
  cards: readonly DeckScanLostCard[],
  scope = currentCollectionScope(),
): boolean {
  if (!deckVersionKey) return true
  const resolvedKey = resolveVersionKey(deckVersionKey, scope)
  const key = lostCardsStorageKey(resolvedKey, scope)
  if (!key) return true
  const sources = sourceKeysForTarget(resolvedKey, scope)
  const saved = writeRawLostCards(key, cards)
  if (saved) {
    const includedSources = failedIncludedSourcesByKey.get(key)
    failedIncludedSourcesByKey.delete(key)
    clearPersistedSources(new Set([...sources, ...(includedSources ?? [])]), scope)
  } else if (sources.length > 0) {
    const existing = failedIncludedSourcesByKey.get(key)
    failedIncludedSourcesByKey.set(key, new Set([...(existing ?? []), ...sources]))
  }
  return saved
}

export function migrateUnresolvedLostCards(
  fromVersionKey: string | undefined,
  toVersionKey: string | undefined,
  scope = currentCollectionScope(),
): void {
  if (!fromVersionKey || !toVersionKey || fromVersionKey === toVersionKey) return
  const resolvedTarget = resolveVersionKey(toVersionKey, scope)
  if (fromVersionKey === resolvedTarget) return
  recordVersionAlias(fromVersionKey, resolvedTarget, scope)
  tryMigrateSourceToTarget(fromVersionKey, resolvedTarget, scope)
}
