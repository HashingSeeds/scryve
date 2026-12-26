import { useSyncExternalStore } from "react"
import { AppState } from "react-native"

import type { UnclaimedCards } from "@/storage/localDbTypes"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import { openUnclaimedCards, setRecoveringMigrated } from "./collectionOutbox"
import { claimLegacyIntoLocal, currentCollectionScope, moveUnclaimedBatch } from "./collectionStore"

// why: one batch is one transaction on the JS thread, so it has to stay short enough on a phone that taps still land between batches.
const MOVE_BATCH = 50

export interface CollectionClaim {
  scope: string
  cards: number
  unclaimed: UnclaimedCards
  onDecided: () => void
  includeMigrated?: boolean
}

export type ClaimDecision = "add" | "keep" | "later"

let pending: CollectionClaim | undefined
// why: kept in memory, so Decide later holds through a reconnect and asks again only on the next launch.
const deferred = new Set<string>()
const listeners = new Set<() => void>()
let moving: CollectionClaim | undefined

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

export function watchForegroundForLegacyClaim(): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") claimLegacyIntoLocal()
  })
  return () => subscription?.remove()
}

export function offerCollectionClaim(
  scope: string,
  onDecided: () => void,
  options?: { includeMigrated?: boolean },
): () => void {
  claimLegacyIntoLocal()
  if (moving?.scope === scope) {
    // why: returning to the app mid-move offers again; the cards still waiting to move are already decided.
    moving = { ...moving, onDecided }
    return () => {}
  }
  if (deferred.has(scope)) {
    // why: a deferred decision must not stall an already-synced account on a revisit, so its session still starts.
    onDecided()
    return () => {}
  }
  const includeMigrated = Boolean(options?.includeMigrated)
  const unclaimed = openUnclaimedCards(scope, { includeMigrated })
  if (unclaimed.cards === 0) {
    onDecided()
    return () => {}
  }
  // why: asked whenever undecided signed-out cards exist, even with sync state, since only this prompt moves them into the account.
  setPending({ scope, cards: unclaimed.cards, unclaimed, onDecided, includeMigrated })
  // why: a reoffer replaces the pending claim object, so the cleanup must clear whatever this scope has pending, or sign-out would leave a stale prompt that can still adopt.
  return () => {
    if (pending?.scope === scope) setPending(undefined)
  }
}

function reoffer(claim: CollectionClaim): void {
  if (deferred.has(claim.scope)) return
  claimLegacyIntoLocal()
  const unclaimed = openUnclaimedCards(claim.scope, { includeMigrated: claim.includeMigrated })
  // why: cards that arrived or changed after the offer need their own decision, so the prompt opens again for them.
  if (unclaimed.cards > 0) setPending({ ...claim, cards: unclaimed.cards, unclaimed })
}

function moveCards(claim: CollectionClaim): void {
  try {
    if (moveUnclaimedBatch(claim.scope, claim.unclaimed, MOVE_BATCH)) {
      setTimeout(() => {
        // why: once signed out, new cards land in the collection being moved, and those were never offered.
        if (currentCollectionScope() === claim.scope) moveCards(claim)
        else moving = undefined
      }, 0)
      return
    }
  } catch (error) {
    // why: a failed batch rolls its writes back; asking again for what is left lets the player retry instead of losing the decision.
    const stopped = moving ?? claim
    moving = undefined
    reoffer(stopped)
    reportCrash(error instanceof Error ? error : new Error(String(error)), ErrorType.HANDLED)
    return
  }
  if (claim.includeMigrated) setRecoveringMigrated(claim.scope, false)
  const { onDecided } = moving ?? claim
  moving = undefined
  onDecided()
  reoffer({ ...claim, onDecided })
}

export function decideCollectionClaim(claim: CollectionClaim, decision: ClaimDecision): void {
  if (pending !== claim) return
  setPending(undefined)
  if (decision === "add") {
    if (claim.includeMigrated) setRecoveringMigrated(claim.scope, true)
    moving = claim
    moveCards(claim)
    return
  }
  if (decision === "later") deferred.add(claim.scope)
  else claim.unclaimed.decline()
  // why: deciding later must not stall an already-synced account, so its session still starts.
  claim.onDecided()
  reoffer(claim)
}
