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
  // why: the board rereads its attached deck on each return, since a deck edited meanwhile saves without telling it.
  const [boardReturns, setBoardReturns] = useState(0)
  useFocusEffect(
    useCallback(() => {
      setGame(localGameRepository.loadActiveGame())
      setBoardReturns((count) => count + 1)
    }, []),
  )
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
        onRules={(system, rule, midGame) =>
          router.push(rulesHref(system, rule, undefined, midGame))
        }
        onSetup={() => router.push("/game/new")}
        onAddDeck={() => router.push("/connected/decks/add")}
        onDeckDetails={(gameId) =>
          router.push({ pathname: "/connected/decks/add", params: { gameId } })
        }
        onOpenDeck={(deckId) =>
          router.push({ pathname: "/connected/decks/[deckId]", params: { deckId } })
        }
        onSettings={(item) => router.push(settingsHref(item))}
        onSupport={() => router.push("/support")}
        onAccount={account.onAccount}
        accountEntry={account.accountEntry}
        onGameDiscarded={() => router.dismissTo({ pathname: "/", params: { destination: "play" } })}
        ownerId={auth.isSignedIn ? auth.userId : undefined}
        onPhoneSeat={onPhoneSeat}
        boardReturns={boardReturns}
      />
      {phoneSeatDialog}
    </>
  )
}
