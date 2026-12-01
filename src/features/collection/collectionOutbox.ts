import type { FunctionArgs, FunctionReturnType } from "convex/server"

import { localCardDb } from "@/storage/localDb"
import type { StoredBinder, StoredCollectionEntry } from "@/storage/localDbTypes"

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
const KEPT_PREFIX = "scryve.collectionSync.v1.kept."

const listeners = new Set<() => void>()

export function readSyncState(scope: string): SyncState | undefined {
  const raw = localCardDb.getKv(`${STATE_PREFIX}${scope}`)
  return raw ? (JSON.parse(raw) as SyncState) : undefined
}

export function writeSyncState(scope: string, state: SyncState): void {
  localCardDb.setKv(`${STATE_PREFIX}${scope}`, JSON.stringify(state))
}

export const activeSyncScope = () => localCardDb.getKv(ACTIVE_KEY)

export const activateSyncScope = (scope: string) => localCardDb.setKv(ACTIVE_KEY, scope)

/** why: edits made while another account is signed in belong to that account, so the previous one stops queueing them. */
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

export function localSyncRecords(): SyncRecord[] {
  return [
    ...localCardDb.listBinders().map(binderRecord),
    ...localCardDb.listCollectionEntries({ includeDeleted: true }).map(entryRecord),
  ]
}

const outboxKey = (scope: string, key: string) => `${OUTBOX_PREFIX}${scope}/${key}`
export const isKept = (record: SyncRecord) =>
  localCardDb.getKv(`${KEPT_PREFIX}${syncKey(record)}`) !== undefined

/** why: queues only while an account syncs here, so a free user's edits write nothing extra. One row per record keeps only its newest change. Kept and oversized records stay on this device. */
export function enqueueSyncRecords(records: readonly SyncRecord[]): void {
  const scope = activeSyncScope()
  if (records.length === 0 || scope === undefined) return
  let queued = false
  localCardDb.transaction(() => {
    for (const record of records) {
      if (isKept(record)) continue
      const key = outboxKey(scope, syncKey(record))
      if (!syncRecordFits(record)) {
        localCardDb.deleteKv(key)
        continue
      }
      localCardDb.setKv(key, JSON.stringify(record))
      queued = true
    }
  })
  if (queued) for (const listener of listeners) listener()
}

export function keepRecords(records: readonly SyncRecord[]): void {
  localCardDb.transaction(() => {
    for (const record of records) localCardDb.setKv(`${KEPT_PREFIX}${syncKey(record)}`, "1")
  })
}

// why: another account may still hold queued copies of these records, which would upload when it returns.
export function keepLocalRecords(): void {
  const records = localSyncRecords()
  const kept = new Set(records.map(syncKey))
  localCardDb.transaction(() => {
    keepRecords(records)
    for (const key of localCardDb.getAllKvKeys())
      if (key.startsWith(OUTBOX_PREFIX) && kept.has(key.slice(key.indexOf("/") + 1)))
        localCardDb.deleteKv(key)
  })
}

export function unkeptCardCount(): number {
  return localCardDb
    .listCollectionEntries()
    .reduce((sum, entry) => (isKept(entryRecord(entry)) ? sum : sum + entry.quantity), 0)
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

export function onSyncRecordsQueued(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
