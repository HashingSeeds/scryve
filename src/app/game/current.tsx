import { useCallback, useState } from "react"
import { router, useFocusEffect } from "expo-router"

import { EmptyState } from "@/components/EmptyState"
import { Screen } from "@/components/Screen"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { useAccountEntry } from "@/features/auth/useAccountEntry"
import { useLocalPhoneSeat } from "@/features/connected/LocalPhoneSeatDialog"
import { localGameRepository } from "@/features/game/localPersistence"
import { localGamePhase } from "@/features/game/localSession"
import { rulesHref } from "@/features/rules/gameRules"
import { settingsHref } from "@/features/settings/settingsItems"
import { CurrentGameScreen } from "@/screens/CurrentGameScreen"

export default function CurrentLocalGameRoute() {
  const auth = useAuthAccess()
  const account = useAccountEntry()
  const { onPhoneSeat, phoneSeatDialog } = useLocalPhoneSeat()
  const [game, setGame] = useState(() => localGameRepository.loadActiveGame())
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
        fresh={localGamePhase(game) !== "playing"}
        onDecks={() => router.push("/connected/decks")}
        onHistory={() => router.push("/history")}
        onRules={(system, rule) => router.push(rulesHref(system, rule))}
        onSetup={() => router.push("/game/new")}
        onAddDeck={() => router.push("/connected/decks/add")}
        onDeckDetails={(deck) =>
          router.push({
            pathname: "/connected/decks/add",
            params: {
              placeholderName: deck.name,
              placeholderGame: deck.system ?? "",
              placeholderFormat: deck.format ?? "",
            },
          })
        }
        onSettings={(item) => router.push(settingsHref(item))}
        onSupport={() => router.push("/support")}
        onAccount={account.onAccount}
        accountEntry={account.accountEntry}
        onGameDiscarded={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        ownerId={auth.isSignedIn ? auth.userId : undefined}
        onPhoneSeat={onPhoneSeat}
      />
      {phoneSeatDialog}
    </>
  )
}
