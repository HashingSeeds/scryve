import { View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import type { CardPrice } from "@/features/collection/cardPricing"
import { cardPriceText } from "@/features/collection/MissingPrice"
import { useOtherStores } from "@/features/collection/otherStores"
import { formatList, formatRatio } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

const BADGE_MAX_FONT_SCALE = 1.5
export const CARD_META_STRIP_HEIGHT = 22

function cardMetaDisplay({
  price,
  owned,
  needed,
}: {
  price?: CardPrice
  owned?: number
  needed?: number
}) {
  const priceText = price && cardPriceText(price)
  const hasOwned = owned !== undefined && owned > 0
  const partial = hasOwned && needed !== undefined && needed > 0 && owned < needed
  const ownedLabel = !hasOwned
    ? undefined
    : partial
      ? translate("decks:collection.ownedPartial", { ratio: formatRatio(owned, needed) })
      : needed !== undefined && needed > 0
        ? translate("decks:collection.ownedBadge")
        : owned > 1
          ? translate("decks:collection.ownedCount", { count: owned })
          : translate("decks:collection.ownedBadge")
  const missing = owned === 0 && needed !== undefined && needed > 0
  return { priceText, ownedLabel, partial, missing }
}

export function withCardMetaLabel(
  baseLabel: string,
  meta: { price?: CardPrice; owned?: number; needed?: number },
) {
  const { priceText, ownedLabel, missing } = cardMetaDisplay(meta)
  const missingLabel = missing ? translate("decks:collection.missingTag") : undefined
  if (!priceText && !ownedLabel && !missingLabel) return baseLabel
  return formatList([baseLabel, priceText, ownedLabel, missingLabel])
}

export function CardMetaStrip({
  price,
  owned,
  needed,
  compact,
  reserveSpace,
}: {
  price?: CardPrice
  owned?: number
  needed?: number
  compact?: boolean
  reserveSpace?: boolean
}) {
  const { themed, theme } = useAppTheme()
  useOtherStores()
  const { priceText, ownedLabel, partial, missing } = cardMetaDisplay({
    price,
    owned,
    needed,
  })
  if (!priceText && !ownedLabel && !missing) {
    if (!reserveSpace) return null
    return (
      <View
        testID="card-meta-strip-placeholder"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[themed($strip), compact && themed($compactStrip)]}
      />
    )
  }

  return (
    <View style={[themed($strip), compact && themed($compactStrip)]}>
      {priceText ? (
        <Text
          size={compact ? "xxs" : "meta"}
          weight="medium"
          tone="dim"
          numberOfLines={1}
          style={[$price, price?.store && { color: theme.colors.warning }]}
          text={priceText}
        />
      ) : null}
      {missing ? (
        <Text
          size={compact ? "xxs" : "meta"}
          weight="medium"
          numberOfLines={1}
          style={themed($missingText)}
          tx="decks:collection.missingTag"
        />
      ) : null}
      {ownedLabel ? (
        <View style={[themed($badge), partial ? themed($partialBadge) : themed($ownedBadge)]}>
          <Text
            size="xxs"
            weight="medium"
            maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE}
            numberOfLines={1}
            style={partial ? themed($partialText) : themed($ownedText)}
            text={ownedLabel}
          />
        </View>
      ) : null}
    </View>
  )
}

const $strip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  minHeight: CARD_META_STRIP_HEIGHT,
  gap: spacing.xs,
  marginTop: spacing.xxxs,
})
const $compactStrip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  marginTop: spacing.xxs,
  gap: spacing.xxs,
})
const $price: TextStyle = { fontVariant: ["tabular-nums"] }
const $badge: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: 1,
  borderRadius: radius.full,
  borderWidth: 1,
  backgroundColor: colors.searchSectionFill,
})
const $ownedBadge: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.success })
const $partialBadge: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.brandText })
const $missingText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $ownedText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $partialText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
