import { useSyncExternalStore } from "react"
import { router, useLocalSearchParams } from "expo-router"

import { CardSearch } from "@/features/decks/CardSearchScreen"
import { cardSection, printingKey } from "@/features/decks/deckCards"
import { useDeckSearchHost, type DeckSearchHost } from "@/features/decks/deckSearchHost"
import { useBackToBoard } from "@/features/game/useBackToBoard"
import { LibraryTabs } from "@/features/library/LibraryTabs"
import { translate } from "@/i18n/translate"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

export default function CardsRoute() {
  const { game, deckId, scan, focus, replace, query, tab } = useLocalSearchParams<{
    game?: string
    deckId?: string
    scan?: "scan"
    focus?: string
    replace?: string
    query?: string
    tab?: "cards" | "search"
  }>()
  const host = useDeckSearchHost(deckId)
  const back = useBackToBoard()
  if (host) return <DeckCardsRoute key={host.game} host={host} replace={replace} query={query} />
  const initial = tab === "cards" || scan === "scan" ? "cards" : "search"
  return (
    <LibraryTabs
      initial={initial}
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
  replace?: string
  query?: string
}) {
  const cards = useSyncExternalStore(host.subscribe, host.cards, host.cards)
  const onReplace = host.onReplace
  const onReplaceCompleted = host.onReplaceCompleted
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
      deckVersionKey={host.deckVersionKey}
      initialQuery={query}
      initialSection={replacing ? cardSection(replacing) : undefined}
      onAdd={
        replace
          ? (next) => {
              const previous = host.cards().find((card) => printingKey(card) === replace)
              if (!previous || !onReplace)
                return translate("decks:importBuild.useFailed", { card: next.name })
              const error = onReplace(previous, next)
              if (!error) {
                onReplaceCompleted?.()
                leave()
              }
              return error
            }
          : host.onAdd
      }
      onRecoverCard={host.onAdd}
      onRemove={host.onRemove}
      onReplace={onReplace}
      onClose={leave}
    />
  )
}
