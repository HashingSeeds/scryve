import { Redirect, useLocalSearchParams } from "expo-router"

import { DeckSuggestionsScreen } from "@/screens/DeckSuggestionsScreen"
import { goBack } from "@/utils/navigation"

export default function DeckSuggestionsRoute() {
  const { deckId } = useLocalSearchParams<{ deckId?: string }>()
  if (!deckId) return <Redirect href="/connected/decks" />
  return (
    <DeckSuggestionsScreen
      deckId={deckId}
      onBack={() => goBack({ pathname: "/connected/decks/[deckId]", params: { deckId } })}
    />
  )
}
