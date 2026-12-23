import { currentCollectionScope } from "@/features/collection/collectionStore"
import { onStorageClear, remove, saveString, storage } from "@/utils/storage"

import type { GuestDeckPayload } from "./guestDeck"

export type DeckScanLostCard = GuestDeckPayload["cards"][number]

export type LostCardsLoadResult = { ok: true; cards: DeckScanLostCard[] } | { ok: false }

type TrackedSource = { scope: string; versionKey: string }

const failedLostCardsByKey = new Map<string, DeckScanLostCard[]>()
const failedIncludedSourcesByKey = new Map<string, Map<string, TrackedSource>>()
const pendingAppendsByKey = new Map<string, DeckScanLostCard[]>()
const sessionAliasesByScope = new Map<string, Map<string, string>>()

onStorageClear(() => {
  failedLostCardsByKey.clear()
  failedIncludedSourcesByKey.clear()
  pendingAppendsByKey.clear()
  sessionAliasesByScope.clear()
})

function tryReadStorageString(key: string): { ok: true; value: string | null } | { ok: false } {
  try {
    return { ok: true, value: storage.getString(key) ?? null }
  } catch {
    return { ok: false }
  }
}

function aliasStorageKey(scope: string): string {
  return `deckScan.lostCardsAliases.${scope}`
}

function tryReadPersistedAliases(
  scope: string,
): { ok: true; aliases: Record<string, string> } | { ok: false } {
  const read = tryReadStorageString(aliasStorageKey(scope))
  if (!read.ok) return { ok: false }
  if (!read.value) return { ok: true, aliases: {} }
  try {
    const parsed: unknown = JSON.parse(read.value)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: true, aliases: {} }
    }
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value && value !== key) {
        result[key] = value
      }
    }
    return { ok: true, aliases: result }
  } catch {
    return { ok: true, aliases: {} }
  }
}

function readPersistedAliases(scope: string): Record<string, string> {
  const read = tryReadPersistedAliases(scope)
  return read.ok ? read.aliases : {}
}

function writePersistedAliases(scope: string, aliases: Record<string, string>): void {
  const key = aliasStorageKey(scope)
  const entries = Object.keys(aliases)
  if (entries.length === 0) {
    remove(key)
    const afterRemove = tryReadStorageString(key)
    if (!afterRemove.ok || afterRemove.value !== null) saveString(key, "{}")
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
  const persistedRead = tryReadPersistedAliases(scope)
  if (!persistedRead.ok) return
  if (persistedRead.aliases[fromVersionKey] !== toVersionKey) {
    persistedRead.aliases[fromVersionKey] = toVersionKey
    writePersistedAliases(scope, persistedRead.aliases)
  }
}

function clearPersistedAlias(fromVersionKey: string, scope: string): void {
  const persistedRead = tryReadPersistedAliases(scope)
  if (!persistedRead.ok || !(fromVersionKey in persistedRead.aliases)) return
  delete persistedRead.aliases[fromVersionKey]
  writePersistedAliases(scope, persistedRead.aliases)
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

function tryReadRawLostCards(key: string): { ok: true; cards: DeckScanLostCard[] } | { ok: false } {
  const failed = failedLostCardsByKey.get(key)
  if (failed) return { ok: true, cards: [...failed] }
  const read = tryReadStorageString(key)
  if (!read.ok) return { ok: false }
  return { ok: true, cards: parseLostCards(read.value) }
}

function clearRawLostCards(key: string): boolean {
  remove(key)
  const afterRemove = tryReadStorageString(key)
  if (afterRemove.ok && afterRemove.value === null) {
    failedLostCardsByKey.delete(key)
    pendingAppendsByKey.delete(key)
    return true
  }
  if (saveString(key, "[]")) {
    const afterClear = tryReadStorageString(key)
    if (afterClear.ok && afterClear.value === "[]") {
      failedLostCardsByKey.delete(key)
      pendingAppendsByKey.delete(key)
      return true
    }
  }
  failedLostCardsByKey.set(key, [])
  pendingAppendsByKey.delete(key)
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

function clearPersistedSources(sources: Iterable<TrackedSource>, targetScope: string): void {
  for (const source of sources) {
    const sourceStorageKey = lostCardsStorageKey(source.versionKey, source.scope)
    if (sourceStorageKey) clearRawLostCards(sourceStorageKey)
    if (source.scope === targetScope) clearPersistedAlias(source.versionKey, targetScope)
  }
}

function recordIncludedSource(
  toStorageKey: string,
  fromStorageKey: string,
  source: TrackedSource,
): void {
  let included = failedIncludedSourcesByKey.get(toStorageKey)
  if (!included) {
    included = new Map()
    failedIncludedSourcesByKey.set(toStorageKey, included)
  }
  included.set(fromStorageKey, source)
}

function tryMigrateSourceToTarget(
  fromVersionKey: string,
  toVersionKey: string,
  scope: string,
  fromScope = scope,
): { ok: true; durable: boolean; pending: DeckScanLostCard[] } | { ok: false } {
  const fromStorageKey = lostCardsStorageKey(fromVersionKey, fromScope)
  const toStorageKey = lostCardsStorageKey(toVersionKey, scope)
  if (!fromStorageKey || !toStorageKey || fromStorageKey === toStorageKey) {
    return { ok: true, durable: true, pending: [] }
  }
  const alreadyIncluded = failedIncludedSourcesByKey.get(toStorageKey)
  if (alreadyIncluded?.has(fromStorageKey)) {
    const failed = failedLostCardsByKey.get(toStorageKey)
    if (!failed) return { ok: true, durable: false, pending: [] }
    const extraFromPending = pendingAppendsByKey.get(fromStorageKey) ?? []
    const extraToPending = pendingAppendsByKey.get(toStorageKey) ?? []
    const nextFailed =
      extraFromPending.length > 0 || extraToPending.length > 0
        ? [...failed, ...extraToPending, ...extraFromPending]
        : failed
    if (extraFromPending.length > 0) pendingAppendsByKey.delete(fromStorageKey)
    if (extraToPending.length > 0) pendingAppendsByKey.delete(toStorageKey)
    if (nextFailed !== failed) failedLostCardsByKey.set(toStorageKey, nextFailed)
    if (writeRawLostCards(toStorageKey, nextFailed)) {
      failedIncludedSourcesByKey.delete(toStorageKey)
      clearPersistedSources(alreadyIncluded.values(), scope)
      return { ok: true, durable: true, pending: [] }
    }
    return { ok: true, durable: false, pending: [] }
  }
  const fromRead = tryReadRawLostCards(fromStorageKey)
  if (!fromRead.ok) return { ok: false }
  const fromPendingAppends = pendingAppendsByKey.get(fromStorageKey) ?? []
  const fromCards =
    fromPendingAppends.length > 0 ? [...fromRead.cards, ...fromPendingAppends] : fromRead.cards
  if (fromCards.length === 0) {
    if (fromScope === scope) clearPersistedAlias(fromVersionKey, scope)
    return { ok: true, durable: true, pending: [] }
  }
  const toRead = tryReadRawLostCards(toStorageKey)
  if (!toRead.ok) return { ok: false }
  const pendingAppends = pendingAppendsByKey.get(toStorageKey) ?? []
  const merged = [...toRead.cards, ...pendingAppends, ...fromCards]
  if (saveString(toStorageKey, JSON.stringify(merged))) {
    failedLostCardsByKey.delete(toStorageKey)
    pendingAppendsByKey.delete(toStorageKey)
    pendingAppendsByKey.delete(fromStorageKey)
    const includedSources = failedIncludedSourcesByKey.get(toStorageKey)
    failedIncludedSourcesByKey.delete(toStorageKey)
    if (includedSources) clearPersistedSources(includedSources.values(), scope)
    clearRawLostCards(fromStorageKey)
    if (fromScope === scope) clearPersistedAlias(fromVersionKey, scope)
    return { ok: true, durable: true, pending: [] }
  }
  if (fromScope !== scope) {
    pendingAppendsByKey.delete(toStorageKey)
    pendingAppendsByKey.delete(fromStorageKey)
    failedLostCardsByKey.set(toStorageKey, merged)
    recordIncludedSource(toStorageKey, fromStorageKey, {
      scope: fromScope,
      versionKey: fromVersionKey,
    })
  }
  return { ok: true, durable: false, pending: fromCards }
}

export function loadUnresolvedLostCards(
  deckVersionKey: string | undefined,
  scope = currentCollectionScope(),
): LostCardsLoadResult {
  if (!deckVersionKey) return { ok: true, cards: [] }
  const aliasesRead = tryReadPersistedAliases(scope)
  if (!aliasesRead.ok) return { ok: false }
  const resolvedKey = resolveVersionKey(deckVersionKey, scope)
  const key = lostCardsStorageKey(resolvedKey, scope)
  if (!key) return { ok: true, cards: [] }
  const alreadyIncluded = failedIncludedSourcesByKey.get(key)
  const pendingFromSources: DeckScanLostCard[] = []
  for (const sourceKey of sourceKeysForTarget(resolvedKey, scope)) {
    const sourceStorageKey = lostCardsStorageKey(sourceKey, scope)
    if (sourceStorageKey && alreadyIncluded?.has(sourceStorageKey)) continue
    const migrated = tryMigrateSourceToTarget(sourceKey, resolvedKey, scope)
    if (!migrated.ok) return { ok: false }
    pendingFromSources.push(...migrated.pending)
  }
  const pendingAppends = pendingAppendsByKey.get(key) ?? []
  const failed = failedLostCardsByKey.get(key)
  if (failed) {
    const combinedFailed = pendingAppends.length > 0 ? [...failed, ...pendingAppends] : [...failed]
    if (pendingAppends.length > 0) {
      pendingAppendsByKey.delete(key)
      failedLostCardsByKey.set(key, combinedFailed)
    }
    if (pendingFromSources.length === 0) {
      if (writeRawLostCards(key, combinedFailed)) {
        const includedSources = failedIncludedSourcesByKey.get(key)
        failedIncludedSourcesByKey.delete(key)
        if (includedSources) clearPersistedSources(includedSources.values(), scope)
      }
    }
    return {
      ok: true,
      cards:
        pendingFromSources.length > 0 ? [...combinedFailed, ...pendingFromSources] : combinedFailed,
    }
  }
  const targetRead = tryReadStorageString(key)
  if (!targetRead.ok) return { ok: false }
  const targetCards = parseLostCards(targetRead.value)
  if (pendingAppends.length > 0) {
    const mergedTarget = [...targetCards, ...pendingAppends]
    pendingAppendsByKey.delete(key)
    writeRawLostCards(key, mergedTarget)
    return {
      ok: true,
      cards:
        pendingFromSources.length > 0 ? [...mergedTarget, ...pendingFromSources] : mergedTarget,
    }
  }
  return {
    ok: true,
    cards: pendingFromSources.length > 0 ? [...targetCards, ...pendingFromSources] : targetCards,
  }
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
  pendingAppendsByKey.delete(key)
  const saved = writeRawLostCards(key, cards)
  if (saved) {
    const includedSources = failedIncludedSourcesByKey.get(key)
    failedIncludedSourcesByKey.delete(key)
    const allSources = new Map<string, TrackedSource>(includedSources ?? [])
    for (const sourceKey of sources) {
      const sourceStorageKey = lostCardsStorageKey(sourceKey, scope)
      if (sourceStorageKey) allSources.set(sourceStorageKey, { scope, versionKey: sourceKey })
    }
    clearPersistedSources(allSources.values(), scope)
  } else if (sources.length > 0) {
    for (const sourceKey of sources) {
      const sourceStorageKey = lostCardsStorageKey(sourceKey, scope)
      if (sourceStorageKey) {
        pendingAppendsByKey.delete(sourceStorageKey)
        recordIncludedSource(key, sourceStorageKey, { scope, versionKey: sourceKey })
      }
    }
  }
  return saved
}

export function appendUnresolvedLostCards(
  deckVersionKey: string | undefined,
  extraCards: readonly DeckScanLostCard[],
  scope = currentCollectionScope(),
): boolean {
  if (!deckVersionKey || extraCards.length === 0) return true
  const loaded = loadUnresolvedLostCards(deckVersionKey, scope)
  if (loaded.ok) {
    return saveUnresolvedLostCards(deckVersionKey, [...loaded.cards, ...extraCards], scope)
  }
  const resolvedKey = resolveVersionKey(deckVersionKey, scope)
  const key = lostCardsStorageKey(resolvedKey, scope)
  if (key) {
    pendingAppendsByKey.set(key, [...(pendingAppendsByKey.get(key) ?? []), ...extraCards])
  }
  return false
}

export function migrateUnresolvedLostCards(
  fromVersionKey: string | undefined,
  toVersionKey: string | undefined,
  scope = currentCollectionScope(),
  fromScope = scope,
): boolean {
  if (!fromVersionKey || !toVersionKey) return true
  if (fromScope === scope && fromVersionKey === toVersionKey) return true
  sessionAliasesByScope.get(scope)?.delete(toVersionKey)
  clearPersistedAlias(toVersionKey, scope)
  if (fromScope === scope) recordVersionAlias(fromVersionKey, toVersionKey, scope)
  const result = tryMigrateSourceToTarget(fromVersionKey, toVersionKey, scope, fromScope)
  return result.ok && result.durable
}
