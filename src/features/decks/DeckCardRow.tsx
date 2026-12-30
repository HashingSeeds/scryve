import { useRef } from "react"
import { TouchableOpacity, View } from "react-native"
import type { GestureResponderEvent, ImageStyle, TextStyle, ViewStyle } from "react-native"
import Svg, { Path } from "react-native-svg"

import { CardImage } from "@/components/CardImage"
import { Icon } from "@/components/Icon"
import { NUMBER_LANE_WIDTH, SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { CardPrice } from "@/features/collection/cardPricing"
import { useOtherStores } from "@/features/collection/otherStores"
import { formatCopies, formatList, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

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
  price,
  owned,
  needed,
  reserveMetaSpace,
  disabled,
  selected,
  onFocus,
  onLongPress,
  onIncrement,
  onDecrement,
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
  price?: CardPrice
  owned?: number
  needed?: number
  reserveMetaSpace?: boolean
  disabled?: boolean
  selected?: boolean
  onFocus: (card: DeckCard) => void
  onLongPress?: (card: DeckCard, event: GestureResponderEvent) => void
  onIncrement?: (card: DeckCard) => void
  onDecrement?: (card: DeckCard) => void
  issue?: string
  testID?: string
  imageTestID?: string
  imageSource?: string
}) {
  const { themed, theme } = useAppTheme()
  useOtherStores()
  const selecting = selected !== undefined
  const hasMetaSpace = Boolean(
    reserveMetaSpace || price !== undefined || owned !== undefined || needed !== undefined,
  )
  const suppressNextPressRef = useRef(false)
  const rowLabel = withCardMetaLabel(
    translate("decks:cardQuantity", {
      quantity: card.quantity,
      card: card.name,
    }),
    { price, owned, needed },
  )
  return (
    <View style={[themed($card), hasMetaSpace && $cardWithMeta]}>
      <TouchableOpacity
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityLabel={issue ? formatList([rowLabel, issue]) : rowLabel}
        testID={testID ?? `deck-card-row-${printingKey(card)}`}
        style={themed($cardLink)}
        onPressIn={() => {
          suppressNextPressRef.current = false
        }}
        onPress={() => {
          if (suppressNextPressRef.current) {
            suppressNextPressRef.current = false
            return
          }
          onFocus(card)
        }}
        onLongPress={
          onLongPress
            ? (event) => {
                if (selecting) return
                suppressNextPressRef.current = true
                onLongPress(card, event)
              }
            : undefined
        }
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
          <CardMetaStrip
            price={price}
            owned={owned}
            needed={needed}
            reserveSpace={reserveMetaSpace}
          />
        </View>
        {selecting ? (
          <>
            {card.quantity > 1 ? (
              <TrailingNumber value={formatCopies(card.quantity)} tone="dim" />
            ) : null}
            <View style={[themed($box), selected && themed($checkedBox)]}>
              {selected ? (
                <Icon icon="check" size={16} color={accessibleForeground(theme.colors.tint)} />
              ) : null}
            </View>
          </>
        ) : null}
      </TouchableOpacity>
      {selecting ? null : editing ? (
        <View style={$row}>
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
  selectionState,
  onToggleSection,
  testID,
}: {
  label: string
  quantity: number
  onChooseCommander?: () => void
  disabled?: boolean
  selectionState?: "none" | "some" | "all"
  onToggleSection?: () => void
  testID?: string
}) {
  const { themed, theme } = useAppTheme()
  if (onToggleSection && selectionState !== undefined) {
    const checked = selectionState === "all"
    const partial = selectionState === "some"
    return (
      <TouchableOpacity
        testID={testID}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: checked ? true : partial ? "mixed" : false }}
        accessibilityLabel={translate("decks:multiSelect.toggleSection", { section: label })}
        style={themed($sectionButton)}
        onPress={onToggleSection}
      >
        <SectionHeader
          label={label}
          count={quantity}
          style={$flex}
          action={
            <View style={[themed($box), (checked || partial) && themed($checkedBox)]}>
              {checked ? (
                <Icon icon="check" size={16} color={accessibleForeground(theme.colors.tint)} />
              ) : partial ? (
                <View
                  style={[
                    $partialBar,
                    { backgroundColor: accessibleForeground(theme.colors.tint) },
                  ]}
                />
              ) : null}
            </View>
          }
        />
      </TouchableOpacity>
    )
  }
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
        <View key={index} style={[themed($card), $cardWithMeta]}>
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
const $sectionButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  paddingTop: spacing.sm,
  paddingBottom: spacing.xxs,
})
const $box: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 22,
  height: 22,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkedBox: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  backgroundColor: colors.tint,
})
const $partialBar: ViewStyle = { width: 10, height: 2, borderRadius: 1 }
const $card: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $cardWithMeta: ViewStyle = { minHeight: 84 }
const $cardLink: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
})
