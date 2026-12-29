import { useSyncExternalStore } from "react"
import { AppState } from "react-native"

import type { UnclaimedCards } from "@/storage/localDbTypes"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import { openUnclaimedCards, setRecoveringMigrated } from "./collectionOutbox"
import {
  claimLegacyIntoLocal,
  collectionScopeChanges,
  moveUnclaimedBatch,
  notifyCollection,
} from "./collectionStore"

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
// why: signing out and back in ends a move too, since cards added in between were never offered.
let moving: { claim: CollectionClaim; onDecided: () => void; scopeChanges: number } | undefined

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
  // why: a reoffer replaces the pending claim object, so this clears whatever the scope has pending, or sign-out would leave a stale prompt that can still adopt.
  const withdraw = () => {
    if (pending?.scope === scope) setPending(undefined)
  }
  if (moving?.claim.scope === scope && moving.scopeChanges === collectionScopeChanges()) {
    // why: returning to the app mid-move offers again; the cards still waiting to move are already decided.
    moving.onDecided = onDecided
    return withdraw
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
  return withdraw
}

function reoffer(claim: CollectionClaim): boolean {
  if (deferred.has(claim.scope)) return false
  claimLegacyIntoLocal()
  const unclaimed = openUnclaimedCards(claim.scope, { includeMigrated: claim.includeMigrated })
  // why: cards that arrived or changed after the offer need their own decision, so the prompt opens again for them.
  if (unclaimed.cards === 0) return false
  setPending({ ...claim, cards: unclaimed.cards, unclaimed })
  return true
}

function finishMove({ claim, onDecided }: NonNullable<typeof moving>): void {
  if (claim.includeMigrated) setRecoveringMigrated(claim.scope, false)
  onDecided()
}

function moveCards(move: NonNullable<typeof moving>): void {
  const { claim } = move
  let more = false
  try {
    if (claim.includeMigrated) setRecoveringMigrated(claim.scope, true)
    more = moveUnclaimedBatch(claim.scope, claim.unclaimed, MOVE_BATCH)
  } catch (error) {
    // why: a failed batch rolls its writes back; asking again for what is left lets the player retry instead of losing the decision.
    moving = undefined
    notifyCollection()
    if (!reoffer({ ...claim, onDecided: move.onDecided })) finishMove(move)
    reportCrash(error instanceof Error ? error : new Error(String(error)), ErrorType.HANDLED)
    return
  }
  if (more) {
    setTimeout(() => {
      if (moving !== move) return
      if (move.scopeChanges === collectionScopeChanges()) moveCards(move)
      else moving = undefined
    }, 0)
    return
  }
  moving = undefined
  finishMove(move)
  reoffer({ ...claim, onDecided: move.onDecided })
}

export function decideCollectionClaim(claim: CollectionClaim, decision: ClaimDecision): void {
  if (pending !== claim) return
  setPending(undefined)
  if (decision === "add") {
    moving = { claim, onDecided: claim.onDecided, scopeChanges: collectionScopeChanges() }
    moveCards(moving)
    return
  }
  if (decision === "later") deferred.add(claim.scope)
  else claim.unclaimed.decline()
  // why: deciding later must not stall an already-synced account, so its session still starts.
  claim.onDecided()
  reoffer(claim)
}
