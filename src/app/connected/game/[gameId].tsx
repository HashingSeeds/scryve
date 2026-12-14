import { useCallback, useState } from "react"
import { router, useLocalSearchParams } from "expo-router"

import { useAccountEntry } from "@/features/auth/useAccountEntry"
import { ConnectedGate } from "@/features/connected/ConnectedGate"
import { copyGuestSessionToRematch } from "@/features/connected/guestSession"
import { GameToast } from "@/features/game/GameToast"
import { rulesHref } from "@/features/rules/gameRules"
import { settingsHref } from "@/features/settings/settingsItems"
import { translate } from "@/i18n/translate"
import { ConnectedBoardScreen } from "@/screens/ConnectedBoardScreen"

export default function ConnectedGameRoute() {
  const { gameId, invite, seat, savedGameId } = useLocalSearchParams<{
    gameId: string
    invite?: string
    seat?: string
    savedGameId?: string
  }>()
  const account = useAccountEntry()
  const [dismissedSavedGameId, setDismissedSavedGameId] = useState<string>()
  const dismissSavedToast = useCallback(() => setDismissedSavedGameId(savedGameId), [savedGameId])
  return (
    <ConnectedGate
      allowOfflineBootstrap
      offlineGameId={gameId}
      guestGameId={gameId}
      onBack={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
    >
      <ConnectedBoardScreen
        publicId={gameId}
        initialInviteOpen={invite === "1"}
        initialSeatPanel={seat ? Number(seat) : undefined}
        onGameEnded={(publicId) =>
          router.replace({
            pathname: "/history/[gameId]",
            params: { gameId: publicId, source: "connected" },
          })
        }
        onRematch={(rematchPublicId) => {
          copyGuestSessionToRematch(gameId, rematchPublicId)
          router.replace({
            pathname: "/connected/game/[gameId]",
            params: { gameId: rematchPublicId, savedGameId: gameId },
          })
        }}
        onGameAbandoned={() => router.replace("/game/new?mode=connected")}
        onLeave={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        onBack={() => router.replace("/game/new?mode=connected")}
        onHistory={() => router.push({ pathname: "/history", params: { source: "connected" } })}
        onRules={(system, rule, midGame) =>
          router.push(rulesHref(system, rule, undefined, midGame))
        }
        onDecks={() => router.push("/connected/decks")}
        onSettings={(item) => router.push(settingsHref(item))}
        onSupport={() => router.push("/support")}
        accountEntry={account.accountEntry}
        onAccount={account.onAccount}
      />
      {savedGameId && savedGameId !== dismissedSavedGameId ? (
        <GameToast
          message={translate("board:savedToast.gameSaved")}
          actionTx="board:savedToast.summary"
          testID="game-saved-toast"
          actionTestID="game-saved-summary-button"
          onAction={() =>
            router.push({
              pathname: "/history/[gameId]",
              params: { gameId: savedGameId, source: "connected" },
            })
          }
          onDismiss={dismissSavedToast}
        />
      ) : null}
    </ConnectedGate>
  )
}
