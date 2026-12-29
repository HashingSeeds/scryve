import { useMemo, useState } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { useIsFocused } from "expo-router/react-navigation"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { goBack } from "@/utils/navigation"

import { CardsCollection } from "./CardsCollection"
import type { CollectionSystem } from "./collectionGames"
import { binderGame, type OpenedCards } from "./collectionPlaces"
import { CollectionScanner, scanStart } from "./CollectionScanner"
import { useCollectionRevision } from "./collectionStore"

const leave = () => goBack("/connected/decks")

export function PlaceScreen({
  view,
  system,
  startsUnconfirmed,
}: {
  view: OpenedCards
  system: CollectionSystem
  startsUnconfirmed: boolean
}) {
  const active = useIsFocused()
  const { theme } = useAppTheme()
  const { bottom } = useSafeAreaInsets()
  const [chosen, setChosen] = useState(system)
  const [scanner, setScanner] = useState<ReturnType<typeof scanStart>>()
  const revision = useCollectionRevision(!scanner)
  const binderId = view.kind === "place" ? view.binderId : undefined
  const ownGame = useMemo(() => {
    void revision
    return binderId ? binderGame(binderId) : undefined
  }, [revision, binderId])
  const game = ownGame ?? chosen
  return (
    <View style={[$fill, { paddingBottom: bottom, backgroundColor: theme.colors.surface }]}>
      <CardsCollection
        active={active}
        game={game}
        view={view}
        startsUnconfirmed={startsUnconfirmed}
        back={{ label: translate("common:appNavigation.myCards"), onPress: leave }}
        scanning={Boolean(scanner)}
        onScan={(place) => setScanner(scanStart(game, place))}
        onGameChange={ownGame ? undefined : setChosen}
      />
      {scanner ? <CollectionScanner start={scanner} onClose={() => setScanner(undefined)} /> : null}
    </View>
  )
}

const $fill: ViewStyle = { flex: 1 }
