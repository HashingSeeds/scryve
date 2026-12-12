import { useState, type ReactNode } from "react"
import type { LayoutChangeEvent, TextStyle, ViewStyle } from "react-native"
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { Button } from "@/components/Button"
import { Icon } from "@/components/Icon"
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
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { canShareImage } from "@/utils/shareImage"

import { RecapCard, RecapShare } from "./GameRecap"
import type { GameSummaryModel, SummaryPlayer } from "./gameSummary"
import { playedFor, recapDetail, standings } from "./gameSummary"
import { recapReceipt } from "./recapReceipt"

export type FinishedGameAction = { tx: TxKeyPath; testID: string; onPress: () => void }

const CARD_MAX_WIDTH = 360
const SEAT_CARD_HEIGHT = 96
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
  const { height, fontScale } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  const [fixed, setFixed] = useState({ header: 0, extras: 0, actions: 0, ask: 0, seatRow: 0 })
  const measure = (part: keyof typeof fixed) => (event: LayoutChangeEvent) => {
    const partHeight = event.nativeEvent.layout.height
    setFixed((current) =>
      current[part] === partHeight ? current : { ...current, [part]: partHeight },
    )
  }
  // why: past half the screen a fitted sheet opens partway up (iOS medium, Android half expanded), which cuts off the actions, so the seats scroll instead; one row always shows, where landscape leaves no room.
  const seatsMaxHeight = Math.max(
    fixed.seatRow || SEAT_CARD_HEIGHT,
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
          <SeatGrid model={model} fontScale={fontScale} onFirstRowLayout={measure("seatRow")} />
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
        <RatingAskRow onOpen={onRate} onLayout={measure("ask")} />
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

function seatGridColumns(count: number, fontScale: number) {
  if (count <= 1) return 1
  if (fontScale >= 1.5) return 2
  if (count <= 4) return count
  if (count <= 8) return Math.ceil(count / 2)
  return 5
}

function seatCardTint(color: string, won: boolean, isDark: boolean) {
  const alpha = isDark ? (won ? "57" : "24") : won ? "38" : "1A"
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alpha}` : undefined
}

function seatCardTextColor(color: string, isDark: boolean) {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return color
  const shift = isDark
    ? (channel: number) => Math.round(channel + (255 - channel) * 0.45)
    : (channel: number) => Math.round(channel * 0.72)
  const r = shift(parseInt(color.slice(1, 3), 16))
  const g = shift(parseInt(color.slice(3, 5), 16))
  const b = shift(parseInt(color.slice(5, 7), 16))
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`
}

function SeatGrid({
  model,
  fontScale,
  onFirstRowLayout,
}: {
  model: GameSummaryModel
  fontScale: number
  onFirstRowLayout: (event: LayoutChangeEvent) => void
}) {
  const { themed } = useAppTheme()
  const players = standings(model)
  const columns = seatGridColumns(players.length, fontScale)
  const rows: SummaryPlayer[][] = []
  for (let i = 0; i < players.length; i += columns) {
    rows.push(players.slice(i, i + columns))
  }
  return (
    <View role="list" style={themed($seatGrid)}>
      {rows.map((row, rowIndex) => (
        <View
          key={row[0].id}
          testID="finished-game-seat-row"
          style={themed($seatRow)}
          onLayout={rowIndex === 0 ? onFirstRowLayout : undefined}
        >
          {row.map((player) => (
            <SeatCard key={player.id} model={model} player={player} />
          ))}
          {rowIndex === rows.length - 1 && row.length < columns
            ? Array.from({ length: columns - row.length }, (_, i) => (
                <View key={`spacer-${i}`} style={$seatSpacer} />
              ))
            : null}
        </View>
      ))}
    </View>
  )
}

function SeatCard({ model, player }: { model: GameSummaryModel; player: SummaryPlayer }) {
  const { theme, themed } = useAppTheme()
  const won = player.outcome === "win"
  const detail = recapDetail(model, player)
  const life = formatNumber(player.life)
  const tint = seatCardTint(player.color, won, theme.isDark)
  const textColor = seatCardTextColor(player.color, theme.isDark)
  return (
    <View
      testID={`finished-game-seat-${player.id}`}
      style={[themed($seatCard), { backgroundColor: tint ?? theme.colors.palette.neutral200 }]}
      accessible
      role="listitem"
      accessibilityLabel={joinParts([player.name, detail, life])}
    >
      <Text
        size="xs"
        weight="semiBold"
        numberOfLines={1}
        style={{ color: textColor }}
        text={player.name}
      />
      {model.logged ? null : (
        <Text
          size="xl"
          weight="bold"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[$life, { color: textColor }]}
          text={life}
        />
      )}
      <Text size="xxs" tone="dim" numberOfLines={1} text={detail ?? " "} />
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
const $seatGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
})
const $seatRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $seatCard: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minWidth: 0,
  borderRadius: spacing.xs,
  paddingHorizontal: spacing.xs,
  paddingVertical: spacing.xs,
  gap: spacing.xxxs,
})
const $seatSpacer: ViewStyle = { flex: 1, minWidth: 0 }
const $life: TextStyle = {
  fontVariant: ["tabular-nums"],
}
