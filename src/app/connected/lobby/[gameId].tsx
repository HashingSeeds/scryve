import { router, useLocalSearchParams } from "expo-router"

import { ConnectedGate } from "@/features/connected/ConnectedGate"
import { ConnectedLobbyScreen } from "@/screens/ConnectedLobbyScreen"

export default function LobbyRoute() {
  const params = useLocalSearchParams<{ gameId: string }>()
  return (
    <ConnectedGate
      guestGameId={params.gameId}
      onBack={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
    >
      <ConnectedLobbyScreen
        publicId={params.gameId}
        onBack={() => router.replace("/game/new?mode=connected")}
        onLeft={() => router.replace("/game/new?mode=connected")}
        onManageDecks={(system) =>
          router.push({
            pathname: "/connected/decks",
            params: { lobbyId: params.gameId, system },
          })
        }
        onAddDeck={() => router.push("/connected/decks/add")}
        onStarted={() =>
          router.replace({
            pathname: "/connected/game/[gameId]",
            params: { gameId: params.gameId },
          })
        }
      />
    </ConnectedGate>
  )
}
