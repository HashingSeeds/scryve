import { useEffect } from "react"
import { router } from "expo-router"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { EventScreen } from "@/features/events/EventScreen"
import { nearbyEventHost, useNearbyEventHost } from "@/features/events/nearby/nearbyEventHost"
import { useHostEventSource } from "@/features/events/nearby/useNearbyEventSource"
import { useNearbyImport } from "@/features/events/nearby/useNearbyImport"
import { startEventMatch } from "@/features/events/startEventMatch"

const RETRY_MS = 3_000

const leave = () => (router.canGoBack() ? router.back() : router.replace("/events/nearby"))

export default function NearbyHostRoute() {
  const auth = useAuthAccess()
  const source = useHostEventSource()
  const { status } = useNearbyEventHost()
  useNearbyImport()
  // why: the server ends with the app, and the network can drop it, so this screen keeps the event published.
  useEffect(() => {
    if (status !== "idle" && status !== "error") return
    const timer = setTimeout(() => void nearbyEventHost.start(), status === "error" ? RETRY_MS : 0)
    return () => clearTimeout(timer)
  }, [status])
  return (
    <EventScreen
      ownerId={auth.configured && auth.isSignedIn ? auth.userId : undefined}
      source={source}
      onBack={leave}
      onRemoved={() => router.replace("/events/nearby")}
      onStartMatch={(view, table, previous) => startEventMatch(view, table, undefined, previous)}
      nearby
      showStoreScreen={false}
    />
  )
}
