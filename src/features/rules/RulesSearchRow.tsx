import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { View } from "react-native"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { formatPercent } from "@/i18n/format"
import { useAppTheme } from "@/theme/context"
import { textStart } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import {
  chooseRulesSearch,
  hasRulesSearch,
  RULES_SEARCH_MEGABYTES,
  rulesSearchSupported,
  type RulesSearch,
  useRulesSearch,
} from "./rulesSearchDownload"

const ACTIONS = {
  unasked: { tx: "play:rulesSearch.download", wants: true },
  off: { tx: "play:rulesSearch.download", wants: true },
  failed: { tx: "common:retry", wants: true },
  downloading: { tx: "common:cancel", wants: false },
  ready: { tx: "common:remove", wants: false },
} as const satisfies Record<RulesSearch["status"], { tx: string; wants: boolean }>

export function RulesSearchRow({
  dismissable,
  style,
}: {
  dismissable?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const { themed } = useAppTheme()
  const search = useRulesSearch()
  const { tx, wants } = ACTIONS[search.status]
  return (
    <View style={[themed($row), style]} testID="rules-search-row">
      <View style={$copy}>
        <Text tx="play:rulesSearch.title" style={themed($start)} />
        <Text
          tx="play:rulesSearch.helper"
          txOptions={{ megabytes: RULES_SEARCH_MEGABYTES }}
          size="xs"
          tone="dim"
          style={themed($start)}
        />
      </View>
      {search.status === "downloading" ? (
        <Text
          testID="rules-search-progress"
          text={formatPercent(search.share)}
          size="sm"
          tone="dim"
          style={$tabular}
        />
      ) : null}
      {dismissable && search.status !== "downloading" ? (
        <TextAction
          testID="rules-search-dismiss"
          tx="play:rulesSearch.notNow"
          onPress={() => chooseRulesSearch(false)}
        />
      ) : null}
      <TextAction testID="rules-search-action" tx={tx} onPress={() => chooseRulesSearch(wants)} />
    </View>
  )
}

/** why: players who set Scryve up before this existed never saw the question, so Rules asks once and then stays quiet. */
export function RulesSearchOffer({ game, style }: { game: string; style?: StyleProp<ViewStyle> }) {
  const { status } = useRulesSearch()
  if (!rulesSearchSupported || !hasRulesSearch(game) || status === "off" || status === "ready")
    return null
  return <RulesSearchRow dismissable style={style} />
}

const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $copy: ViewStyle = { flex: 1, minWidth: 0 }
const $start: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
