import { useSyncExternalStore } from "react"
import { router, useLocalSearchParams } from "expo-router"

import { CardSearch } from "@/features/decks/CardSearchScreen"
import { cardSection, printingKey } from "@/features/decks/deckCards"
import { useDeckSearchHost, type DeckSearchHost } from "@/features/decks/deckSearchHost"
import { useBackToBoard } from "@/features/game/useBackToBoard"
import { LibraryTabs } from "@/features/library/LibraryTabs"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

export default function CardsRoute() {
  const { game, deckId, scan, focus, replace, query } = useLocalSearchParams<{
    game?: string
    deckId?: string
    scan?: "scan"
    focus?: string
    replace?: string
    query?: string
  }>()
  const host = useDeckSearchHost(deckId)
  const back = useBackToBoard()
  if (host) return <DeckCardsRoute key={host.game} host={host} replace={replace} query={query} />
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

function DeckCardsRoute({
  host,
  replace,
  query,
}: {
  host: DeckSearchHost
  /** why: Buy's Change card names the deck card the first pick swaps one copy of, then search closes. */
  replace?: string
  query?: string
}) {
  const cards = useSyncExternalStore(host.subscribe, host.cards, host.cards)
  const onReplace = host.onReplace
  const replacing = replace ? cards.find((card) => printingKey(card) === replace) : undefined
  return (
    <CardSearch
      game={host.game}
      format={host.format}
      presentation="screen"
      offlineCandidates={host.offlineCandidates}
      commanderCards={cards}
      deckCards={cards}
      deckKey={host.deckKey}
      initialQuery={query}
      initialSection={replacing ? cardSection(replacing) : undefined}
      onAdd={
        replace && onReplace
          ? (next) => {
              const previous = host.cards().find((card) => printingKey(card) === replace)
              if (!previous) return host.onAdd(next)
              const error = onReplace(previous, next)
              if (!error) leave()
              return error
            }
          : host.onAdd
      }
      onRemove={host.onRemove}
      onReplace={onReplace}
      onClose={leave}
    />
  )
}
