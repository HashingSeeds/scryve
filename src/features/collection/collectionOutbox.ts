import { Platform } from "react-native"
import type { FunctionArgs, FunctionReturnType } from "convex/server"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import {
  LOCAL_COLLECTION_SCOPE,
  type StoredBinder,
  type StoredCollectionEntry,
} from "@/storage/localDbTypes"

import type { api } from "../../../convex/_generated/api"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import { syncRecordFits } from "../../../convex/lib/syncLimits"

export type SyncRecord = FunctionArgs<typeof api.sync.push>["records"][number]
export type PulledRecord = FunctionReturnType<typeof api.sync.changesSince>["page"][number]

export interface SyncState {
  cursor: number
  uploaded: boolean
}

// why: one state and one outbox per account, so a queued edit only ever reaches the account it was made under.
const STATE_PREFIX = "scryve.collectionSync.v1.state."
const ACTIVE_KEY = "scryve.collectionSync.v1.active"
const OUTBOX_PREFIX = "scryve.collectionSync.v1.outbox."

const listeners = new Set<(scope: string) => void>()

export function readSyncState(scope: string): SyncState | undefined {
  const raw = localCardDb.getKv(`${STATE_PREFIX}${scope}`)
  return raw ? (JSON.parse(raw) as SyncState) : undefined
}

export function writeSyncState(scope: string, state: SyncState): void {
  localCardDb.setKv(`${STATE_PREFIX}${scope}`, JSON.stringify(state))
}

export const activeSyncScope = () => localCardDb.getKv(ACTIVE_KEY)

export const activateSyncScope = (scope: string) => localCardDb.setKv(ACTIVE_KEY, scope)

/** why: stops an older sync session if another account becomes active before the previous one unmounts. */
export function releaseSyncScope(signedIn: string): void {
  const active = activeSyncScope()
  if (active !== undefined && active !== signedIn) localCardDb.deleteKv(ACTIVE_KEY)
}

export const syncKey = (record: { type: SyncRecord["type"]; id: string }) =>
  `${record.type}:${record.id}`

export const entryRecord = (entry: StoredCollectionEntry): SyncRecord => ({
  type: "collectionEntry",
  ...entry,
})

export const binderRecord = (binder: StoredBinder): SyncRecord => ({ type: "binder", ...binder })

export function localSyncRecords(scope: string): SyncRecord[] {
  return [
    ...localCardDb.listBinders(undefined, scope).map(binderRecord),
    ...localCardDb
      .listCollectionEntries({ includeDeleted: true, ownerScope: scope })
      .map(entryRecord),
  ]
}

function batchCatalogPrintings(
  entries: readonly { game: string; printingId: string; language?: string }[],
): Map<string, Map<string, CatalogPrinting>> {
  const idsByCatalogGame = new Map<string, string[]>()
  for (const entry of entries) {
    const catalogGame = localizedCatalogGame(entry.game, entry.language)
    const ids = idsByCatalogGame.get(catalogGame)
    if (ids) ids.push(entry.printingId)
    else idsByCatalogGame.set(catalogGame, [entry.printingId])
    if (catalogGame !== entry.game) {
      const baseIds = idsByCatalogGame.get(entry.game)
      if (baseIds) baseIds.push(entry.printingId)
      else idsByCatalogGame.set(entry.game, [entry.printingId])
    }
  }
  const result = new Map<string, Map<string, CatalogPrinting>>()
  for (const [catalogGame, printingIds] of idsByCatalogGame) {
    result.set(catalogGame, catalogDb.getPrintingsBatch(catalogGame, printingIds))
  }
  return result
}

function lookupBatchedPrinting(
  byCatalogGame: Map<string, Map<string, CatalogPrinting>>,
  entry: { game: string; printingId: string; language?: string },
): CatalogPrinting | undefined {
  const catalogGame = localizedCatalogGame(entry.game, entry.language)
  const localized = byCatalogGame.get(catalogGame)?.get(entry.printingId)
  if (localized) return localized
  return catalogGame !== entry.game
    ? byCatalogGame.get(entry.game)?.get(entry.printingId)
    : undefined
}

export function omitCatalogImageUrls(records: readonly SyncRecord[]): SyncRecord[] {
  const withImages = records.filter(
    (record): record is Extract<SyncRecord, { type: "collectionEntry" }> =>
      record.type === "collectionEntry" &&
      (record.imageUrl !== undefined || record.smallImageUrl !== undefined),
  )
  if (withImages.length === 0) return [...records]
  const printingsByGame = batchCatalogPrintings(withImages)
  return records.map((record) => {
    if (
      record.type !== "collectionEntry" ||
      (record.imageUrl === undefined && record.smallImageUrl === undefined)
    ) {
      return record
    }
    const printing = lookupBatchedPrinting(printingsByGame, record)
    if (!printing) return record
    const omitImage =
      record.imageUrl !== undefined &&
      printing.imageUrl !== undefined &&
      record.imageUrl === printing.imageUrl
    const omitSmall =
      record.smallImageUrl !== undefined &&
      (printing.smallImageUrl !== undefined
        ? record.smallImageUrl === printing.smallImageUrl
        : (omitImage || record.imageUrl === undefined) &&
          printing.imageUrl !== undefined &&
          record.smallImageUrl === printing.imageUrl)
    if (!omitImage && !omitSmall) return record
    const { imageUrl, smallImageUrl, ...rest } = record
    return {
      ...rest,
      ...(!omitImage && imageUrl !== undefined ? { imageUrl } : {}),
      ...(!omitSmall && smallImageUrl !== undefined ? { smallImageUrl } : {}),
    }
  })
}

export function catalogPrintingsForPulledRecords(
  records: readonly PulledRecord[],
): Map<PulledRecord, CatalogPrinting> {
  const needsImages: Extract<PulledRecord, { type: "collectionEntry" }>[] = []
  for (const record of records) {
    if (
      record.type === "collectionEntry" &&
      record.deletedAt === undefined &&
      (!record.imageUrl || !record.smallImageUrl)
    ) {
      needsImages.push(record)
    }
  }
  const resolved = new Map<PulledRecord, CatalogPrinting>()
  if (needsImages.length === 0) return resolved
  const printingsByGame = batchCatalogPrintings(needsImages)
  for (const record of needsImages) {
    const printing = lookupBatchedPrinting(printingsByGame, record)
    if (printing) resolved.set(record, printing)
  }
  return resolved
}

const outboxKey = (scope: string, key: string) => `${OUTBOX_PREFIX}${scope}/${key}`

/** why: queues only for accounts that sync here, so free and signed-out edits write nothing extra. One row per record keeps only its newest change. Oversized records stay on this device. */
export function enqueueSyncRecords(scope: string, records: readonly SyncRecord[]): void {
  if (
    Platform.OS === "web" ||
    records.length === 0 ||
    scope === LOCAL_COLLECTION_SCOPE ||
    !readSyncState(scope)
  )
    return
  const compacted = omitCatalogImageUrls(records)
  let queued = false
  localCardDb.transaction(() => {
    for (const record of compacted) {
      const key = outboxKey(scope, syncKey(record))
      if (!syncRecordFits(record)) {
        localCardDb.deleteKv(key)
        continue
      }
      localCardDb.setKv(key, JSON.stringify(record))
      queued = true
    }
  })
  if (queued) for (const listener of listeners) listener(scope)
}

/** why: earlier builds initialized sync state during claim on web and free mobile accounts, leaving undrained outbox entries; always clear never-uploaded sync state so later free edits stop queueing, while preserving any queued binder deletion in case Pro renews. */
export function clearLeakedSyncOutbox(scope: string, options?: { force?: boolean }): void {
  if (scope === LOCAL_COLLECTION_SCOPE) return
  const state = readSyncState(scope)
  if (!options?.force && (!state || state.uploaded || state.cursor !== 0)) return
  const prefix = outboxKey(scope, "")
  localCardDb.transaction(() => {
    for (const key of localCardDb.listKvKeysByPrefix(prefix)) {
      if (!options?.force) {
        const raw = localCardDb.getKv(key)
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { type?: string; deletedAt?: number }
            if (parsed.type === "binder" && parsed.deletedAt !== undefined) continue
          } catch {
            continue
          }
        }
      }
      localCardDb.deleteKv(key)
    }
    localCardDb.deleteKv(`${STATE_PREFIX}${scope}`)
    if (activeSyncScope() === scope) localCardDb.deleteKv(ACTIVE_KEY)
  })
}

export function localCollectionCardCount(): number {
  return localCardDb
    .listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })
    .reduce((sum, entry) => sum + entry.quantity, 0)
}

// why: rows migrated from the shared pre-scoping table cannot be attributed to an account, so they never join one through the claim prompt.
const CLAIM_MIGRATED_KEY = "scryve.collectionSync.v1.claimMigrated"
const CLAIM_DECLINED_PREFIX = "scryve.collectionSync.v1.claimDeclined."

export function readMigratedSyncKeys(): Set<string> {
  const raw = localCardDb.getKv(CLAIM_MIGRATED_KEY)
  return new Set(raw ? (JSON.parse(raw) as string[]) : [])
}

export function addMigratedSyncKeys(keys: readonly string[]): void {
  if (keys.length === 0) return
  const migrated = readMigratedSyncKeys()
  for (const key of keys) migrated.add(key)
  localCardDb.setKv(CLAIM_MIGRATED_KEY, JSON.stringify([...migrated]))
}

export function readDeclinedSyncKeys(scope: string): Set<string> {
  const raw = localCardDb.getKv(`${CLAIM_DECLINED_PREFIX}${scope}`)
  return new Set(raw ? (JSON.parse(raw) as string[]) : [])
}

export function addDeclinedSyncKeys(scope: string, keys: readonly string[]): void {
  if (keys.length === 0) return
  const declined = readDeclinedSyncKeys(scope)
  for (const key of keys) declined.add(key)
  localCardDb.setKv(`${CLAIM_DECLINED_PREFIX}${scope}`, JSON.stringify([...declined]))
}

/** why: adopt moves only cards the player has not decided about; kept cards stay signed out. Lapsed-Pro recovery includes migrated rows explicitly when the account has no rows of its own. */
export function unclaimedLocalRecords(
  scope: string,
  options?: { includeMigrated?: boolean },
): SyncRecord[] {
  const declined = readDeclinedSyncKeys(scope)
  const migrated = options?.includeMigrated ? undefined : readMigratedSyncKeys()
  return localSyncRecords(LOCAL_COLLECTION_SCOPE).filter(
    (record) =>
      !declined.has(syncKey(record)) &&
      (!migrated || !migrated.has(syncKey(record))) &&
      (record.type === "binder" || record.deletedAt === undefined),
  )
}

const declinedScopes = (): string[] =>
  localCardDb
    .listKvKeysByPrefix(CLAIM_DECLINED_PREFIX)
    .map((key) => key.slice(CLAIM_DECLINED_PREFIX.length))

export interface ClaimRestrictions {
  migrated: Set<string>
  declined: { scope: string; keys: Set<string> }[]
}

export function readClaimRestrictions(): ClaimRestrictions {
  const migrated = readMigratedSyncKeys()
  const declined = declinedScopes()
    .sort()
    .map((scope) => ({ scope, keys: readDeclinedSyncKeys(scope) }))
  return { migrated, declined }
}

/** why: stacks decided by different sets of accounts must not merge, or the surviving id drops the accounts that never saw the copies it absorbed. */
export function claimRestrictionOf(
  id: string,
  restrictions?: ClaimRestrictions,
): string | undefined {
  const snapshot = restrictions ?? readClaimRestrictions()
  const key = `collectionEntry:${id}`
  const parts: string[] = []
  if (snapshot.migrated.has(key)) parts.push("migrated")
  for (const { scope, keys } of snapshot.declined) {
    if (keys.has(key)) parts.push(scope)
  }
  return parts.length === 0 ? undefined : parts.sort().join("\n")
}

/** why: callers checking many records build the map once instead of rescanning the signed-out collection per record. */
export function localRecordVersions(): Map<string, SyncRecord> {
  return new Map(
    localSyncRecords(LOCAL_COLLECTION_SCOPE)
      .filter((record) => record.type === "binder" || record.deletedAt === undefined)
      .map((record) => [syncKey(record), record]),
  )
}

/** why: on web another tab can rewrite a row between the offer and the move; a decision or adopt must follow the version it saw. */
export function localRecordMatches(
  record: SyncRecord,
  versions?: Map<string, SyncRecord>,
): boolean {
  const current = (versions ?? localRecordVersions()).get(syncKey(record))
  return current !== undefined && JSON.stringify(current) === JSON.stringify(record)
}

/** why: a split of a decided stack is a copy of it, so the split inherits the decision instead of re-opening it. */
export function restrictClaimLike(
  sourceId: string,
  newId: string,
  restrictions?: ClaimRestrictions,
): void {
  const snapshot = restrictions ?? readClaimRestrictions()
  const sourceKey = `collectionEntry:${sourceId}`
  const newKey = `collectionEntry:${newId}`
  if (snapshot.migrated.has(sourceKey)) {
    addMigratedSyncKeys([newKey])
    snapshot.migrated.add(newKey)
  }
  for (const { scope, keys } of snapshot.declined) {
    if (keys.has(sourceKey)) {
      addDeclinedSyncKeys(scope, [newKey])
      keys.add(newKey)
    }
  }
}

export function pendingSyncRecord(scope: string, key: string): SyncRecord | undefined {
  const raw = localCardDb.getKv(outboxKey(scope, key))
  return raw ? (JSON.parse(raw) as SyncRecord) : undefined
}

export function pendingSyncRecords(scope: string, limit: number): SyncRecord[] {
  const prefix = outboxKey(scope, "")
  return localCardDb.listKvKeysByPrefix(prefix, limit).flatMap((key) => {
    const raw = localCardDb.getKv(key)
    return raw ? [JSON.parse(raw) as SyncRecord] : []
  })
}

export function dropPendingSyncRecord(scope: string, key: string): void {
  localCardDb.deleteKv(outboxKey(scope, key))
}

/** why: a record edited again while its push was in flight stays queued, or that edit never leaves the device. */
export function settleSyncRecords(scope: string, sent: readonly SyncRecord[]): void {
  for (const record of sent) {
    const key = outboxKey(scope, syncKey(record))
    if (localCardDb.getKv(key) === JSON.stringify(record)) localCardDb.deleteKv(key)
  }
}

export function onSyncRecordsQueued(listener: (scope: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
