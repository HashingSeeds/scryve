import { Redirect, router, useLocalSearchParams } from "expo-router"

import { CloudScreen } from "@/features/auth/CloudScreen"
import { isShareToken } from "@/features/decks/shareLinks"
import { openSetupWithDeck } from "@/features/game/gameSetup"
import { SharedDeckScreen } from "@/screens/SharedDeckScreen"
import { goBack } from "@/utils/navigation"

const leaveSharedDeck = () => goBack("/connected/decks")

const openDeck = (deckId: string) =>
  router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })

export default function SharedDeckRoute() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  if (!token || !isShareToken(token)) return <Redirect href="/" />
  return (
    <CloudScreen onBack={leaveSharedDeck}>
      {(access) => (
        <SharedDeckScreen
          token={token}
          access={access}
          onBack={leaveSharedDeck}
          onPlay={openSetupWithDeck}
          onSaved={(deckId) =>
            router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })
          }
          onOwned={openDeck}
        />
      )}
    </CloudScreen>
  )
}
