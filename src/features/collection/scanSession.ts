import type { StoredCollectionEntry } from "@/storage/localDbTypes"

import { valueCollectionEntries } from "./cardPricing"

export interface ScannedSessionItem {
  entryId: string
  binderId: string | undefined
  cents: number
}

export interface ScanSessionState {
  items: Map<number, ScannedSessionItem>
  totalCents: number
  countsByBinder: Map<string | undefined, number>
}

export function createScanSession(): ScanSessionState {
  return {
    items: new Map(),
    totalCents: 0,
    countsByBinder: new Map(),
  }
}

export function resetScanSession(session: ScanSessionState): void {
  session.items.clear()
  session.totalCents = 0
  session.countsByBinder.clear()
}

function adjustBinderCount(
  countsByBinder: Map<string | undefined, number>,
  binderId: string | undefined,
  delta: number,
): void {
  const next = (countsByBinder.get(binderId) ?? 0) + delta
  if (next <= 0) countsByBinder.delete(binderId)
  else countsByBinder.set(binderId, next)
}

export function recordScannedItem(
  session: ScanSessionState,
  scanId: number,
  item: ScannedSessionItem,
): void {
  const previous = session.items.get(scanId)
  if (previous) {
    session.totalCents -= previous.cents
    adjustBinderCount(session.countsByBinder, previous.binderId, -1)
  }
  session.items.set(scanId, item)
  session.totalCents += item.cents
  adjustBinderCount(session.countsByBinder, item.binderId, 1)
}

export function removeScannedItem(
  session: ScanSessionState,
  scanId: number,
): ScannedSessionItem | undefined {
  const previous = session.items.get(scanId)
  if (!previous) return undefined
  session.items.delete(scanId)
  session.totalCents -= previous.cents
  adjustBinderCount(session.countsByBinder, previous.binderId, -1)
  return previous
}

export function repriceScanSession(
  session: ScanSessionState,
  game: string,
  readEntry: (entryId: string) => StoredCollectionEntry | undefined,
): number {
  if (session.items.size === 0) {
    session.totalCents = 0
    return 0
  }
  const entriesById = new Map<string, StoredCollectionEntry | undefined>()
  for (const item of session.items.values()) {
    if (!entriesById.has(item.entryId)) entriesById.set(item.entryId, readEntry(item.entryId))
  }
  const uniqueEntries: StoredCollectionEntry[] = []
  for (const entry of entriesById.values()) {
    if (entry) uniqueEntries.push({ ...entry, quantity: 1 })
  }
  const centsByEntryId = new Map<string, number>()
  for (const valued of valueCollectionEntries(game, uniqueEntries).items) {
    centsByEntryId.set(valued.entry.id, valued.retailCents)
  }
  let totalCents = 0
  for (const item of session.items.values()) {
    const cents = centsByEntryId.get(item.entryId) ?? 0
    item.cents = cents
    totalCents += cents
  }
  session.totalCents = totalCents
  return totalCents
}
