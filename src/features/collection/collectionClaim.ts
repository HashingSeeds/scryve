import { useSyncExternalStore } from "react"

import { localCollectionCardCount, readSyncState, writeSyncState } from "./collectionOutbox"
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
  if (!readSyncState(scope)) {
    if (deferred.has(scope)) return () => {}
    const cards = localCollectionCardCount()
    if (cards > 0) {
      const claim = { scope, cards, onDecided }
      setPending(claim)
      return () => {
        if (pending === claim) setPending(undefined)
      }
    }
    writeSyncState(scope, { cursor: 0, uploaded: false })
  }
  onDecided()
  return () => {}
}

export function decideCollectionClaim(claim: CollectionClaim, decision: ClaimDecision): void {
  if (pending !== claim) return
  setPending(undefined)
  if (decision === "later") {
    deferred.add(claim.scope)
    return
  }
  if (decision === "add") {
    adoptLocalCollection(claim.scope, () =>
      writeSyncState(claim.scope, { cursor: 0, uploaded: false }),
    )
  } else {
    writeSyncState(claim.scope, { cursor: 0, uploaded: false })
  }
  claim.onDecided()
}
