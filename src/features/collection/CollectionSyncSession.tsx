import { useEffect } from "react"
import { Platform } from "react-native"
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
  // why: web keeps the collection in localStorage, which tabs share without transactions, so two tabs could interleave a claim or a write and send one account's cards to another.
  const syncs = Platform.OS !== "web"
  return ownerId && isCountPro && syncs ? (
    <ConnectedProfileProvider>
      <ActiveCollectionSync ownerId={ownerId} />
    </ConnectedProfileProvider>
  ) : null
}
