import { useEffect } from "react"
import { Redirect, router } from "expo-router"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { EventScreen } from "@/features/events/EventScreen"
import { nearbyEventClient, useNearbyEventClient } from "@/features/events/nearby/nearbyEventClient"
import { useClientEventSource } from "@/features/events/nearby/useNearbyEventSource"
import { startEventMatch } from "@/features/events/startEventMatch"
import { translate } from "@/i18n/translate"

const leave = () => {
  nearbyEventClient.leave()
  if (router.canGoBack()) router.back()
  else router.replace("/events/nearby")
}

export default function NearbyEventRoute() {
  const auth = useAuthAccess()
  const source = useClientEventSource()
  const { status } = useNearbyEventClient()
  // why: swipe and hardware back skip the header's leave, which left the client reconnecting forever.
  useEffect(() => () => nearbyEventClient.leave(), [])
  // why: the connection lives in memory, so after a restart the player picks the event again.
  if (status === "idle") return <Redirect href="/events/nearby" />
  return (
    <EventScreen
      ownerId={auth.configured && auth.isSignedIn ? auth.userId : undefined}
      source={source}
      onBack={leave}
      onRemoved={leave}
      onStartMatch={(view, table, previous) => startEventMatch(view, table, undefined, previous)}
      showStoreScreen={false}
      notice={status === "lost" ? translate("events:nearby.reconnecting") : undefined}
    />
  )
}
