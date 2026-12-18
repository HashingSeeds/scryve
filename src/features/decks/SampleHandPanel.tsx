import { useEffect, useMemo, useRef, useState } from "react"
import { TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { CardImage } from "@/components/CardImage"
import { CardSymbolText } from "@/components/CardSymbolText"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { cardSection, printingKey, type DeckCard } from "./deckCards"
import {
  canMulliganSampleHand,
  dealSampleHand,
  drawSampleCard,
  mulliganSampleHand,
  redrawSelectedCards,
  refreshSampleHandDetails,
  summarizeSampleHand,
  toggleSampleSelection,
  type SampleCard,
  type SampleHandState,
} from "./sampleHand"

export function SampleHandPanel({
  game,
  format,
  cards,
  detailsFor,
}: {
  game: string
  format?: string
  cards: readonly DeckCard[]
  detailsFor: (card: DeckCard) => FocusedCardDetails | undefined
}) {
  const { themed } = useAppTheme()
  const detailsRef = useRef(detailsFor)
  detailsRef.current = detailsFor
  const cardsRef = useRef(cards)
  cardsRef.current = cards
  const deckSignature = useMemo(
    () =>
      cards.map((card) => `${cardSection(card)}:${printingKey(card)}:${card.quantity}`).join("|"),
    [cards],
  )
  const resolvedDetailsCount = cards.reduce((count, card) => count + (detailsFor(card) ? 1 : 0), 0)
  const [handState, setHandState] = useState<SampleHandState>(() =>
    dealSampleHand({ game, format, cards, details: detailsFor }),
  )
  const [showSidePile, setShowSidePile] = useState(false)
  const [previewId, setPreviewId] = useState<string>()
  const didMount = useRef(false)
  const interactedRef = useRef(false)
  const prevDetailsCountRef = useRef(resolvedDetailsCount)

  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true
      return
    }
    interactedRef.current = false
    prevDetailsCountRef.current = resolvedDetailsCount
    setHandState(
      dealSampleHand({ game, format, cards: cardsRef.current, details: detailsRef.current }),
    )
    setShowSidePile(false)
    // why: details arriving later are handled separately so detailsFor identity churn never resets an active hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, format, deckSignature])

  useEffect(() => {
    const previous = prevDetailsCountRef.current
    prevDetailsCountRef.current = resolvedDetailsCount
    if (resolvedDetailsCount <= previous) return
    if (interactedRef.current) {
      setHandState((current) =>
        refreshSampleHandDetails({
          state: current,
          cards: cardsRef.current,
          details: detailsRef.current,
        }),
      )
      return
    }
    setHandState(
      dealSampleHand({ game, format, cards: cardsRef.current, details: detailsRef.current }),
    )
    setShowSidePile(false)
  }, [resolvedDetailsCount, game, format])

  if (handState.hand.length === 0) {
    return (
      <View testID="sample-hand-empty" style={themed($panel)}>
        <Text size="sm" tone="dim" tx="decks:analysis.hand.empty" />
      </View>
    )
  }

  const summary = summarizeSampleHand(handState)
  const selected = new Set(handState.selectedIndices)
  const canMulligan = canMulliganSampleHand(handState)
  const selectiveMulligan = handState.mulliganMode === "selective"
  const canSelectForRedraw = selectiveMulligan && canMulligan && handState.deck.length > 0
  const canFullMulligan = handState.mulliganMode === "full"
  const canDraw = handState.deck.length > 0 || handState.extraDraw !== undefined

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
              interactedRef.current = true
              setHandState(
                dealSampleHand({ game, format, cards, details: detailsFor, mulligans: 0 }),
              )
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
              disabled={!canSelectForRedraw || handState.selectedIndices.length === 0}
              style={$touch}
              onPress={() => {
                interactedRef.current = true
                setHandState((current) => redrawSelectedCards(current))
              }}
            />
          ) : canFullMulligan ? (
            <TextAction
              testID="sample-hand-mulligan"
              tx="decks:analysis.hand.mulligan"
              size="sm"
              disabled={!canMulligan}
              style={$touch}
              onPress={() => {
                interactedRef.current = true
                setHandState((current) =>
                  mulliganSampleHand({
                    state: current,
                    game,
                    format,
                    cards,
                    details: detailsFor,
                  }),
                )
              }}
            />
          ) : null}
          <TextAction
            testID="sample-hand-draw"
            text={translate("decks:analysis.hand.drawOne", { count: 1 })}
            size="sm"
            disabled={!canDraw}
            style={$touch}
            onPress={() => {
              interactedRef.current = true
              setHandState((current) => drawSampleCard(current))
            }}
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
            onPress={() => {
              interactedRef.current = true
              setShowSidePile((visible) => !visible)
            }}
          />
        ) : null}
      </View>

      <View style={themed($summary)} testID="sample-hand-summary">
        <Text size="xs" tone="dim" style={$tabular} text={summary.left} />
        <Text size="xs" tone="dim" style={$tabular} text={summary.right} />
      </View>

      {handState.setupIssue ? (
        <Text
          testID="sample-hand-setup-issue"
          size="xs"
          tone="dim"
          text={
            handState.setupIssue === "noBasic"
              ? translate("decks:analysis.hand.noBasicInDeck")
              : translate("decks:analysis.hand.missedBasic", { count: handState.mulligans })
          }
        />
      ) : null}

      <View testID="sample-hand-cards">
        {handState.hand.map((card, index) => {
          const isSelected = selected.has(index)
          const rowContent = (
            <>
              <Text size="sm" weight="medium" numberOfLines={1} text={card.name} style={$flex} />
              <SampleCost game={game} cost={card.cost} />
              {card.meta ? <Text size="xs" tone="dim" style={$tabular} text={card.meta} /> : null}
            </>
          )

          if (canSelectForRedraw) {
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
                onPress={() => {
                  interactedRef.current = true
                  setHandState((current) => toggleSampleSelection(current, index))
                }}
              >
                {rowContent}
              </TouchableOpacity>
            )
          }

          return (
            <View key={card.id}>
              <TouchableOpacity
                testID={`sample-hand-card-${index}`}
                accessibilityRole="button"
                accessibilityState={{ expanded: previewId === card.id }}
                style={themed($row)}
                onPress={() => {
                  interactedRef.current = true
                  setPreviewId(previewId === card.id ? undefined : card.id)
                }}
              >
                {rowContent}
              </TouchableOpacity>
              {previewId === card.id ? (
                <SamplePreview game={game} card={card} details={detailsFor(card.source)} />
              ) : null}
            </View>
          )
        })}

        {handState.extraDraw ? (
          <View testID="sample-hand-extra-draw" style={[themed($row), themed($extraRow)]}>
            <Text
              size="sm"
              weight="medium"
              numberOfLines={1}
              text={handState.extraDraw.name}
              style={$flex}
            />
            <SampleCost game={game} cost={handState.extraDraw.cost} />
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
              <Text size="xs" tone="dim" numberOfLines={1} text={card.name} style={$flex} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function SampleCost({ game, cost }: { game: string; cost?: string }) {
  const { themed } = useAppTheme()
  if (!cost) return null
  return /[{}]/.test(cost) ? (
    <CardSymbolText game={game} size="sm" text={cost} />
  ) : (
    <Text size="sm" weight="semiBold" style={[$tabular, themed($costNumber)]} text={cost} />
  )
}

function SamplePreview({
  game,
  card,
  details,
}: {
  game: string
  card: SampleCard
  details?: FocusedCardDetails
}) {
  const { source } = card
  return (
    <CardImage
      testID="sample-hand-preview"
      game={game}
      cardId={source.scryfallId ?? source.cardId ?? source.printingId ?? source.providerCardId}
      source={
        source.imageUrl ?? source.smallImageUrl ?? details?.imageUrl ?? details?.smallImageUrl
      }
      accessibilityLabel={card.name}
      style={$preview}
    />
  )
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $preview: ImageStyle = {
  width: "70%",
  maxWidth: 300,
  aspectRatio: 488 / 680,
  alignSelf: "center",
  marginVertical: 8,
}
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $touch: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $costNumber: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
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
