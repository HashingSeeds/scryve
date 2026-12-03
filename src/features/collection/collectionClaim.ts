import { useSyncExternalStore } from "react"

import { LOCAL_COLLECTION_SCOPE } from "@/storage/localDbTypes"

import {
  addDeclinedSyncKeys,
  enqueueSyncRecords,
  localSyncRecords,
  readSyncState,
  syncKey,
  undecidedLocalCardCount,
  writeSyncState,
} from "./collectionOutbox"
import { adoptLocalCollection } from "./collectionStore"

export interface CollectionClaim {
  scope: string
  cards: number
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
  if (deferred.has(scope)) return () => {}
  if (undecidedLocalCardCount(scope) === 0) {
    if (!readSyncState(scope)) writeSyncState(scope, { cursor: 0, uploaded: false })
    onDecided()
    return () => {}
  }
  // why: asked whenever undecided signed-out cards exist, even with sync state, since only this prompt moves them into the account.
  const claim = { scope, cards: undecidedLocalCardCount(scope), onDecided }
  setPending(claim)
  return () => {
    if (pending === claim) setPending(undefined)
  }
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
    // why: declined keys, not a flag, so cards added signed out after this decision still get asked about.
    addDeclinedSyncKeys(claim.scope, localSyncRecords(LOCAL_COLLECTION_SCOPE).map(syncKey))
    if (!readSyncState(claim.scope)) writeSyncState(claim.scope, { cursor: 0, uploaded: false })
    claim.onDecided()
    return
  }
  const adopted = readSyncState(claim.scope) !== undefined
  adoptLocalCollection(claim.scope, (written) => {
    // why: an existing sync keeps its cursor; only the records written locally join the outbox.
    if (adopted) enqueueSyncRecords(claim.scope, written)
    else writeSyncState(claim.scope, { cursor: 0, uploaded: false })
  })
  claim.onDecided()
}
