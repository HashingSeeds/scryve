import { useEffect, useState } from "react"
import { TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { analysisToneColor } from "./analysisPalette"
import type { DeckCard } from "./deckCards"
import {
  dealSampleHand,
  drawSampleCard,
  redrawSelectedCards,
  summarizeSampleHand,
  toggleSampleSelection,
  type SampleHandState,
} from "./sampleHand"

export function SampleHandPanel({
  game,
  cards,
  detailsFor,
}: {
  game: string
  cards: readonly DeckCard[]
  detailsFor: (card: DeckCard) => FocusedCardDetails | undefined
}) {
  const { themed, theme } = useAppTheme()
  const [handState, setHandState] = useState<SampleHandState>(() =>
    dealSampleHand({ game, cards, details: detailsFor }),
  )
  const [showSidePile, setShowSidePile] = useState(false)

  useEffect(() => {
    setHandState(dealSampleHand({ game, cards, details: detailsFor }))
    setShowSidePile(false)
  }, [game, cards, detailsFor])

  if (handState.hand.length === 0) {
    return (
      <View testID="sample-hand-empty" style={themed($panel)}>
        <Text size="sm" tone="dim" tx="decks:analysis.hand.empty" />
      </View>
    )
  }

  const summary = summarizeSampleHand(handState)
  const selected = new Set(handState.selectedIndices)
  const selectiveMulligan = handState.mulliganMode === "selective"
  const canFullMulligan = handState.mulliganMode === "full"

  return (
    <View testID="sample-hand" style={themed($panel)}>
      <View style={themed($toolbar)}>
        <View style={themed($actions)}>
          <TextAction
            testID="sample-hand-new"
            tx="decks:analysis.hand.newHand"
            size="sm"
            style={$touch}
            onPress={() => {
              setHandState(dealSampleHand({ game, cards, details: detailsFor, mulligans: 0 }))
              setShowSidePile(false)
            }}
          />
          {selectiveMulligan ? (
            <TextAction
              testID="sample-hand-redraw"
              text={translate("decks:analysis.hand.redraw", {
                count: handState.selectedIndices.length,
              })}
              size="sm"
              disabled={handState.selectedIndices.length === 0}
              style={$touch}
              onPress={() => setHandState((current) => redrawSelectedCards(current))}
            />
          ) : canFullMulligan ? (
            <TextAction
              testID="sample-hand-mulligan"
              tx="decks:analysis.hand.mulligan"
              size="sm"
              style={$touch}
              onPress={() =>
                setHandState((current) =>
                  dealSampleHand({
                    game,
                    cards,
                    details: detailsFor,
                    mulligans: current.mulligans + 1,
                  }),
                )
              }
            />
          ) : null}
          <TextAction
            testID="sample-hand-draw"
            text={translate("decks:analysis.hand.drawOne", { count: 1 })}
            size="sm"
            disabled={handState.deck.length === 0}
            style={$touch}
            onPress={() => setHandState((current) => drawSampleCard(current))}
          />
        </View>
        {handState.sidePile.length > 0 && handState.sidePileKind ? (
          <TextAction
            testID="sample-hand-side-pile-toggle"
            text={
              showSidePile
                ? translate(
                    handState.sidePileKind === "prizes"
                      ? "decks:analysis.hand.hidePrizes"
                      : "decks:analysis.hand.hideLife",
                  )
                : translate(
                    handState.sidePileKind === "prizes"
                      ? "decks:analysis.hand.showPrizes"
                      : "decks:analysis.hand.showLife",
                    { count: handState.sidePile.length },
                  )
            }
            size="xs"
            style={$touch}
            onPress={() => setShowSidePile((visible) => !visible)}
          />
        ) : null}
      </View>

      <View style={themed($summary)} testID="sample-hand-summary">
        <Text size="xs" tone="dim" style={$tabular} text={summary.left} />
        <Text size="xs" tone="dim" style={$tabular} text={summary.right} />
      </View>

      <View testID="sample-hand-cards">
        {handState.hand.map((card, index) => {
          const isSelected = selected.has(index)
          const rowContent = (
            <>
              <View style={$cardLeft}>
                <View style={[$dot, { backgroundColor: analysisToneColor(theme, card.tone) }]} />
                <Text size="sm" weight="medium" numberOfLines={1} text={card.name} style={$flex} />
              </View>
              {card.meta ? <Text size="xs" tone="dim" style={$tabular} text={card.meta} /> : null}
            </>
          )

          if (selectiveMulligan) {
            return (
              <TouchableOpacity
                key={card.id}
                testID={`sample-hand-card-${index}`}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={translate("decks:analysis.hand.toggleMulliganCard", {
                  card: card.name,
                })}
                style={[themed($row), isSelected && themed($selectedRow)]}
                onPress={() => setHandState((current) => toggleSampleSelection(current, index))}
              >
                {rowContent}
              </TouchableOpacity>
            )
          }

          return (
            <View key={card.id} testID={`sample-hand-card-${index}`} style={themed($row)}>
              {rowContent}
            </View>
          )
        })}

        {handState.extraDraw ? (
          <View testID="sample-hand-extra-draw" style={[themed($row), themed($extraRow)]}>
            <View style={$cardLeft}>
              <View
                style={[
                  $dot,
                  { backgroundColor: analysisToneColor(theme, handState.extraDraw.tone) },
                ]}
              />
              <Text
                size="sm"
                weight="medium"
                numberOfLines={1}
                text={handState.extraDraw.name}
                style={$flex}
              />
            </View>
            <Text size="xs" tone="dim" tx="decks:analysis.hand.goingSecondDraw" />
          </View>
        ) : null}
      </View>

      {showSidePile && handState.sidePile.length > 0 && handState.sidePileKind ? (
        <View style={themed($sidePile)} testID="sample-hand-side-pile">
          <SectionHeader
            label={translate(
              handState.sidePileKind === "prizes"
                ? "decks:analysis.hand.prizedCards"
                : "decks:analysis.hand.lifeCards",
              { count: handState.sidePile.length },
            )}
          />
          {handState.sidePile.map((card, index) => (
            <View key={card.id} testID={`sample-hand-side-${index}`} style={themed($sideRow)}>
              <View style={[$dot, { backgroundColor: analysisToneColor(theme, card.tone) }]} />
              <Text size="xs" tone="dim" numberOfLines={1} text={card.name} style={$flex} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $dot: ViewStyle = { width: 8, height: 8, borderRadius: radius.full, flexShrink: 0 }
const $touch: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $cardLeft: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
}
const $panel: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.md,
  gap: spacing.sm,
})
const $toolbar: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: spacing.sm,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.md,
})
const $summary: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  justifyContent: "space-between",
  alignItems: "center",
  paddingBottom: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $selectedRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  backgroundColor: colors.background,
  paddingHorizontal: spacing.xs,
  marginHorizontal: -spacing.xs,
  borderRadius: radius.sm,
})
const $extraRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  marginTop: spacing.xs,
  borderTopWidth: 1,
  borderTopColor: colors.border,
  borderStyle: "dashed",
})
const $sidePile: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.sm,
  gap: spacing.xxs,
})
const $sideRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingVertical: spacing.xxxs,
})
