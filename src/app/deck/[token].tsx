import { Redirect, router, useLocalSearchParams } from "expo-router"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { CloudScreen } from "@/features/auth/CloudScreen"
import { isShareToken } from "@/features/decks/shareLinks"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { openSetupWithDeck } from "@/features/game/gameSetup"
import { SharedDeckScreen } from "@/screens/SharedDeckScreen"
import { goBack } from "@/utils/navigation"

const leaveSharedDeck = () => goBack("/connected/decks")

export default function SharedDeckRoute() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  const auth = useAuthAccess()
  const { finishCurrentThen, sheet } = useFinishCurrentGame({
    ownerId: auth.configured && auth.isSignedIn ? auth.userId : undefined,
  })
  if (!token || !isShareToken(token)) return <Redirect href="/" />
  return (
    <CloudScreen onBack={leaveSharedDeck}>
      {(access) => (
        <>
          <SharedDeckScreen
            token={token}
            access={access}
            onBack={leaveSharedDeck}
            onPlay={(deckKey) =>
              finishCurrentThen((previous) => openSetupWithDeck(deckKey, previous))
            }
            onSaved={(deckId) =>
              router.replace({ pathname: "/connected/decks/[deckId]", params: { deckId } })
            }
          />
          {sheet}
        </>
      )}
    </CloudScreen>
  )
}
