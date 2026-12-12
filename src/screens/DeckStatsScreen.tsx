import type { ViewStyle } from "react-native"

import { Header, HeaderBack } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { formatName, gameName } from "@/features/game/playSystems"
import { DeckStats } from "@/features/stats/DeckStats"
import type { DeckStatsParams } from "@/features/stats/DeckStatsParts"
import { joinParts } from "@/i18n/format"

type Props = DeckStatsParams & { access: CloudAccess; onBack: () => void }

export function DeckStatsScreen({ onBack, ...params }: Props) {
  return (
    <Screen preset="fixed" safeAreaEdges={["top", "bottom"]} contentContainerStyle={$screen}>
      <Header
        title={params.deckName}
        LeftActionComponent={
          <HeaderBack testID="header-back" fallback="connected/decks/index" onPress={onBack} />
        }
      />
      <DeckStats
        {...params}
        header={
          <Text
            size="xs"
            tone="dim"
            text={joinParts([gameName(params.game), formatName(params.game, params.format)])}
          />
        }
      />
    </Screen>
  )
}

const $screen: ViewStyle = { flex: 1, justifyContent: "flex-start" }
