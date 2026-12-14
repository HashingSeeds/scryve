import { useSyncExternalStore } from "react"
import { router, useLocalSearchParams } from "expo-router"

import { CardSearch } from "@/features/decks/CardSearchScreen"
import { useDeckSearchHost, type DeckSearchHost } from "@/features/decks/deckSearchHost"
import { useBackToBoard } from "@/features/game/useBackToBoard"
import { LibraryTabs } from "@/features/library/LibraryTabs"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

export default function CardsRoute() {
  const { game, deckId, scan, focus } = useLocalSearchParams<{
    game?: string
    deckId?: string
    scan?: "scan"
    focus?: string
  }>()
  const host = useDeckSearchHost(deckId)
  const back = useBackToBoard()
  if (host) return <DeckCardsRoute key={host.game} host={host} />
  return (
    <LibraryTabs
      initial="cards"
      focus={focus}
      back={back}
      cardsGame={game}
      scan={scan === "scan"}
    />
  )
}

function DeckCardsRoute({ host }: { host: DeckSearchHost }) {
  const cards = useSyncExternalStore(host.subscribe, host.cards, host.cards)
  return (
    <CardSearch
      game={host.game}
      format={host.format}
      presentation="screen"
      offlineCandidates={host.offlineCandidates}
      commanderCards={cards}
      deckCards={cards}
      deckKey={host.deckKey}
      onAdd={host.onAdd}
      onRemove={host.onRemove}
      onReplace={host.onReplace}
      onClose={leave}
    />
  )
}
