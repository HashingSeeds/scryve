import { useSyncExternalStore } from "react"
import type { ConvexReactClient } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { convexErrorCode, convexRetryAfterMs } from "@/utils/convexError"

import {
  enqueueSyncRecords,
  localSyncRecords,
  onSyncRecordsQueued,
  pendingSyncRecords,
  readSyncState,
  settleSyncRecords,
  syncKey,
  writeSyncState,
  type SyncRecord,
  type SyncState,
} from "./collectionOutbox"
import { applySyncedRecords } from "./collectionStore"
import { api } from "../../../convex/_generated/api"

type ChangesPage = FunctionReturnType<typeof api.sync.changesSince>

export type SyncClient = Pick<ConvexReactClient, "query" | "mutation" | "watchQuery">

export type CollectionSyncStatus = "syncing" | "failed" | "limit" | undefined

// why: the most `sync.push` takes and `sync.changesSince` returns at once.
const BATCH = 500
// why: a run of scans goes up as one push instead of one per card.
const PUSH_DELAY_MS = 2_000

const STOPPED = new Error("Collection sync stopped")

let status: CollectionSyncStatus
const statusListeners = new Set<() => void>()

function setStatus(next: CollectionSyncStatus) {
  if (status === next) return
  status = next
  for (const listener of statusListeners) listener()
}

export function useCollectionSyncStatus(): CollectionSyncStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener)
      return () => {
        statusListeners.delete(listener)
      }
    },
    () => status,
    () => status,
  )
}

const retryDelay = (attempt: number) => Math.min(1_000 * 2 ** attempt, 60_000)

// why: only the head is watched and pulls are one-shot; a watched page re-runs on every write, which made deck sync's cost grow with the collection.
export function startCollectionSync(client: SyncClient, ownerId: string, scope: string) {
  // why: the collection is the device's, not the account's, so syncing it with a second account would copy one account's cards into the other.
  const claimed = readSyncState()
  if (claimed && claimed.scope !== scope) return () => {}
  if (!claimed) writeSyncState({ scope, cursor: 0, uploaded: false })
  const expectedOwnerId = ownerId
  let stopped = false
  let head: number | undefined
  let running = false
  let again = false
  let limited = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  async function live<T>(promise: Promise<T>): Promise<T> {
    const result = await promise
    if (stopped) throw STOPPED
    return result
  }

  function currentState(): SyncState {
    const state = readSyncState()
    if (state && state.scope !== scope) {
      stopped = true
      throw STOPPED
    }
    if (state) return state
    const fresh = { scope, cursor: 0, uploaded: false }
    writeSyncState(fresh)
    return fresh
  }

  async function pull(state: SyncState) {
    const since = state.cursor
    const seen = new Set<string>()
    const matched = new Set<string>()
    let top = since
    let cursor: string | null = null
    for (;;) {
      const page: ChangesPage = await live(
        client.query(api.sync.changesSince, {
          expectedOwnerId,
          since,
          paginationOpts: { numItems: BATCH, cursor },
        }),
      )
      for (const record of page.page) {
        seen.add(syncKey(record))
        top = Math.max(top, record.revision)
      }
      for (const key of applySyncedRecords(page.page)) matched.add(key)
      if (page.isDone) break
      cursor = page.continueCursor
    }
    state.cursor = top
    return { seen, matched }
  }

  async function push(state: SyncState, records: SyncRecord[]) {
    const result = await live(client.mutation(api.sync.push, { expectedOwnerId, records }))
    if (result.status === "limit_reached") {
      limited = true
      return false
    }
    applySyncedRecords(result.rejected)
    // why: a push that applies anything stamps one revision past the server's head, so landing right after this device's cursor means no other device wrote in between. A push that applies nothing returns the head as is, which may be another device's write.
    if (result.rejected.length < records.length && result.revision === state.cursor + 1) {
      state.cursor = result.revision
      writeSyncState(state)
    }
    return true
  }

  // why: the upload goes through the outbox, so a rate limit or a dropped connection resumes it instead of pulling the whole account again.
  async function upload(state: SyncState) {
    setStatus("syncing")
    state.cursor = 0
    const { seen, matched } = await pull(state)
    enqueueSyncRecords(
      localSyncRecords().filter((record) => {
        const key = syncKey(record)
        return !matched.has(key) && (record.deletedAt === undefined || seen.has(key))
      }),
    )
    state.uploaded = true
  }

  // why: the backend refuses a whole batch for one oversized record; this finds it and keeps it on the device so the rest of the queue still syncs.
  async function pushIsolatingInvalid(state: SyncState, records: SyncRecord[]): Promise<boolean> {
    try {
      return await push(state, records)
    } catch (error) {
      if (convexErrorCode(error) !== "invalid_sync_batch") throw error
      if (records.length === 1) {
        settleSyncRecords(records)
        return true
      }
      for (const record of records) if (!(await pushIsolatingInvalid(state, [record]))) return false
      return true
    }
  }

  async function cycle() {
    limited = false
    const state = currentState()
    if (!state.uploaded) await upload(state)
    else if (head !== undefined && head > state.cursor) await pull(state)
    writeSyncState(state)
    while (!limited) {
      const batch = pendingSyncRecords(BATCH)
      if (batch.length === 0) return
      if (!(await pushIsolatingInvalid(state, batch))) return
      settleSyncRecords(batch)
    }
  }

  async function run() {
    if (stopped || head === undefined) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      await cycle()
      attempt = 0
      setStatus(limited ? "limit" : undefined)
    } catch (error) {
      if (stopped) return
      const code = convexErrorCode(error)
      // why: the head watch errors the same way and runs this again once the account or Pro comes back.
      if (code === "sync_owner_changed" || code === "pro_required") {
        setStatus(undefined)
        return
      }
      if (code !== "rate_limited") setStatus("failed")
      clearTimeout(timer)
      timer = setTimeout(
        () => void run(),
        (code === "rate_limited" && convexRetryAfterMs(error)) || retryDelay(attempt++),
      )
    } finally {
      running = false
      if (again && !stopped) {
        again = false
        void run()
      }
    }
  }

  const watch = client.watchQuery(api.sync.head, { expectedOwnerId })
  const onHead = () => {
    let next: number | undefined
    try {
      next = watch.localQueryResult()
    } catch {
      // why: Pro lapsed or the account changed; stop until the head comes back, keeping everything on the device.
      head = undefined
      setStatus(undefined)
      return
    }
    if (next === undefined) return
    const first = head === undefined
    head = next
    const state = readSyncState()
    if (first || state?.scope !== scope || !state.uploaded || next > state.cursor) void run()
  }
  const unwatch = watch.onUpdate(onHead)
  onHead()
  const unqueue = onSyncRecordsQueued(() => {
    clearTimeout(timer)
    timer = setTimeout(() => void run(), PUSH_DELAY_MS)
  })

  return () => {
    stopped = true
    clearTimeout(timer)
    unwatch()
    unqueue()
    setStatus(undefined)
  }
}
