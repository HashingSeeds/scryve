import { useSyncExternalStore } from "react"

import {
  addDeclinedSyncKeys,
  enqueueSyncRecords,
  readSyncState,
  syncKey,
  unclaimedLocalRecords,
  writeSyncState,
  type SyncRecord,
} from "./collectionOutbox"
import { adoptLocalCollection } from "./collectionStore"

export interface CollectionClaim {
  scope: string
  cards: number
  /** why: another tab can change the signed-out cards between the offer and the decision; only these records follow the decision. */
  ids: string[]
  onDecided: () => void
}

export type ClaimDecision = "add" | "keep" | "later"

let pending: CollectionClaim | undefined
// why: kept in memory, so Decide later holds through a reconnect and asks again only on the next launch.
const deferred = new Set<string>()
const listeners = new Set<() => void>()

function setPending(next: CollectionClaim | undefined) {
  pending = next
  for (const listener of listeners) listener()
}

export const currentCollectionClaim = () => pending

export function useCollectionClaim(): CollectionClaim | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    currentCollectionClaim,
    currentCollectionClaim,
  )
}

export function offerCollectionClaim(scope: string, onDecided: () => void): () => void {
  if (deferred.has(scope)) {
    // why: a deferred decision must not stall an already-synced account on a revisit, so its session still starts.
    if (!readSyncState(scope)) writeSyncState(scope, { cursor: 0, uploaded: false })
    onDecided()
    return () => {}
  }
  const records = unclaimedLocalRecords(scope)
  if (records.length === 0) {
    if (!readSyncState(scope)) writeSyncState(scope, { cursor: 0, uploaded: false })
    onDecided()
    return () => {}
  }
  // why: asked whenever undecided signed-out cards exist, even with sync state, since only this prompt moves them into the account.
  const ids = records.map(syncKey)
  const claim = { scope, cards: offeredCardCount(records), ids, onDecided }
  setPending(claim)
  return () => {
    if (pending === claim) setPending(undefined)
  }
}

const offeredCardCount = (records: readonly SyncRecord[]) =>
  records.reduce(
    (sum, record) => sum + (record.type === "collectionEntry" ? record.quantity : 0),
    0,
  )

function reoffer(claim: CollectionClaim): void {
  if (deferred.has(claim.scope)) return
  const records = unclaimedLocalRecords(claim.scope)
  if (records.length === 0) return
  // why: cards that arrived after the offer need their own decision, so the prompt opens again for them.
  setPending({
    scope: claim.scope,
    cards: offeredCardCount(records),
    ids: records.map(syncKey),
    onDecided: claim.onDecided,
  })
}

export function decideCollectionClaim(claim: CollectionClaim, decision: ClaimDecision): void {
  if (pending !== claim) return
  setPending(undefined)
  if (decision === "later") {
    deferred.add(claim.scope)
    // why: deciding later must not stall an already-synced account, so its session still starts.
    if (!readSyncState(claim.scope)) writeSyncState(claim.scope, { cursor: 0, uploaded: false })
    claim.onDecided()
    return
  }
  if (decision === "keep") {
    addDeclinedSyncKeys(claim.scope, claim.ids)
    if (!readSyncState(claim.scope)) writeSyncState(claim.scope, { cursor: 0, uploaded: false })
    claim.onDecided()
    reoffer(claim)
    return
  }
  const adopted = readSyncState(claim.scope) !== undefined
  adoptLocalCollection(claim.scope, new Set(claim.ids), (written) => {
    // why: an existing sync keeps its cursor; only the records written locally join the outbox.
    if (adopted) enqueueSyncRecords(claim.scope, written)
    else writeSyncState(claim.scope, { cursor: 0, uploaded: false })
  })
  claim.onDecided()
  reoffer(claim)
}
