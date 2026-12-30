import { useMemo } from "react"
import { useLocalSearchParams } from "expo-router"

import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import type { OpenedCards } from "@/features/collection/collectionPlaces"
import { PlaceScreen } from "@/features/collection/PlaceScreen"

export default function PlaceRoute() {
  const { all, binderId, system, unconfirmed } = useLocalSearchParams<{
    all?: string
    binderId?: string
    system?: string
    unconfirmed?: string
  }>()
  const view = useMemo<OpenedCards>(
    () => (all ? { kind: "all" } : { kind: "place", binderId }),
    [all, binderId],
  )
  return (
    <PlaceScreen
      view={view}
      system={COLLECTION_GAMES.find((id) => id === system) ?? "all"}
      startsUnconfirmed={Boolean(unconfirmed)}
    />
  )
}
