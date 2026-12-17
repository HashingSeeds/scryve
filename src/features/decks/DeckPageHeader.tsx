import { View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { Image } from "expo-image"
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg"

import { Text } from "@/components/Text"
import { formatName, gameName } from "@/features/game/playSystems"
import { joinParts, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import type { DeckCard } from "./deckCards"
import { deckSizeText } from "./deckCopy"
import { deckCoverFromCards } from "./DeckCoverThumb"

const BANNER_HEIGHT = 132
// why: a whole card has its name across the top, so the banner looks lower, at the art.
const WHOLE_CARD_ART = { top: "30%" } as const

/** why: Scryfall serves the art alone at the same path, which crops far better than a whole card. */
function bannerSource(source: string | undefined) {
  return source?.replace(/^(https:\/\/cards\.scryfall\.io\/)(small|normal|large)\//, "$1art_crop/")
}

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
  const { themed, theme } = useAppTheme()
  const cover = deckCoverFromCards(game, format, cards)?.source
  const art = bannerSource(cover)
  const dot = separator("common:separator")
  return (
    <View testID="deck-page-header">
      {art ? (
        <View style={themed($banner)} accessible={false}>
          <Image
            source={art}
            contentFit="cover"
            contentPosition={art === cover ? WHOLE_CARD_ART : "top"}
            style={$bannerImage}
          />
          <Svg
            width="100%"
            height="100%"
            style={$bannerFade}
            {...decorativeSvgProps({ accessibilityElementsHidden: true })}
          >
            <Defs>
              <LinearGradient id="deck-banner-fade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0.3" stopColor={theme.colors.surface} stopOpacity={0} />
                <Stop offset="1" stopColor={theme.colors.surface} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#deck-banner-fade)" />
          </Svg>
        </View>
      ) : null}
      <View style={[themed($title), art ? themed($titleOverArt) : undefined]}>
        <Text testID="deck-name" text={name} preset="heading" size="xl" />
        <Text size="xs" tone="dim" testID="deck-meta">
          {joinParts([gameName(game), formatName(game, format), deckSizeText(game, format, cards)])}
          {version ? dot : null}
          {version ? (
            <Text
              testID="deck-version-button"
              size="xs"
              weight="medium"
              accessibilityRole="button"
              style={version.onPress ? themed($link) : undefined}
              text={version.label}
              onPress={version.onPress}
            />
          ) : null}
          {record ? dot : null}
          {record ? (
            <Text
              testID="deck-record"
              size="xs"
              weight="medium"
              accessibilityRole="button"
              accessibilityLabel={translate("decks:deckView.openStats", { record: record.text })}
              style={themed($link)}
              text={record.text}
              onPress={record.onPress}
            />
          ) : null}
        </Text>
      </View>
    </View>
  )
}

const $bannerImage = { width: "100%", height: "100%" } as const
const $bannerFade: ViewStyle = { position: "absolute", top: 0, left: 0 }
const $banner: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  height: BANNER_HEIGHT,
  marginLeft: -spacing.md,
  marginRight: -spacing.md,
})
const $title: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.sm,
})
const $titleOverArt: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  marginTop: -spacing.xl,
  paddingTop: 0,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
