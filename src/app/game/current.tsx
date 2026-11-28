import { useCallback, useState } from "react"
import { router, useFocusEffect } from "expo-router"

import { EmptyState } from "@/components/EmptyState"
import { Screen } from "@/components/Screen"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { LocalPhoneSeatDialog } from "@/features/connected/LocalPhoneSeatDialog"
import { hasLocalGameStarted } from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import type { LocalGame, PlayerId } from "@/features/game/types"
import { rulesHref } from "@/features/rules/gameRules"
import { CurrentGameScreen } from "@/screens/CurrentGameScreen"

export default function CurrentLocalGameRoute() {
  const auth = useAuthAccess()
  const [game, setGame] = useState(() => localGameRepository.loadActiveGame())
  const [phone, setPhone] = useState<{ game: LocalGame; playerId: PlayerId }>()
  useFocusEffect(useCallback(() => setGame(localGameRepository.loadActiveGame()), []))
  if (!game) {
    return (
      <Screen preset="auto" safeAreaEdges={["top", "bottom"]} contentInset="standard">
        <EmptyState
          headingTx="play:currentGame.emptyHeading"
          contentTx="play:currentGame.emptyContent"
          buttonTx="play:currentGame.openPlay"
          buttonOnPress={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        />
      </Screen>
    )
  }
  return (
    <>
      <CurrentGameScreen
        initialGame={game}
        fresh={!hasLocalGameStarted(game)}
        onDecks={() => router.push("/connected/decks")}
        onHistory={() => router.push("/history")}
        onRules={(system, rule) => router.push(rulesHref(system, rule))}
        onSetup={() => router.push("/game/new")}
        onConnect={() => router.push("/game/new?mode=connected")}
        onSettings={() => router.push("/settings")}
        onSupport={() => router.push("/support")}
        onAccount={() => router.push("/account")}
        onViewSummary={(gameId) =>
          router.push({ pathname: "/history/[gameId]", params: { gameId } })
        }
        onGameAbandoned={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        ownerId={auth.isSignedIn ? auth.userId : undefined}
        onPhoneSeat={
          auth.configured
            ? (playerId) => {
                // why: the board saves every change, so the stored game is the one on screen.
                const current = localGameRepository.loadActiveGame()
                if (current) setPhone({ game: current, playerId })
              }
            : undefined
        }
      />
      {phone ? (
        <LocalPhoneSeatDialog
          game={phone.game}
          phonePlayerId={phone.playerId}
          onClose={() => setPhone(undefined)}
          onPublished={({ publicId }, seat) => {
            localGameRepository.clearActiveGame()
            router.replace({
              pathname: "/connected/game/[gameId]",
              params: { gameId: publicId, seat: String(seat) },
            })
          }}
        />
      ) : null}
    </>
  )
}
