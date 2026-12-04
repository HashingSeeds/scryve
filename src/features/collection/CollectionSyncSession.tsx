import { useEffect, useState } from "react"
import { AppState, Platform } from "react-native"
import { useConvex } from "convex/react"

import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { scopedOwnerId } from "@/features/decks/decksSync"

import { offerCollectionClaim } from "./collectionClaim"
import { releaseSyncScope } from "./collectionOutbox"
import { claimLegacyIntoLocal } from "./collectionStore"
import { startCollectionSync } from "./collectionSync"

function ProCollectionSync({ ownerId, scope }: { ownerId: string; scope: string }) {
  const client = useConvex()
  const profile = useConnectedProfile()
  const ready = profile.status === "ready" && profile.profile.userId === ownerId
  useEffect(
    () => (ready ? startCollectionSync(client, ownerId, scope) : undefined),
    [client, ownerId, scope, ready],
  )
  return null
}

function ClaimThenSync({
  ownerId,
  scope,
  isCountPro,
}: {
  ownerId: string
  scope: string
  isCountPro: boolean
}) {
  const [decided, setDecided] = useState<string>()
  // why: the claim is a local move, so it runs from the confirmed account without the profile bootstrap a Pro sync needs.
  useEffect(() => offerCollectionClaim(scope, () => setDecided(scope)), [scope])
  // why: a foreground resume is a retry for legacy rows whose earlier move could not fit, without needing a pending claim.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") claimLegacyIntoLocal()
    })
    return () => subscription?.remove()
  }, [])
  // why: web tabs share localStorage without transactions, so pushes could interleave across tabs; collection sync stays native-only.
  if (Platform.OS === "web" || !isCountPro || decided !== scope) return null
  return (
    <ConnectedProfileProvider>
      <ProCollectionSync ownerId={ownerId} scope={scope} />
    </ConnectedProfileProvider>
  )
}

export function CollectionSyncSession({ ownerId }: { ownerId?: string }) {
  const client = useConvex()
  const { isCountPro } = useRevenueCat()
  const scope = ownerId ? scopedOwnerId(ownerId, client.url) : undefined
  useEffect(() => {
    if (scope) releaseSyncScope(scope)
  }, [scope])
  if (!ownerId || !scope) return null
  return <ClaimThenSync ownerId={ownerId} scope={scope} isCountPro={isCountPro} />
}
