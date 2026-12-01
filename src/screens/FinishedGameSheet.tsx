import { useEffect, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Pressable, View } from "react-native"

import { Button } from "@/components/Button"
import { $dialogActions, $dialogButton } from "@/components/DialogCard"
import { Icon } from "@/components/Icon"
import { MarkArt } from "@/components/PlayerMark"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { drawsLabel, matchScoreAfter } from "@/features/game/domain"
import type { LocalGame } from "@/features/game/types"
import type { TxKeyPath } from "@/i18n"
import { formatConjunction, formatNumber, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { scheduleStoreReview } from "@/utils/scheduleStoreReview"
import { canShareImage } from "@/utils/shareImage"

import { RecapCard, RecapShare } from "./GameRecap"
import type { GameSummaryModel, SummaryPlayer } from "./gameSummary"
import { playedFor, recapDetail, recapOut, standings } from "./gameSummary"
import { recapReceipt } from "./recapReceipt"
import { shapeForSeat } from "../../convex/lib/appearance"

export type FinishedGameAction = { tx: TxKeyPath; testID: string; onPress: () => void }

const CARD_MAX_WIDTH = 360
const MARK_SIZE = 14

export function FinishedGameSheet({
  visible,
  game,
  model,
  expanded,
  dismissible,
  primary,
  secondary,
  children,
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
  onExpandedChange: (expanded: boolean) => void
  onClose: () => void
  onDismissed: () => void
}) {
  const { theme, themed } = useAppTheme()
  const [cardWidth, setCardWidth] = useState(0)
  const [sharing, setSharing] = useState(false)
  const [shareFailed, setShareFailed] = useState(false)
  const reviewable = visible && model.status === "finished" && !model.logged
  useEffect(() => (reviewable ? scheduleStoreReview() : undefined), [reviewable])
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
        onPress={() => onExpandedChange(!expanded)}
      >
        <View style={$grow}>
          <Text preset="subheading" text={heading} />
          {meta ? <Text size="xs" tone="dim" text={meta} /> : null}
        </View>
        <Icon
          icon="chevronDown"
          size={20}
          color={theme.colors.textDim}
          style={expanded ? undefined : $flipped}
        />
      </Pressable>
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
      {children}
      <View style={themed($dialogActions)}>
        {secondary ? (
          <Button
            testID={secondary.testID}
            tx={secondary.tx}
            style={themed($dialogButton)}
            onPress={secondary.onPress}
          />
        ) : null}
        <Button
          testID={primary.testID}
          tx={primary.tx}
          preset="primary"
          style={themed($dialogButton)}
          onPress={primary.onPress}
        />
      </View>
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
      {detail ? <Text size="xs" tone="dim" numberOfLines={1} text={detail} /> : null}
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
const $flipped = { transform: [{ rotate: "180deg" }] }
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
})
const $card: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.sm,
})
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
  textAlign: "right",
  fontVariant: ["tabular-nums"],
})
