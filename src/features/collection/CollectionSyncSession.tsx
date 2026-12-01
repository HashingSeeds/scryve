import { useEffect } from "react"
import { useConvex } from "convex/react"

import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { scopedOwnerId } from "@/features/decks/decksSync"

import { startCollectionSync } from "./collectionSync"

function ActiveCollectionSync({ ownerId }: { ownerId: string }) {
  const client = useConvex()
  const profile = useConnectedProfile()
  const ready = profile.status === "ready" && profile.profile.userId === ownerId
  useEffect(
    () =>
      ready ? startCollectionSync(client, ownerId, scopedOwnerId(ownerId, client.url)) : undefined,
    [client, ownerId, ready],
  )
  return null
}

export function CollectionSyncSession({ ownerId }: { ownerId?: string }) {
  const { isCountPro } = useRevenueCat()
  return ownerId && isCountPro ? (
    <ConnectedProfileProvider>
      <ActiveCollectionSync ownerId={ownerId} />
    </ConnectedProfileProvider>
  ) : null
}
