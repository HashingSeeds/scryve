import { useEffect, useState } from "react"
import { Platform } from "react-native"
import { useConvex } from "convex/react"

import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { scopedOwnerId } from "@/features/decks/decksSync"

import { offerCollectionClaim } from "./collectionClaim"
import { releaseSyncScope } from "./collectionOutbox"
import { startCollectionSync } from "./collectionSync"

function ActiveCollectionSync({
  ownerId,
  scope,
  isCountPro,
}: {
  ownerId: string
  scope: string
  isCountPro: boolean
}) {
  const client = useConvex()
  const profile = useConnectedProfile()
  const ready = profile.status === "ready" && profile.profile.userId === ownerId
  const [decided, setDecided] = useState<string>()
  useEffect(
    () => (ready ? offerCollectionClaim(scope, () => setDecided(scope)) : undefined),
    [ready, scope],
  )
  useEffect(
    () =>
      decided === scope && isCountPro ? startCollectionSync(client, ownerId, scope) : undefined,
    [client, ownerId, scope, decided, isCountPro],
  )
  return null
}

export function CollectionSyncSession({ ownerId }: { ownerId?: string }) {
  const client = useConvex()
  const { isCountPro } = useRevenueCat()
  const scope = ownerId ? scopedOwnerId(ownerId, client.url) : undefined
  useEffect(() => {
    if (scope) releaseSyncScope(scope)
  }, [scope])
  // why: web keeps the collection in localStorage, which tabs share without transactions, so two tabs could interleave a claim or a write and send one account's cards to another.
  const syncs = Platform.OS !== "web"
  return ownerId && scope && syncs ? (
    <ConnectedProfileProvider>
      <ActiveCollectionSync ownerId={ownerId} scope={scope} isCountPro={isCountPro} />
    </ConnectedProfileProvider>
  ) : null
}
