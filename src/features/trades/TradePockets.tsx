import { useState } from "react"
import { Pressable, View } from "react-native"
import type { ImageStyle, ViewStyle } from "react-native"

import { CardImage } from "@/components/CardImage"
import { List } from "@/components/List"
import { SelectBox } from "@/components/SelectBox"
import { Text } from "@/components/Text"
import { formatCopies, formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import type { Picked, TradePick } from "./tradeOffer"
import { CONDITION_MULTIPLIERS, type CardCondition } from "../../../convex/lib/cardPricing"

const COLUMNS = 3
const WIDE_POCKET = 150
const CARD_RATIO = 63 / 88

type Pocket = TradePick & { toBuy?: boolean }

export const finishLabel = (finish: string | undefined) =>
  finish === "nonfoil" ||
  finish === "foil" ||
  finish === "etched" ||
  finish === "reverse_holo" ||
  finish === "first_ed"
    ? translate(`decks:cardScan.finish.${finish}`)
    : ""

const copyDetail = (pick: Pocket) =>
  joinParts([
    pick.setCode?.toUpperCase() ?? "",
    // why: every copy has a finish, so only a wanted card spells out nonfoil.
    pick.finish === "nonfoil" && pick.printingId ? "" : finishLabel(pick.finish),
    pick.condition && pick.condition !== "NM" && pick.condition in CONDITION_MULTIPLIERS
      ? translate(`decks:cardScan.condition.${pick.condition as CardCondition}`)
      : "",
    pick.language && pick.language !== "en" ? pick.language.toUpperCase() : "",
  ])

export function TradePockets({
  game,
  picks,
  picked,
  onPick,
  emptyText,
}: {
  game: string
  picks: readonly Pocket[]
  picked: Picked
  /** why: without it the page is read-only, which is how owners see their own offer. */
  onPick?: (key: string, count: number) => void
  emptyText: string
}) {
  const { themed } = useAppTheme()
  const [width, setWidth] = useState(0)
  const columns = Math.max(COLUMNS, Math.floor(width / WIDE_POCKET))
  return (
    <View style={$fill} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      {width > 0 ? (
        <List
          key={columns}
          testID="trade-pockets"
          data={picks}
          extraData={picked}
          numColumns={columns}
          keyExtractor={(pick) => pick.key}
          estimatedItemSize={width / columns / CARD_RATIO}
          contentContainerStyle={themed($page)}
          ListEmptyComponent={<Text size="sm" tone="dim" text={emptyText} style={$empty} />}
          renderItem={({ item }) => (
            <PocketCard
              game={game}
              pick={item}
              count={picked[item.key] ?? 0}
              onPick={onPick && item.owned ? (count) => onPick(item.key, count) : undefined}
            />
          )}
        />
      ) : null}
    </View>
  )
}

function PocketCard({
  game,
  pick,
  count,
  onPick,
}: {
  game: string
  pick: Pocket
  count: number
  onPick?: (count: number) => void
}) {
  const { themed, theme } = useAppTheme()
  const price = pick.priceCents ? formatCurrency(pick.priceCents, "USD") : ""
  const copies =
    pick.quantity > 1
      ? onPick
        ? translate("decks:tradeOffer.pickedCopies", { picked: count, quantity: pick.quantity })
        : formatCopies(pick.quantity)
      : ""
  const detail = copyDetail(pick)
  const hot = pick.toBuy ?? false
  const headline = pick.owned
    ? joinParts([hot ? translate("decks:collection.toBuy") : "", price])
    : translate("decks:tradeOffer.notOwned")
  const color = hot ? accessibleForeground(theme.colors.tint) : theme.colors.text
  return (
    <Pressable
      testID={`trade-pocket-${pick.key}`}
      accessibilityRole={onPick ? "checkbox" : "image"}
      accessibilityState={onPick ? { checked: count > 0 } : undefined}
      accessibilityLabel={joinParts([pick.name, detail, headline, copies])}
      disabled={!onPick}
      style={themed($pocket)}
      onPress={() => onPick?.(count >= pick.quantity ? 0 : count + 1)}
    >
      <View style={[themed($sleeve), count > 0 && themed($sleevePicked)]}>
        <CardImage
          game={game}
          cardId={pick.cardId}
          source={pick.imageUrl}
          style={[$card, !pick.owned && $faded]}
          accessibilityLabel={pick.name}
        />
        {count > 0 ? (
          <View style={themed($check)}>
            <SelectBox selected />
          </View>
        ) : null}
        <View style={[themed($label), hot && { backgroundColor: theme.colors.tint }]}>
          {headline ? (
            <Text size="xxs" weight="medium" numberOfLines={1} style={{ color }} text={headline} />
          ) : null}
          {detail || copies ? (
            <Text
              size="xxs"
              numberOfLines={1}
              style={{ color }}
              text={joinParts([detail, copies])}
            />
          ) : null}
        </View>
      </View>
    </Pressable>
  )
}

const $fill: ViewStyle = { flex: 1, minHeight: 0 }
const $page: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.sm,
  paddingRight: spacing.sm,
  paddingBottom: spacing.md,
})
const $pocket: ThemedStyle<ViewStyle> = ({ spacing }) => ({ padding: spacing.xxs })
const $sleeve: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  borderRadius: radius.md,
  borderWidth: 2,
  borderColor: colors.separator,
  backgroundColor: colors.field,
  overflow: "hidden",
})
const $sleevePicked: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.tint })
const $card: ImageStyle = { width: "100%", aspectRatio: CARD_RATIO }
const $faded: ImageStyle = { opacity: 0.35 }
const $check: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  position: "absolute",
  top: spacing.xxs,
  end: spacing.xxs,
})
const $label: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  alignItems: "center",
  justifyContent: "center",
  minHeight: 40,
  paddingHorizontal: spacing.xxs,
  backgroundColor: colors.field,
})
const $empty = { textAlign: "center", padding: 24 } as const
