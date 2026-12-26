import { useSyncExternalStore } from "react"
import type { ConvexReactClient } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { localCardDb } from "@/storage/localDb"
import { convexErrorCode, convexRetryAfterMs } from "@/utils/convexError"

import {
  activateSyncScope,
  activeSyncScope,
  binderRecord,
  enqueueSyncRecords,
  entryRecord,
  onSyncRecordsQueued,
  pendingSyncRecords,
  readSyncState,
  settleSyncRecords,
  syncKey,
  writeSyncState,
  type PulledRecord,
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
  activateSyncScope(scope)
  if (!readSyncState(scope)) writeSyncState(scope, { cursor: 0, uploaded: false })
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
    const state = readSyncState(scope)
    if (!state || activeSyncScope() !== scope) {
      stopped = true
      throw STOPPED
    }
    return state
  }

  // why: a page can end inside a revision, so a pull cut short resumes at the last page's final revision, not after it.
  async function pull(since: number, onPage: (page: PulledRecord[], resumeAt: number) => void) {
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
      top = page.page.at(-1)?.revision ?? top
      onPage(page.page, Math.max(since, top - 1))
      if (page.isDone) return top
      cursor = page.continueCursor
    }
  }

  async function pullChanges(state: SyncState) {
    state.cursor = await pull(state.cursor, (page, resumeAt) => {
      applySyncedRecords(scope, page)
      state.cursor = resumeAt
      writeSyncState(scope, state)
    })
  }

  async function push(state: SyncState, records: SyncRecord[]) {
    const result = await live(client.mutation(api.sync.push, { expectedOwnerId, records }))
    if (result.status === "limit_reached") {
      limited = true
      return false
    }
    applySyncedRecords(scope, result.rejected)
    // why: a push that applies anything stamps one revision past the server's head, so landing right after this device's cursor means no other device wrote in between. A push that applies nothing returns the head as is, which may be another device's write.
    if (result.rejected.length < records.length && result.revision === state.cursor + 1) {
      state.cursor = result.revision
      writeSyncState(scope, state)
    }
    return true
  }

  async function queueCollection() {
    enqueueSyncRecords(scope, localCardDb.listBinders(undefined, scope).map(binderRecord))
    // why: a shop's collection holds 500,000 entries, too many to read or queue in one step on a phone.
    let afterId = ""
    for (;;) {
      const entries = localCardDb.listStoredEntriesById(scope, afterId, BATCH)
      enqueueSyncRecords(
        scope,
        entries.filter(({ deletedAt }) => deletedAt === undefined).map(entryRecord),
      )
      if (entries.length < BATCH) return
      afterId = entries[entries.length - 1].id
      await live(new Promise((resolve) => setTimeout(resolve, 0)))
      currentState()
    }
  }

  // why: cards are queued before the pull, which drops the ones the account already has, so a rate limit, a dropped connection or a closed app resumes instead of pulling the whole account again.
  async function upload(state: SyncState) {
    setStatus("syncing")
    if (state.firstPull === undefined) {
      await queueCollection()
      state.firstPull = 0
      writeSyncState(scope, state)
    }
    state.cursor = await pull(state.firstPull, (page, resumeAt) => {
      const matched = applySyncedRecords(scope, page)
      // why: a card deleted here goes up only when the account still holds an older copy.
      const deleted = page.flatMap((record) => {
        if (record.type !== "collectionEntry" || matched.has(syncKey(record))) return []
        const local = localCardDb.getCollectionEntry(record.id, {
          ownerScope: scope,
          includeDeleted: true,
        })
        return local?.deletedAt === undefined ? [] : [entryRecord(local)]
      })
      enqueueSyncRecords(scope, deleted)
      state.firstPull = resumeAt
      writeSyncState(scope, state)
    })
    delete state.firstPull
    state.uploaded = true
  }

  async function cycle() {
    limited = false
    const state = currentState()
    if (!state.uploaded) await upload(state)
    else if (head !== undefined && head > state.cursor) await pullChanges(state)
    writeSyncState(scope, state)
    while (!limited) {
      const batch = pendingSyncRecords(scope, BATCH)
      if (batch.length === 0) return
      if (!(await push(state, batch))) return
      settleSyncRecords(scope, batch)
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
    const state = readSyncState(scope)
    if (first || !state?.uploaded || next > state.cursor) void run()
  }
  const unwatch = watch.onUpdate(onHead)
  onHead()
  const unqueue = onSyncRecordsQueued((queuedScope) => {
    if (queuedScope !== scope) return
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
