import type { FunctionArgs, FunctionReturnType } from "convex/server"

import { localCardDb } from "@/storage/localDb"
import {
  LOCAL_COLLECTION_SCOPE,
  type StoredBinder,
  type StoredCollectionEntry,
} from "@/storage/localDbTypes"

import type { api } from "../../../convex/_generated/api"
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

const outboxKey = (scope: string, key: string) => `${OUTBOX_PREFIX}${scope}/${key}`

/** why: queues only for accounts that sync here, so free and signed-out edits write nothing extra. One row per record keeps only its newest change. Oversized records stay on this device. */
export function enqueueSyncRecords(scope: string, records: readonly SyncRecord[]): void {
  if (records.length === 0 || scope === LOCAL_COLLECTION_SCOPE || !readSyncState(scope)) return
  let queued = false
  localCardDb.transaction(() => {
    for (const record of records) {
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

/** why: adopt moves only cards the player has not decided about; kept cards stay signed out. */
export function unclaimedLocalRecords(scope: string): SyncRecord[] {
  const declined = readDeclinedSyncKeys(scope)
  const migrated = readMigratedSyncKeys()
  return localSyncRecords(LOCAL_COLLECTION_SCOPE).filter(
    (record) =>
      !declined.has(syncKey(record)) &&
      !migrated.has(syncKey(record)) &&
      (record.type === "binder" || record.deletedAt === undefined),
  )
}

export function undecidedLocalCardCount(scope: string): number {
  const declined = readDeclinedSyncKeys(scope)
  const migrated = readMigratedSyncKeys()
  return localCardDb
    .listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })
    .filter(
      (entry) =>
        entry.deletedAt === undefined &&
        !declined.has(syncKey(entryRecord(entry))) &&
        !migrated.has(syncKey(entryRecord(entry))),
    )
    .reduce((sum, entry) => sum + entry.quantity, 0)
}

const declinedScopes = (): string[] =>
  localCardDb
    .getAllKvKeys()
    .filter((key) => key.startsWith(CLAIM_DECLINED_PREFIX))
    .map((key) => key.slice(CLAIM_DECLINED_PREFIX.length))

/** why: a stack the player or the migration has decided about must not absorb undecided copies, or the decision silently covers cards the player never saw. */
export function claimRestrictedId(id: string): boolean {
  const key = `collectionEntry:${id}`
  if (readMigratedSyncKeys().has(key)) return true
  return declinedScopes().some((scope) => readDeclinedSyncKeys(scope).has(key))
}

/** why: a split of a decided stack is a copy of it, so the split inherits the decision instead of re-opening it. */
export function restrictClaimLike(sourceId: string, newId: string): void {
  const sourceKey = `collectionEntry:${sourceId}`
  const newKey = `collectionEntry:${newId}`
  if (readMigratedSyncKeys().has(sourceKey)) addMigratedSyncKeys([newKey])
  for (const scope of declinedScopes()) {
    if (readDeclinedSyncKeys(scope).has(sourceKey)) addDeclinedSyncKeys(scope, [newKey])
  }
}

export function pendingSyncRecord(scope: string, key: string): SyncRecord | undefined {
  const raw = localCardDb.getKv(outboxKey(scope, key))
  return raw ? (JSON.parse(raw) as SyncRecord) : undefined
}

export function pendingSyncRecords(scope: string, limit: number): SyncRecord[] {
  const prefix = outboxKey(scope, "")
  return localCardDb
    .getAllKvKeys()
    .filter((key) => key.startsWith(prefix))
    .slice(0, limit)
    .flatMap((key) => {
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
