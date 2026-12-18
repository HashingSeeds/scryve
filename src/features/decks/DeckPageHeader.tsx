import { TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import { formatName, gameName } from "@/features/game/playSystems"
import { joinParts, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import type { DeckCard } from "./deckCards"
import { deckSizeText } from "./deckCopy"

export function DeckPageHeader({
  name,
  game,
  format,
  cards,
  version,
  record,
}: {
  name: string
  game: string
  format: string
  cards: readonly DeckCard[]
  version?: { label: string; onPress?: () => void }
  record?: { text: string; onPress: () => void }
}) {
  const { themed } = useAppTheme()
  const dot = separator("common:separator")
  return (
    <View testID="deck-page-header">
      <View style={themed($title)}>
        <Text testID="deck-name" text={name} preset="heading" size="xl" />
        <View style={themed($metaRow)}>
          <Text size="xs" tone="dim" testID="deck-meta">
            {joinParts([
              gameName(game),
              formatName(game, format),
              deckSizeText(game, format, cards),
            ])}
          </Text>
          {version ? (
            <>
              <Text size="xs" tone="dim">
                {dot}
              </Text>
              {version.onPress ? (
                <TouchableOpacity
                  testID="deck-version-button"
                  accessible
                  accessibilityRole="button"
                  hitSlop={8}
                  style={themed($metaControl)}
                  onPress={version.onPress}
                >
                  <Text size="xs" weight="medium" style={themed($link)} text={version.label} />
                </TouchableOpacity>
              ) : (
                <Text testID="deck-version-button" size="xs" weight="medium" text={version.label} />
              )}
            </>
          ) : null}
          {record ? (
            <>
              <Text size="xs" tone="dim">
                {dot}
              </Text>
              <TouchableOpacity
                testID="deck-record"
                accessible
                accessibilityRole="button"
                accessibilityLabel={translate("decks:deckView.openStats", { record: record.text })}
                hitSlop={8}
                style={themed($metaControl)}
                onPress={record.onPress}
              >
                <Text size="xs" weight="medium" style={themed($link)} text={record.text} />
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </View>
    </View>
  )
}

const $title: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.sm,
})
const $metaRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  flexWrap: "wrap",
  gap: spacing.xxs,
})
const $metaControl: ViewStyle = { justifyContent: "center" }
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
