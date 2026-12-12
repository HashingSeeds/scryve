import { useMemo } from "react"
import { ActivityIndicator } from "react-native"
import { Redirect, router, Stack, useLocalSearchParams } from "expo-router"

import { CloudScreen, type CloudAccess } from "@/features/auth/CloudScreen"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useDeckSync } from "@/features/decks/decksSync"
import { guestDeckRouteId, loadGuestDecks } from "@/features/decks/guestDeck"
import { localGameVisibleTo } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"
import { namedDeck } from "@/features/stats/deckChoices"
import { AddDeckProvider } from "@/screens/AddDeckScreen"
import { captureAnalytics } from "@/utils/analytics"
import { goBack } from "@/utils/navigation"

const leaveAdd = () => goBack("/connected/decks")

export default function AddDeckLayout() {
  return <CloudScreen onBack={leaveAdd}>{(access) => <AddDeckStack access={access} />}</CloudScreen>
}

function AddDeckStack({ access }: { access: CloudAccess }) {
  const { gameId } = useLocalSearchParams<{ gameId?: string }>()
  const { ownerId } = access
  const online = useConvexOnline()
  const fromGame = useMemo(() => {
    if (!gameId) return
    const game = localGameRepository.loadHistory().find((entry) => entry.id === gameId)
    if (!game || !localGameVisibleTo(game, ownerId)) return
    const deck = namedDeck(game.account)
    if (!deck) return
    const local = loadGuestDecks().find((entry) => entry.deckKey === deck.deckKey)
    if (local) return { deckId: guestDeckRouteId(local.localId) }
    return { initial: { ...deck, game: game.system, format: game.format } }
  }, [gameId, ownerId])
  const initial = fromGame?.initial
  const checkAccount = Boolean(initial && ownerId)
  const sync = useDeckSync(checkAccount, ownerId, access.ready)
  const deckId =
    fromGame?.deckId ??
    (initial &&
      sync.metadata.find((entry) => !entry.deleted && entry.deckKey === initial.deckKey)?.deckId)
  if (deckId)
    return (
      <Redirect
        href={{
          pathname: "/connected/decks/[deckId]",
          params: { deckId, mode: "build" },
        }}
      />
    )
  if (checkAccount && online && (access.loading || (access.ready && sync.loading)))
    return <ActivityIndicator />
  return (
    <AddDeckProvider
      key={initial?.deckKey}
      access={access}
      initial={initial}
      onBack={leaveAdd}
      onCreated={(deckId) => {
        captureAnalytics("deck_used", { feature: "saved" })
        router.replace({
          pathname: "/connected/decks/[deckId]",
          params: { deckId, mode: "build" },
        })
      }}
      onPreview={() => router.push("/connected/decks/add/preview")}
      onClosePreview={() => router.back()}
    >
      <Stack screenOptions={{ headerShown: false }} />
    </AddDeckProvider>
  )
}
