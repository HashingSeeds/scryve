import type { FunctionArgs, FunctionReturnType } from "convex/server"

import { localCardDb } from "@/storage/localDb"
import type { StoredBinder, StoredCollectionEntry } from "@/storage/localDbTypes"

import type { api } from "../../../convex/_generated/api"

export type SyncRecord = FunctionArgs<typeof api.sync.push>["records"][number]
export type PulledRecord = FunctionReturnType<typeof api.sync.changesSince>["page"][number]

export interface SyncState {
  scope: string
  cursor: number
  uploaded: boolean
}

const STATE_KEY = "scryve.collectionSync.v1.state"
const OUTBOX_PREFIX = "scryve.collectionSync.v1.outbox."

const listeners = new Set<() => void>()

export function readSyncState(): SyncState | undefined {
  const raw = localCardDb.getKv(STATE_KEY)
  return raw ? (JSON.parse(raw) as SyncState) : undefined
}

export function writeSyncState(state: SyncState): void {
  localCardDb.setKv(STATE_KEY, JSON.stringify(state))
}

export const syncKey = (record: { type: SyncRecord["type"]; id: string }) =>
  `${record.type}:${record.id}`

export const entryRecord = (entry: StoredCollectionEntry): SyncRecord => ({
  type: "collectionEntry",
  ...entry,
})

export const binderRecord = (binder: StoredBinder): SyncRecord => ({ type: "binder", ...binder })

export function localSyncRecords(): SyncRecord[] {
  return [
    ...localCardDb.listBinders().map(binderRecord),
    ...localCardDb.listCollectionEntries({ includeDeleted: true }).map(entryRecord),
  ]
}

/** why: queues only once this device has started syncing, so a free user's edits write nothing extra. One row per record keeps only its newest change. */
export function enqueueSyncRecords(records: readonly SyncRecord[]): void {
  if (records.length === 0 || localCardDb.getKv(STATE_KEY) === undefined) return
  localCardDb.transaction(() => {
    for (const record of records)
      localCardDb.setKv(`${OUTBOX_PREFIX}${syncKey(record)}`, JSON.stringify(record))
  })
  for (const listener of listeners) listener()
}

export function pendingSyncRecord(key: string): SyncRecord | undefined {
  const raw = localCardDb.getKv(`${OUTBOX_PREFIX}${key}`)
  return raw ? (JSON.parse(raw) as SyncRecord) : undefined
}

export function pendingSyncRecords(limit: number): SyncRecord[] {
  return localCardDb
    .getAllKvKeys()
    .filter((key) => key.startsWith(OUTBOX_PREFIX))
    .slice(0, limit)
    .flatMap((key) => {
      const raw = localCardDb.getKv(key)
      return raw ? [JSON.parse(raw) as SyncRecord] : []
    })
}

export function dropPendingSyncRecord(key: string): void {
  localCardDb.deleteKv(`${OUTBOX_PREFIX}${key}`)
}

/** why: a record edited again while its push was in flight stays queued, or that edit never leaves the device. */
export function settleSyncRecords(sent: readonly SyncRecord[]): void {
  for (const record of sent) {
    const key = `${OUTBOX_PREFIX}${syncKey(record)}`
    if (localCardDb.getKv(key) === JSON.stringify(record)) localCardDb.deleteKv(key)
  }
}

export function onSyncRecordsQueued(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
