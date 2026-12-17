import { TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import Svg, { Path } from "react-native-svg"

import { CardImage } from "@/components/CardImage"
import { NUMBER_LANE_WIDTH, SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { formatCopies, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { CardMetaStrip, withCardMetaLabel } from "./CardMetaStrip"
import { printingKey, type DeckCard } from "./deckCards"
import { isCommanderPick } from "./deckDraft"
import type { SearchCard } from "./searchCardEntry"

export function DeckCardRow({
  card,
  game,
  format,
  editing,
  subtitle,
  priceCents,
  owned,
  needed,
  disabled,
  onFocus,
  onIncrement,
  onDecrement,
  move,
  issue,
  testID,
  imageTestID,
  imageSource,
}: {
  card: DeckCard
  game: string
  format: string
  editing: boolean
  subtitle?: string
  priceCents?: number
  owned?: number
  needed?: number
  disabled?: boolean
  onFocus: (card: DeckCard) => void
  onIncrement?: (card: DeckCard) => void
  onDecrement?: (card: DeckCard) => void
  move?: { label: string; onPress: () => void }
  /** why: while the deck page shows only cards at fault, each row says what is wrong in place of its type line. */
  issue?: string
  testID?: string
  imageTestID?: string
  imageSource?: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <View style={themed($card)}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={withCardMetaLabel(
          translate("decks:cardQuantity", {
            quantity: card.quantity,
            card: card.name,
          }),
          { priceCents, owned, needed },
        )}
        testID={testID ?? `deck-card-row-${printingKey(card)}`}
        style={themed($cardLink)}
        onPress={() => onFocus(card)}
      >
        <CardImage
          game={game}
          cardId={card.scryfallId ?? card.cardId ?? card.printingId ?? card.providerCardId}
          source={imageSource ?? card.smallImageUrl ?? card.imageUrl}
          accessibilityLabel={card.name}
          compact
          testID={imageTestID}
          style={$image}
        />
        <View style={$flex}>
          <Text size="sm" weight="medium" text={card.name} numberOfLines={2} />
          {issue ? (
            <Text size="meta" style={themed($issue)} text={issue} numberOfLines={2} />
          ) : subtitle ? (
            <Text size="meta" tone="dim" text={subtitle} numberOfLines={1} />
          ) : null}
          <CardMetaStrip priceCents={priceCents} owned={owned} needed={needed} />
        </View>
      </TouchableOpacity>
      {editing ? (
        <View style={$row}>
          {move ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={move.label}
              disabled={disabled}
              style={$touch}
              onPress={move.onPress}
            >
              <Svg
                width={16}
                height={16}
                viewBox="0 0 24 24"
                fill="none"
                stroke={theme.colors.textDim}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <Path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
              </Svg>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={
              card.quantity === 1
                ? translate("decks:cardRow.remove", { card: card.name })
                : translate("decks:cardRow.decrease", { card: card.name })
            }
            disabled={disabled}
            style={$touch}
            onPress={() => onDecrement?.(card)}
          >
            {card.quantity === 1 ? (
              <Svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke={theme.colors.brandText}
                strokeWidth={1.6}
              >
                <Path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" />
              </Svg>
            ) : (
              <Text text="−" style={themed($action)} />
            )}
          </TouchableOpacity>
          <Text size="sm" text={card.quantity} style={$quantity} />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={translate("decks:cardRow.increase", { card: card.name })}
            disabled={disabled || card.quantity >= 999 || isCommanderPick({ game, format }, card)}
            style={$touch}
            onPress={() => onIncrement?.(card)}
          >
            <Text text="+" style={themed($action)} />
          </TouchableOpacity>
        </View>
      ) : card.quantity > 1 ? (
        <TrailingNumber value={formatCopies(card.quantity)} tone="dim" />
      ) : null}
    </View>
  )
}

export function CatalogResultRow({
  card,
  game,
  disabled,
  onAdd,
}: {
  card: SearchCard
  game: string
  disabled?: boolean
  onAdd: (card: SearchCard) => void
}) {
  const { themed } = useAppTheme()
  const id = "scryfallId" in card ? card.scryfallId : card.cardId
  return (
    <View style={themed($card)}>
      <CardImage
        game={game}
        cardId={id}
        source={card.smallImageUrl ?? card.imageUrl}
        accessibilityLabel={card.name}
        compact
        style={$image}
      />
      <View style={$flex}>
        <Text size="sm" weight="medium" text={card.name} numberOfLines={2} />
        <Text
          size="meta"
          tone="dim"
          numberOfLines={1}
          text={joinParts([card.setCode, card.collectorNumber, card.rarity])}
        />
      </View>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={translate("decks:build.add", { card: card.name })}
        disabled={disabled}
        testID={`deck-catalog-add-${id}`}
        style={$touch}
        onPress={() => onAdd(card)}
      >
        <Text text="+" style={themed($action)} />
      </TouchableOpacity>
    </View>
  )
}

export function DeckCardSectionHeader({
  label,
  quantity,
  onChooseCommander,
  disabled,
}: {
  label: string
  quantity: number
  onChooseCommander?: () => void
  disabled?: boolean
}) {
  const { themed } = useAppTheme()
  return (
    <SectionHeader
      label={label}
      count={quantity}
      style={themed($section)}
      action={
        onChooseCommander ? (
          <TextAction
            testID="choose-commander"
            accessibilityLabel={
              quantity
                ? translate("decks:cardRow.changeCommander")
                : translate("decks:cardRow.chooseCommander")
            }
            tx={quantity ? "decks:cardRow.change" : "decks:cardRow.choose"}
            size="xs"
            disabled={disabled}
            hitSlop={LANE_SLOP}
            style={$lane}
            onPress={onChooseCommander}
          />
        ) : undefined
      }
    />
  )
}

export function DeckCardListSkeleton({
  sections,
  commanderAction,
}: {
  sections: readonly { id: string; label: string }[]
  commanderAction: boolean
}) {
  const { themed } = useAppTheme()
  return sections.slice(0, 2).map((section, sectionIndex) => (
    <View key={section.id}>
      <SectionHeader
        label={section.label}
        style={themed($section)}
        action={commanderAction && section.id === "commander" ? <View style={$lane} /> : undefined}
      />
      {Array.from({ length: sectionIndex === 0 ? 1 : 3 }).map((_, index) => (
        <View key={index} style={themed($card)}>
          <View style={themed($cardLink)}>
            <View style={[$image, themed($placeholder)]} />
            <View style={[themed($placeholder), $placeholderLine]} />
          </View>
        </View>
      ))}
    </View>
  ))
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $row: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $touch: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
// why: a fixed width keeps the − button still when a count gains a digit.
const $quantity: TextStyle = { width: 32, textAlign: "center", fontVariant: ["tabular-nums"] }
// why: a 44pt action made the Commander header taller than every other section, so the touch target grows by slop instead.
const $lane: ViewStyle = { minWidth: NUMBER_LANE_WIDTH, minHeight: 32, alignItems: "flex-end" }
const LANE_SLOP = { top: 6, bottom: 6 }
const $image: ImageStyle & ViewStyle = { width: 40, height: 56 }
const $placeholderLine: ViewStyle = { width: "64%", height: 14 }
const $placeholder: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.separator })
const $issue: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $action: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.md,
  paddingBottom: spacing.xxs,
})
const $card: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 66,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $cardLink: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
})
