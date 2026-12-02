import { useState, type ReactNode } from "react"
import type { LayoutChangeEvent, TextStyle, ViewStyle } from "react-native"
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { Button } from "@/components/Button"
import { Icon } from "@/components/Icon"
import { MarkArt } from "@/components/PlayerMark"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { RatingAskRow } from "@/features/feedback/RatingAsk"
import { drawsLabel, matchScoreAfter } from "@/features/game/domain"
import type { LocalGame } from "@/features/game/types"
import type { TxKeyPath } from "@/i18n"
import { formatConjunction, formatNumber, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { canShareImage } from "@/utils/shareImage"

import { RecapCard, RecapShare } from "./GameRecap"
import type { GameSummaryModel, SummaryPlayer } from "./gameSummary"
import { playedFor, recapDetail, recapOut, standings } from "./gameSummary"
import { recapReceipt } from "./recapReceipt"
import { shapeForSeat } from "../../convex/lib/appearance"

export type FinishedGameAction = { tx: TxKeyPath; testID: string; onPress: () => void }

const CARD_MAX_WIDTH = 360
const MARK_SIZE = 14
const SEAT_ROW_HEIGHT = 40
// why: Material 3 draws a 48dp drag handle above the sheet's content, and iOS a smaller one, so the budget leaves room for the larger.
const DRAG_HANDLE = 48

export function FinishedGameSheet({
  visible,
  game,
  model,
  expanded,
  dismissible,
  primary,
  secondary,
  children,
  onRate,
  onExpandedChange,
  onClose,
  onDismissed,
}: {
  visible: boolean
  game: LocalGame
  model: GameSummaryModel
  expanded: boolean
  dismissible: boolean
  primary: FinishedGameAction
  secondary?: FinishedGameAction
  children?: ReactNode
  onRate?: () => void
  onExpandedChange: (expanded: boolean) => void
  onClose: () => void
  onDismissed: () => void
}) {
  const { theme, themed } = useAppTheme()
  const [cardWidth, setCardWidth] = useState(0)
  const { height } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  const [fixed, setFixed] = useState({ header: 0, extras: 0, actions: 0, ask: 0 })
  const measure = (part: keyof typeof fixed) => (event: LayoutChangeEvent) => {
    const partHeight = event.nativeEvent.layout.height
    setFixed((current) =>
      current[part] === partHeight ? current : { ...current, [part]: partHeight },
    )
  }
  // why: past half the screen a fitted sheet opens partway up (iOS medium, Android half expanded), which cuts off the actions, so the seats scroll instead; one row always shows, where landscape leaves no room.
  const seatsMaxHeight = Math.max(
    SEAT_ROW_HEIGHT,
    height / 2 -
      fixed.header -
      fixed.extras -
      fixed.actions -
      fixed.ask -
      bottom -
      DRAG_HANDLE -
      5 * theme.spacing.lg,
  )
  const [sharing, setSharing] = useState(false)
  const [shareFailed, setShareFailed] = useState(false)
  const { heading, meta } = summaryLines(game, model)

  return (
    <Sheet
      visible={visible}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      dismissible={dismissible}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="finished-game-sheet"
    >
      <Pressable
        testID="finished-game-expand"
        accessibilityRole="button"
        accessibilityLabel={joinParts([heading, meta])}
        accessibilityHint={translate(
          expanded ? "play:summary.sheet.hideCard" : "play:summary.sheet.showCard",
        )}
        accessibilityState={{ expanded }}
        style={themed($header)}
        onLayout={measure("header")}
        onPress={() => onExpandedChange(!expanded)}
      >
        <Text preset="subheading" text={heading} />
        {meta ? <Text size="xs" tone="dim" text={meta} /> : null}
        <Icon
          icon="chevronDown"
          size={20}
          color={theme.colors.textDim}
          containerStyle={$chevron}
          style={expanded ? undefined : $flipped}
        />
      </Pressable>
      {/* why: a tall card or a big table would push the actions past a short screen's sheet, and at a match's game cap End match is the only way on. */}
      <ScrollView
        testID="finished-game-scroll"
        style={[themed($sheetScroll), expanded ? undefined : { maxHeight: seatsMaxHeight }]}
        contentContainerStyle={themed([$sheetScrollContent, $content])}
      >
        {expanded ? (
          <View
            style={themed($card)}
            onLayout={(event) =>
              setCardWidth(Math.min(CARD_MAX_WIDTH, event.nativeEvent.layout.width))
            }
          >
            {cardWidth > 0 ? <RecapCard model={model} width={cardWidth} /> : null}
            {canShareImage ? (
              <Button
                testID="finished-game-share"
                tx="play:summary.recap.share"
                disabled={sharing}
                style={themed($share)}
                onPress={() => {
                  captureAnalytics("recap_share_tapped", {})
                  setShareFailed(false)
                  setSharing(true)
                }}
              />
            ) : null}
            {shareFailed ? (
              <Text
                size="xxs"
                tone="dim"
                accessibilityRole="alert"
                tx="play:summary.recap.shareFailed"
              />
            ) : null}
          </View>
        ) : (
          <View role="list">
            {standings(model).map((player) => (
              <SeatLine key={player.id} model={model} player={player} />
            ))}
          </View>
        )}
      </ScrollView>
      {children ? <View onLayout={measure("extras")}>{children}</View> : null}
      <View testID="finished-game-actions" style={themed($actions)} onLayout={measure("actions")}>
        {secondary ? (
          <Button
            testID={secondary.testID}
            tx={secondary.tx}
            style={$action}
            onPress={secondary.onPress}
          />
        ) : null}
        <Button
          testID={primary.testID}
          tx={primary.tx}
          preset="primary"
          style={$action}
          onPress={primary.onPress}
        />
      </View>
      {onRate && model.status === "finished" && !model.logged ? (
        <View onLayout={measure("ask")}>
          <RatingAskRow onOpen={onRate} />
        </View>
      ) : null}
      {sharing ? (
        <RecapShare
          model={model}
          onDone={(error) => {
            setSharing(false)
            setShareFailed(error !== undefined)
          }}
        />
      ) : null}
    </Sheet>
  )
}

function SeatLine({ model, player }: { model: GameSummaryModel; player: SummaryPlayer }) {
  const { theme, themed } = useAppTheme()
  const out = recapOut(model, player) !== undefined
  const detail = recapDetail(model, player)
  const life = formatNumber(player.life)
  return (
    <View
      style={themed($seat)}
      accessible
      role="listitem"
      accessibilityLabel={joinParts([player.name, detail, life])}
    >
      <MarkArt
        shape={player.shape ?? shapeForSeat(player.seat)}
        color={player.color}
        size={MARK_SIZE}
      />
      <Text size="sm" weight="medium" numberOfLines={1} style={$grow} text={player.name} />
      {detail ? (
        <Text size="xs" tone="dim" numberOfLines={1} style={$shrink} text={detail} />
      ) : null}
      {model.logged ? null : (
        <Text
          size="md"
          weight="bold"
          style={[themed($life), out ? { color: theme.colors.textDim } : undefined]}
          text={life}
        />
      )}
    </View>
  )
}

/** why: a match that just ended leads with its result, and a game inside one carries its score, so the card below stays about the last game. */
function summaryLines(game: LocalGame, model: GameSummaryModel) {
  const match = game.match
  const played = joinParts([
    model.recap?.finishTurn === undefined
      ? undefined
      : translate("play:summary.sheet.turns", { count: model.recap.finishTurn }),
    playedFor(model),
  ])
  if (!match) return { heading: recapReceipt(model).claim, meta: played }
  const score = matchScoreAfter(game)
  const scores = joinParts([
    ...game.players.map((player, seat) =>
      translate("board:match.playerScore", { name: player.name, wins: score.wins[seat] }),
    ),
    score.draws ? drawsLabel(score.draws) : undefined,
  ])
  if (!match.result)
    return {
      heading: recapReceipt(model).claim,
      meta: joinParts([
        translate("board:match.context", { number: match.gameNumber, score: scores }),
        played,
      ]),
    }
  const winners = game.players.filter((_, seat) => match.result?.outcomes[seat] === "win")
  return {
    heading: winners.length
      ? translate("play:summary.sheet.matchWon", {
          names: formatConjunction(winners.map(({ name }) => name)),
        })
      : translate("play:summary.sheet.matchDrawn"),
    meta: scores,
  }
}

const $grow: ViewStyle = { flex: 1, minWidth: 0 }
const $shrink: TextStyle = { flexShrink: 1 }
const $flipped = { transform: [{ rotate: "180deg" }] }
// why: in a row beside the chevron, a hosted iOS sheet lays the result out on one line at large text sizes and it runs off the edge.
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  justifyContent: "center",
  minHeight: 44,
  paddingEnd: 20 + spacing.sm,
})
const $chevron: ViewStyle = { position: "absolute", end: 0, top: 12 }
const $card: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.sm,
})
// why: with large text two actions no longer fit side by side, and one pushed past the edge can't be pressed.
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $action: ViewStyle = { flexGrow: 1, flexBasis: "auto", minHeight: 48 }
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
const $share: ThemedStyle<ViewStyle> = () => ({ alignSelf: "stretch", minHeight: 44 })
const $seat: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 40,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $life: ThemedStyle<TextStyle> = () => ({
  minWidth: 36,
  textAlign: textEnd,
  fontVariant: ["tabular-nums"],
})
