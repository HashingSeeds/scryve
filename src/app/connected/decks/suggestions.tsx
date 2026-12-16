import { Redirect, useLocalSearchParams } from "expo-router"

import { CloudScreen } from "@/features/auth/CloudScreen"
import { DeckSuggestionsScreen } from "@/screens/DeckSuggestionsScreen"
import { goBack } from "@/utils/navigation"

export default function DeckSuggestionsRoute() {
  const { deckId } = useLocalSearchParams<{ deckId?: string }>()
  if (!deckId) return <Redirect href="/connected/decks" />
  const back = () => goBack({ pathname: "/connected/decks/[deckId]", params: { deckId } })
  return (
    <CloudScreen onBack={back}>
      {(access) => <DeckSuggestionsScreen deckId={deckId} ready={access.ready} onBack={back} />}
    </CloudScreen>
  )
}
