import { useSyncExternalStore } from "react"
import { AppState } from "react-native"

import {
  addDeclinedSyncKeys,
  enqueueSyncRecords,
  localRecordMatches,
  localRecordVersions,
  readSyncState,
  syncKey,
  unclaimedLocalRecords,
  writeSyncState,
  type SyncRecord,
} from "./collectionOutbox"
import { claimLegacyIntoLocal, adoptLocalCollection } from "./collectionStore"

export interface CollectionClaim {
  scope: string
  cards: number
  /** why: another tab can change or add signed-out cards between the offer and the decision; the decision follows these versions. */
  records: SyncRecord[]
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

/** why: a foreground resume is the retry for legacy rows whose earlier move could not fit, and it works whether the player is signed in or not. */
export function watchForegroundForLegacyClaim(): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") claimLegacyIntoLocal()
  })
  return () => subscription?.remove()
}

export function offerCollectionClaim(scope: string, onDecided: () => void): () => void {
  claimLegacyIntoLocal()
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
  const claim = { scope, cards: offeredCardCount(records), records, onDecided }
  setPending(claim)
  // why: a reoffer replaces the pending claim object, so the cleanup must clear whatever this scope has pending, or sign-out would leave a stale prompt that can still adopt.
  return () => {
    if (pending?.scope === scope) setPending(undefined)
  }
}

const offeredCardCount = (records: readonly SyncRecord[]) =>
  records.reduce(
    (sum, record) => sum + (record.type === "collectionEntry" ? record.quantity : 0),
    0,
  )

function reoffer(claim: CollectionClaim): void {
  if (deferred.has(claim.scope)) return
  claimLegacyIntoLocal()
  const records = unclaimedLocalRecords(claim.scope)
  if (records.length === 0) return
  // why: cards that arrived or changed after the offer need their own decision, so the prompt opens again for them.
  setPending({
    scope: claim.scope,
    cards: offeredCardCount(records),
    records,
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
  // why: a stack another tab changed since the offer needs its own decision, so only offered-and-unchanged records follow the decision.
  const versions = localRecordVersions()
  const applicable = claim.records.filter((record) => localRecordMatches(record, versions))
  if (decision === "keep") {
    addDeclinedSyncKeys(claim.scope, applicable.map(syncKey))
    if (!readSyncState(claim.scope)) writeSyncState(claim.scope, { cursor: 0, uploaded: false })
    claim.onDecided()
    reoffer(claim)
    return
  }
  const adopted = readSyncState(claim.scope) !== undefined
  // why: a failed adopt rolls its writes back; leaving the prompt up lets the player retry the Add instead of losing the decision.
  try {
    adoptLocalCollection(claim.scope, applicable, (written) => {
      // why: an existing sync keeps its cursor; only the records written locally join the outbox.
      if (adopted) enqueueSyncRecords(claim.scope, written)
      else writeSyncState(claim.scope, { cursor: 0, uploaded: false })
    })
  } catch (error) {
    setPending(claim)
    throw error
  }
  claim.onDecided()
  reoffer(claim)
}
