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
import { TabActiveContext } from "./tabActive"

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
  const scanning = scanner !== undefined
  const binderId = view.kind === "place" ? view.binderId : undefined
  // why: a new game remounts the page and drops its open dialog, so an import or a cleared binder keeps the game it opened with.
  const ownGame = useMemo(() => {
    void scanning
    return binderId ? binderGame(binderId) : undefined
  }, [scanning, binderId])
  const game = ownGame ?? chosen
  return (
    <View style={[$fill, { paddingBottom: bottom, backgroundColor: theme.colors.surface }]}>
      <TabActiveContext value={active}>
        <CardsCollection
          game={game}
          view={view}
          startsUnconfirmed={startsUnconfirmed}
          back={{ label: translate("common:appNavigation.myCards"), onPress: leave }}
          scanning={scanning}
          onScan={(place) => setScanner(scanStart(game, place))}
          onGameChange={ownGame ? undefined : setChosen}
        />
      </TabActiveContext>
      {scanner ? (
        <CollectionScanner
          start={scanner}
          onGameChange={(next) => {
            if (chosen !== "all") setChosen(next)
          }}
          onClose={() => setScanner(undefined)}
        />
      ) : null}
    </View>
  )
}

const $fill: ViewStyle = { flex: 1 }
