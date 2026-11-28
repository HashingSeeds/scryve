import { useEffect, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import Animated, {
  Easing,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { useSeatCommanders } from "@/features/decks/seatCommander"
import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import { clampedCommanderDelta } from "@/features/game/domain"
import type { CommanderBoardPlayer, CommanderSlot, PlayerId } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import { accessibleForeground, contrastRatio } from "@/utils/colorContrast"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import type { CommanderBoardSeat } from "./commanderDamageLayout"
import { commanderDamageTier } from "./CommanderStrip"
import {
  commanderTableCells,
  commanderTableFrame,
  notchClearance,
  notchedTilePath,
  partnerHalves,
  TABLE_CLOSE,
  TABLE_PAD,
  TABLE_RADIUS,
  type TableInsets,
  type TableRect,
  type TableTile,
} from "./commanderTableLayout"
import { mixColorsInLinearLight } from "./GameMenuButtonShape"
import { overlayTint } from "./LifeControls"
import { seatCardRadius, type LifeCardContentRotation } from "./playerCardTypes"
import { PlayerMark } from "./PlayerMark"
import { TABLE_GLYPHS } from "./tableGlyphs"
import { Text } from "./Text"

export interface CommanderTableProps {
  seat: TableRect
  insets?: TableInsets
  safe: TableRect
  rotation: LifeCardContentRotation
  seatNumber: number
  color: string
  compact?: boolean
  ownerPlayerId: PlayerId
  players: readonly CommanderBoardPlayer[]
  seats: readonly CommanderBoardSeat[]
  /** why: each opponent's total from their first commander and from their partner. */
  first: Record<PlayerId, number>
  partner: Record<PlayerId, number>
  lethal: number
  singleCommander?: boolean
  deckOf?: (playerId: PlayerId) => SeatDeck | undefined
  /** why: a connected game takes a correction only from a device that may write for the attacking seat; the rest read only. */
  canAdjust: (from: PlayerId) => boolean
  onAdjust: (from: PlayerId, commander: CommanderSlot | undefined, delta: number) => void
  onClose: () => void
}

const OPEN = { duration: 220, easing: Easing.out(Easing.cubic) } as const
// why: hold to take one off, quicker than the system's half second so a correction doesn't feel stuck.
const HOLD_MS = 350
const RIM = 2
const STRONG_RIM = 4
const RIM_ALPHA = 0.75
const FILLED_COUNT_CONTRAST = 4.5

/** why: the seat turns into a table of who has hit it: one cell per opponent, where they sit, read from the seat's own side. A cramped seat stretches out from itself until every cell is big enough to tap. */
export function CommanderTable(props: CommanderTableProps) {
  const { seat, insets, safe, rotation, seatNumber, color, compact, seats, onClose } = props
  const { rect, inset } = commanderTableFrame({ seat, insets, safe, rotation, seats })
  const inner = {
    width: rect.width - inset.left - inset.right,
    height: rect.height - inset.top - inset.bottom,
  }
  const sideways = Math.abs(rotation) === 90
  const reader = sideways
    ? { width: inner.height, height: inner.width }
    : { width: inner.width, height: inner.height }
  const cells = commanderTableCells({ seats, rotation, ...reader })
  const foreground = accessibleForeground(color)
  const radius = seatCardRadius(compact)
  const motion = useReducedMotion() === false
  const progress = useSharedValue(motion ? 0 : 1)
  useEffect(() => {
    if (motion) progress.value = withTiming(1, OPEN)
  }, [motion, progress])
  const clipStyle = useAnimatedStyle(() => {
    const at = (from: number, to: number) => from + (to - from) * progress.value
    const x = at(seat.x, rect.x)
    const y = at(seat.y, rect.y)
    return {
      left: x,
      top: y,
      width: at(seat.x + seat.width, rect.x + rect.width) - x,
      height: at(seat.y + seat.height, rect.y + rect.height) - y,
    }
  })
  // why: the cells stay put on the board while the clip grows around them, so they're revealed rather than dragged.
  const holdStyle = useAnimatedStyle(() => ({
    left: (rect.x - seat.x) * (1 - progress.value),
    top: (rect.y - seat.y) * (1 - progress.value),
    opacity: progress.value,
  }))

  return (
    <Animated.View
      testID={`commander-table-${seatNumber}`}
      exiting={motion ? FadeOut.duration(140) : undefined}
      style={[$clip, { backgroundColor: color, borderRadius: radius }, clipStyle]}
    >
      <Animated.View style={[$fill, { width: rect.width, height: rect.height }, holdStyle]}>
        <View
          accessibilityViewIsModal
          style={[
            $fill,
            {
              width: reader.width,
              height: reader.height,
              left: inset.left + (inner.width - reader.width) / 2,
              top: inset.top + (inner.height - reader.height) / 2,
              transform: [{ rotate: `${rotation}deg` }],
            },
          ]}
        >
          {cells.map((cell) =>
            cell.playerId === props.ownerPlayerId ? (
              <OwnCell key={cell.playerId} cell={cell} table={props} />
            ) : (
              <OpponentCell key={cell.playerId} cell={cell} table={props} foreground={foreground} />
            ),
          )}
          <BoardPressable
            testID={`commander-table-close-${seatNumber}`}
            accessibilityRole="button"
            accessibilityLabel={translate("common:close")}
            hitSlop={TABLE_PAD}
            onPress={onClose}
            style={({ pressed }) => [
              $close,
              { left: reader.width - TABLE_PAD - TABLE_CLOSE.size, backgroundColor: color },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Svg
              width={17}
              height={17}
              viewBox="0 0 24 24"
              fill="none"
              stroke={foreground}
              strokeWidth={2.2}
              strokeLinecap="round"
            >
              <Path d={TABLE_GLYPHS.close} />
            </Svg>
          </BoardPressable>
        </View>
      </Animated.View>
    </Animated.View>
  )
}

function OwnCell({ cell, table }: { cell: TableTile; table: CommanderTableProps }) {
  const fill = mixColorsInLinearLight(table.color, "#000000", 0.34)
  const ink = accessibleForeground(fill)
  const index = table.players.findIndex(({ id }) => id === cell.playerId)
  return (
    <Tile tile={cell} fill={fill} rim="transparent" rimWidth={0}>
      <PlayerMark
        seatNumber={index + 1}
        shape={table.players[index]?.shape}
        color={ink}
        size={40}
      />
      <Text
        tx="board:commander.toYou"
        size="xs"
        weight="medium"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={[$name, { color: ink }]}
      />
    </Tile>
  )
}

function OpponentCell({
  cell,
  table,
  foreground,
}: {
  cell: TableTile
  table: CommanderTableProps
  foreground: string
}) {
  const from = cell.playerId
  const commanders = useSeatCommanders(table.deckOf?.(from))
  const index = table.players.findIndex(({ id }) => id === from)
  const player = table.players[index]
  if (!player) return null
  const partnerTotal = table.partner[from] ?? 0
  const split = !table.singleCommander && (commanders.length === 2 || partnerTotal > 0)
  const tiles = split ? partnerHalves(cell) : [cell]
  const editable = table.canAdjust(from)
  return tiles.map((tile) => {
    const commander: CommanderSlot | undefined = tile.slot === 1 ? 1 : undefined
    const total = (tile.slot === 1 ? partnerTotal : table.first[from]) ?? 0
    const label = split
      ? (commanders[tile.slot ?? 0]?.name ??
        translate(tile.slot === 1 ? "board:commander.unnamedPartner" : "board:commander.unnamed"))
      : player.name
    const tier = commanderDamageTier(total, table.lethal)
    const filled = tier === "nearLethal"
    const ink = !filled
      ? accessibleForeground(player.color)
      : contrastRatio(player.color, foreground) >= FILLED_COUNT_CONTRAST
        ? player.color
        : accessibleForeground(foreground)
    const adjust = (delta: number) => {
      const step = clampedCommanderDelta(total, delta)
      if (step) table.onAdjust(from, commander, step)
    }
    const digits = Math.min(tile.width * 0.3, tile.height * 0.42, 56)
    return (
      <Tile
        key={tile.slot ?? 0}
        testID={`commander-table-cell-${table.seatNumber}-${from}${tile.slot === 1 ? "-partner" : ""}`}
        tile={tile}
        fill={filled ? foreground : player.color}
        rim={tier === "calm" ? overlayTint(foreground, RIM_ALPHA) : foreground}
        rimWidth={tier === "calm" ? RIM : STRONG_RIM}
        accessibilityLabel={translate("board:commander.totalFrom", { damage: total, name: label })}
        onPress={editable ? () => adjust(1) : undefined}
        onLongPress={editable ? () => adjust(-1) : undefined}
      >
        {total === 0 ? (
          <PlayerMark seatNumber={index + 1} shape={player.shape} color={ink} size={40} />
        ) : (
          <Text
            text={total}
            weight="bold"
            maxFontSizeMultiplier={1}
            style={[$count, { fontSize: digits, lineHeight: digits * 1.15, color: ink }]}
          />
        )}
        {total > 0 || split ? (
          <Text
            text={label}
            size="xs"
            weight="medium"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={[$name, { color: ink }]}
          />
        ) : null}
      </Tile>
    )
  })
}

/** why: a rounded cell, or for the corner tile the notched outline drawn as a path, with its rim inside the edge. */
function Tile({
  tile,
  fill,
  rim,
  rimWidth,
  testID,
  accessibilityLabel,
  onPress,
  onLongPress,
  children,
}: {
  tile: TableTile
  fill: string
  rim: string
  rimWidth: number
  testID?: string
  accessibilityLabel?: string
  onPress?: () => void
  onLongPress?: () => void
  children: ReactNode
}) {
  const box = { left: tile.x, top: tile.y, width: tile.width, height: tile.height }
  const shape = tile.notched ? (
    <Svg width={tile.width} height={tile.height} style={StyleSheet.absoluteFill}>
      <Path
        d={notchedTilePath(tile.width, tile.height, rimWidth / 2)}
        fill={fill}
        stroke={rim}
        strokeWidth={rimWidth}
      />
    </Svg>
  ) : null
  const look: ViewStyle = tile.notched
    ? {}
    : { backgroundColor: fill, borderColor: rim, borderWidth: rimWidth, borderRadius: TABLE_RADIUS }
  return (
    <BoardPressable
      testID={testID}
      disabled={!onPress}
      accessible
      accessibilityRole={onPress ? "adjustable" : "text"}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={onPress ? translate("board:commander.tableHint", { step: 1 }) : undefined}
      accessibilityActions={
        onPress
          ? [
              { name: "increment", label: translate("board:commander.tableAdd", { step: 1 }) },
              { name: "decrement", label: translate("board:commander.tableSubtract", { step: 1 }) },
            ]
          : undefined
      }
      onAccessibilityAction={({ nativeEvent }) =>
        nativeEvent.actionName === "decrement" ? onLongPress?.() : onPress?.()
      }
      delayLongPress={HOLD_MS}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [$tile, box, look, notchClearance(tile), pressed && { opacity: 0.8 }]}
    >
      {shape}
      {children}
    </BoardPressable>
  )
}

const $fill: ViewStyle = { position: "absolute", top: 0, left: 0 }
const $clip: ViewStyle = { position: "absolute", overflow: "hidden", zIndex: 20 }
const $tile: ViewStyle = {
  position: "absolute",
  alignItems: "center",
  justifyContent: "center",
  gap: 2,
  paddingHorizontal: 6,
}
const $count: TextStyle = { fontVariant: ["tabular-nums"], textAlign: "center" }
const $name: TextStyle = { textAlign: "center", maxWidth: "100%" }
const $close: ViewStyle = {
  position: "absolute",
  top: TABLE_PAD,
  width: TABLE_CLOSE.size,
  height: TABLE_CLOSE.size,
  borderRadius: TABLE_CLOSE.radius,
  alignItems: "center",
  justifyContent: "center",
}
