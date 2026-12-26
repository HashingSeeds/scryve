import { useEffect, useState } from "react"
import { AppState, Platform } from "react-native"
import { useConvex } from "convex/react"

import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import { scopedOwnerId } from "@/features/decks/decksSync"
import { localCardDb } from "@/storage/localDb"

import { offerCollectionClaim } from "./collectionClaim"
import {
  clearLeakedSyncOutbox,
  isRecoveringMigrated,
  readSyncState,
  releaseSyncScope,
} from "./collectionOutbox"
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
  confirmedFree,
}: {
  ownerId: string
  scope: string
  isCountPro: boolean
  confirmedFree: boolean
}) {
  const [decided, setDecided] = useState<string>()
  useEffect(() => {
    const syncState = readSyncState(scope)
    // why: a lapsed-Pro account on an upgraded database cannot pull from Convex, so offer migrated rows explicitly while its own scope is empty.
    const includeMigrated =
      Platform.OS !== "web" &&
      confirmedFree &&
      Boolean(syncState && (syncState.uploaded || syncState.cursor > 0)) &&
      (isRecoveringMigrated(scope) ||
        (localCardDb.listBinders(undefined, scope).length === 0 &&
          localCardDb.listStoredEntriesById(scope, "", 1).length === 0))
    let stopOffer = offerCollectionClaim(scope, () => setDecided(scope), { includeMigrated })
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        stopOffer()
        stopOffer = offerCollectionClaim(scope, () => setDecided(scope), { includeMigrated })
      }
    })
    return () => {
      subscription?.remove()
      stopOffer()
    }
  }, [scope, confirmedFree])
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
  const { isCountPro, configured, isLoading, customerInfo } = useRevenueCat()
  const scope = ownerId ? scopedOwnerId(ownerId, client.url) : undefined
  const confirmedFree =
    Platform.OS === "web" ||
    (!isCountPro && !isLoading && (configured === false || Boolean(customerInfo)))
  useEffect(() => {
    if (scope) releaseSyncScope(scope)
  }, [scope])
  useEffect(() => {
    if (scope && confirmedFree) {
      clearLeakedSyncOutbox(scope, { force: Platform.OS === "web" })
    }
  }, [scope, confirmedFree])
  if (!ownerId || !scope) return null
  return (
    <ClaimThenSync
      ownerId={ownerId}
      scope={scope}
      isCountPro={isCountPro}
      confirmedFree={confirmedFree}
    />
  )
}
