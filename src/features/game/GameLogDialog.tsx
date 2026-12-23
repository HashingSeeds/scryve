import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Platform, Pressable, View } from "react-native"

import { Button } from "@/components/Button"
import { TableGlyph } from "@/components/CounterChips"
import {
  $dialogActions,
  $dialogButton,
  DialogCard,
  type DialogOrigin,
} from "@/components/DialogCard"
import { List } from "@/components/List"
import { PlayerMark } from "@/components/PlayerMark"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { relativeTime } from "@/features/connected/connectedCopy"
import { isRTL } from "@/i18n"
import { formatSigned, joinParts, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import {
  counterLog,
  gameLog,
  mergedLog,
  rowPosition,
  withModeRows,
  withTurnDividers,
  type GameLogItem,
  type GameModeRow,
} from "./LifeLog"
import { tableItemLabel } from "./playSystems"
import { teamName } from "./teams"
import type { CounterLogEntry, GameEvent, GamePlayer, TurnLogEntry } from "./types"
import { customCounterNameOf } from "../../../convex/lib/table"
import type { TurnGroups } from "../../../convex/lib/turns"

// why: a glyph does not mirror, so the arrow from delta to result turns with the row.
const RESULT_ARROW = isRTL ? "←" : "→"

export function GameLogDialog({
  players,
  events,
  turns,
  groups,
  counters,
  sharedLife = false,
  modes,
  canUndo,
  undoLabel = translate("board:log.undoLast"),
  origin,
  onMore,
  positionOf,
  rollbackFloor = Infinity,
  onUndo,
  onGoBack,
  onClose,
}: {
  players: readonly Pick<GamePlayer, "id" | "name" | "life" | "color" | "shape">[]
  events: readonly GameEvent[]
  turns?: readonly TurnLogEntry[]
  groups?: TurnGroups
  counters?: readonly CounterLogEntry[]
  sharedLife?: boolean
  modes?: readonly GameModeRow[]
  canUndo: boolean
  undoLabel?: string
  origin?: DialogOrigin
  onMore?: () => void
  positionOf: (operationId: string) => number | undefined
  rollbackFloor?: number
  onUndo: () => void
  onGoBack?: (place: number, changes: number) => void
  onClose: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const rows = useMemo(
    () =>
      withTurnDividers(
        withModeRows(
          mergedLog(
            gameLog(players, events, sharedLife ? groups : undefined),
            counterLog(counters ?? []),
            positionOf,
          ),
          modes ?? [],
          positionOf,
        ),
        turns ?? [],
        positionOf,
      ),
    [players, events, turns, counters, groups, sharedLife, modes, positionOf],
  )
  const shownRows = useRef<number | undefined>(undefined)
  const readOn = useEffectEvent(() => {
    const before = shownRows.current
    shownRows.current = rows.length
    if (rows.length === 0 || rows.length === before) onMore?.()
  })
  useEffect(() => readOn(), [events, turns])
  const [openedAt] = useState(Date.now)
  const seats = useMemo(
    () =>
      new Map(players.map((player, index) => [player.id, { ...player, seatNumber: index + 1 }])),
    [players],
  )

  const placeOf = (item: GameLogItem) =>
    item.kind === "turn"
      ? (positionOf(item.operationId) ?? -Infinity)
      : rowPosition(item, positionOf)
  const goBackTo = (item: GameLogItem) => {
    const place = placeOf(item)
    if (!onGoBack || place <= rollbackFloor) return undefined
    return () => onGoBack(place, rows.filter((row) => placeOf(row) >= place).length)
  }

  function renderRow({ item }: { item: GameLogItem }) {
    const goBack = goBackTo(item)
    const press = {
      onPress: goBack,
      accessibilityHint: goBack ? translate("board:log.goBackHint") : undefined,
    }
    if (item.kind === "turn") {
      const holder = seats.get(item.playerId)
      const label = translate("board:turn.divider", {
        number: item.number,
        name: teamName(players, groups, item.playerId) ?? "",
      })
      return (
        <Pressable
          testID={`game-log-turn-${item.number}`}
          accessible
          accessibilityRole={goBack ? "button" : "header"}
          accessibilityLabel={label}
          {...press}
          style={(state) => [themed($turnRow), goBack && state.pressed && $pressed]}
        >
          {holder ? (
            <PlayerMark
              seatNumber={holder.seatNumber}
              color={holder.color}
              shape={holder.shape}
              size={TURN_MARK}
            />
          ) : null}
          <Text text={label} size="xxs" weight="semiBold" style={{ color: colors.textDim }} />
          <View style={[$rule, { backgroundColor: colors.separator }]} />
          <Text
            text={relativeTime(item.at, openedAt)}
            size="xxs"
            style={{ color: colors.textDim }}
          />
        </Pressable>
      )
    }
    if (item.kind === "mode") {
      const seat = seats.get(item.playerId)
      return (
        <View testID={`game-log-mode-${item.id}`} accessible style={themed($row)}>
          {seat ? (
            <PlayerMark
              seatNumber={seat.seatNumber}
              color={seat.color}
              shape={seat.shape}
              size={MARK}
            />
          ) : null}
          <View style={$lines}>
            <Text text={item.text} weight="medium" numberOfLines={2} />
            <Text
              text={relativeTime(item.at, openedAt)}
              size="xxs"
              style={{ color: colors.textDim }}
            />
          </View>
        </View>
      )
    }
    if (item.kind === "counter") {
      const seat = seats.get(item.playerId)
      const name = seat?.name ?? ""
      const custom = customCounterNameOf(item.counterId)
      const counter = custom ?? tableItemLabel({ id: item.counterId, label: item.counterId })
      const delta = formatSigned(item.delta)
      return (
        <Pressable
          testID={`game-log-counter-${item.id}`}
          accessible
          accessibilityRole={goBack ? "button" : undefined}
          {...press}
          accessibilityLabel={translate("board:log.counterRow", {
            name,
            counter,
            delta,
            value: item.value,
          })}
          style={(state) => [themed($row), goBack && state.pressed && $pressed]}
        >
          {seat ? (
            <PlayerMark
              seatNumber={seat.seatNumber}
              color={seat.color}
              shape={seat.shape}
              size={MARK}
            />
          ) : null}
          <View style={$lines}>
            <View style={themed($headline)}>
              <Text text={name} weight="medium" numberOfLines={1} style={$name} />
              <Text text={delta} weight="semiBold" style={[$number, { color: colors.text }]} />
              <Text text={RESULT_ARROW} style={{ color: colors.textDim }} />
              <Text text={item.value} weight="semiBold" style={$number} />
            </View>
            <View style={themed($detail)}>
              {custom === undefined ? (
                <TableGlyph id={item.counterId} size={COUNTER_GLYPH} color={colors.textDim} />
              ) : null}
              <Text
                text={joinParts([counter, relativeTime(item.at, openedAt)])}
                size="xxs"
                numberOfLines={1}
                style={[$shrink, { color: colors.textDim }]}
              />
            </View>
          </View>
        </Pressable>
      )
    }
    const seat = seats.get(item.playerId)
    const source = item.fromPlayerId ? seats.get(item.fromPlayerId) : undefined
    const name = (sharedLife ? teamName(players, groups, item.playerId) : seat?.name) ?? ""
    const head = sharedLife && !source ? seat : undefined
    const delta = formatSigned(item.delta)
    const when = relativeTime(item.at, openedAt)
    return (
      <Pressable
        testID={`game-log-row-${item.id}`}
        accessible
        accessibilityRole={goBack ? "button" : undefined}
        {...press}
        accessibilityLabel={
          source === undefined
            ? translate("board:log.row", { name, delta, life: item.life })
            : translate("board:log.commanderRow", {
                name,
                delta,
                from: source.name,
                life: item.life,
              })
        }
        style={(state) => [themed($row), goBack && state.pressed && $pressed]}
      >
        {seat ? (
          <PlayerMark
            seatNumber={seat.seatNumber}
            color={seat.color}
            shape={seat.shape}
            size={MARK}
          />
        ) : null}
        <View style={$lines}>
          <View style={themed($headline)}>
            <Text text={name} weight="medium" numberOfLines={1} style={$name} />
            <Text
              text={delta}
              weight="semiBold"
              style={[$number, { color: item.delta < 0 ? colors.error : colors.success }]}
            />
            <Text text={RESULT_ARROW} style={{ color: colors.textDim }} />
            <Text text={item.life} weight="semiBold" style={$number} />
          </View>
          <View style={themed($detail)}>
            {source ? (
              <>
                <PlayerMark
                  seatNumber={source.seatNumber}
                  color={source.color}
                  shape={source.shape}
                  insetSwordColor={colors.background}
                  size={SOURCE_MARK}
                />
                <Text
                  text={withTrailingSeparator(
                    translate("board:log.commanderFrom", { name: source.name }),
                  )}
                  size="xxs"
                  numberOfLines={1}
                  style={[$shrink, { color: colors.textDim }]}
                />
              </>
            ) : head ? (
              <Text
                text={withTrailingSeparator(translate("board:log.by", { name: head.name }))}
                size="xxs"
                numberOfLines={1}
                style={[$shrink, { color: colors.textDim }]}
              />
            ) : null}
            <Text text={when} size="xxs" numberOfLines={1} style={{ color: colors.textDim }} />
          </View>
        </View>
      </Pressable>
    )
  }

  return (
    <DialogCard
      visible
      onClose={onClose}
      // why: LegendList web measures items via getBoundingClientRect(), so a CSS scale entrance locks in shrunken row heights.
      origin={Platform.OS === "web" ? undefined : origin}
      backdropTestID="game-log-backdrop"
      backdropAccessibilityLabel={translate("board:log.close")}
      dialogTestID="game-log-dialog"
      accessibilityViewIsModal
      wide
    >
      <Text tx="board:menu.log" preset="subheading" />
      {rows.length === 0 ? (
        <Text tx="board:log.empty" style={{ color: colors.textDim }} />
      ) : (
        <List
          testID="game-log-list"
          data={rows}
          extraData={rollbackFloor}
          keyExtractor={(item) =>
            item.kind === "turn"
              ? `turn:${item.operationId}`
              : item.kind === "counter"
                ? `counter:${item.id}`
                : item.kind === "mode"
                  ? `mode:${item.id}`
                  : item.id
          }
          getItemType={(item) => ("kind" in item ? item.kind : "life")}
          estimatedItemSize={LOG_ROW_HEIGHT}
          renderItem={renderRow}
          onEndReached={onMore}
          style={[themed($sheetScroll), $logList]}
          contentContainerStyle={themed($sheetScrollContent)}
        />
      )}
      <View style={themed($dialogActions)}>
        <Button
          testID="game-log-undo"
          tx="common:undo"
          accessibilityLabel={undoLabel}
          disabled={!canUndo}
          style={themed($dialogButton)}
          onPress={onUndo}
        />
        <Button tx="common:done" style={themed($dialogButton)} onPress={onClose} />
      </View>
    </DialogCard>
  )
}

// why: the label shrinks to fit while the time beside it stays whole, so they are separate Texts.
const withTrailingSeparator = (label: string) => label + separator("common:separator").trimEnd()

const MARK = 32
const COUNTER_GLYPH = 12
const TURN_MARK = 14
const $turnRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 28,
})
const $rule: ViewStyle = { flex: 1, height: 1 }
const SOURCE_MARK = 18
const LOG_ROW_HEIGHT = 52
// why: DialogCard sizes to its content, so without a floor the list measures height 0 on first layout before LegendList sizes its content container.
const $logList: ViewStyle = { minHeight: LOG_ROW_HEIGHT }
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: LOG_ROW_HEIGHT,
})
const $lines: ViewStyle = { flex: 1 }
const $headline: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.sm,
})
const $name: TextStyle = { flex: 1 }
const $detail: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
const $shrink: TextStyle = { flexShrink: 1 }
const $pressed: ViewStyle = { opacity: 0.6 }
const $number: TextStyle = { minWidth: 32, textAlign: textEnd, fontVariant: ["tabular-nums"] }
