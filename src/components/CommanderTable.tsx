import type { ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import Animated, { FadeIn, FadeOut } from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { useSeatCommanders } from "@/features/decks/seatCommander"
import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import { clampedCommanderDelta } from "@/features/game/domain"
import type { CommanderBoardPlayer, CommanderSlot, PlayerId } from "@/features/game/types"
import { formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { accessibleForeground, contrastRatio } from "@/utils/colorContrast"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import type { CommanderBoardSeat } from "./commanderDamageLayout"
import { commanderDamageTier } from "./CommanderStrip"
import {
  clearOfClose,
  commanderTableCells,
  commanderTableReader,
  notchClearance,
  notchedTilePath,
  partnerHalves,
  TABLE_CLOSE,
  TABLE_PAD,
  TABLE_RADIUS,
  TILE_PAD_X,
  tileFace,
  type TableInsets,
  type TablePoint,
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
  /** why: the center of the seat's commander grid on its card, where the tap that opened the table landed. */
  grid: TablePoint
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

const OPEN_MS = 220
const RIM = 2
const STRONG_RIM = 4
const RIM_ALPHA = 0.75
const FILLED_COUNT_CONTRAST = 4.5
const CHEVRON_ALPHA = 0.75
const CHEVRON_DISABLED_ALPHA = 0.22
const PRESS_TINT_ALPHA = 0.14

/** why: the seat turns into a table of who has hit it: one cell per opponent, where they sit, read from the seat's own side. It stays on its seat; a cramped seat shrinks its cells instead. */
export function CommanderTable(props: CommanderTableProps) {
  const { seat, insets, grid, rotation, seatNumber, color, compact, seats, onClose } = props
  const reader = commanderTableReader({ card: seat, insets, rotation, grid })
  const cells = commanderTableCells({ seats, rotation, ...reader })
  const foreground = accessibleForeground(color)
  const motion = useReducedMotion() === false

  return (
    <Animated.View
      testID={`commander-table-${seatNumber}`}
      exiting={motion ? FadeOut.duration(140) : undefined}
      style={[
        $clip,
        {
          left: seat.x,
          top: seat.y,
          width: seat.width,
          height: seat.height,
          backgroundColor: color,
          borderRadius: seatCardRadius(compact),
        },
      ]}
    >
      <Animated.View
        accessibilityViewIsModal
        entering={motion ? FadeIn.duration(OPEN_MS) : undefined}
        style={[
          $fill,
          {
            width: reader.width,
            height: reader.height,
            left: reader.left,
            top: reader.top,
            transform: [{ rotate: `${rotation}deg` }],
          },
        ]}
      >
        {cells.map((cell) =>
          cell.playerId === props.ownerPlayerId ? (
            <OwnCell key={cell.playerId} cell={cell} close={reader.close} table={props} />
          ) : (
            <OpponentCell
              key={cell.playerId}
              cell={cell}
              close={reader.close}
              table={props}
              foreground={foreground}
            />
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
            { left: reader.close.x, top: reader.close.y, backgroundColor: color },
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
      </Animated.View>
    </Animated.View>
  )
}

function OwnCell({
  cell,
  close,
  table,
}: {
  cell: TableTile
  close: TableRect
  table: CommanderTableProps
}) {
  const tile = clearOfClose(cell, close)
  if (!tile) return null
  const fill = mixColorsInLinearLight(table.color, "#000000", 0.34)
  const ink = accessibleForeground(fill)
  const index = table.players.findIndex(({ id }) => id === cell.playerId)
  const face = tileFace(tile)
  return (
    <Tile tile={tile} fill={fill} rim="transparent" rimWidth={0}>
      <PlayerMark
        seatNumber={index + 1}
        shape={table.players[index]?.shape}
        color={ink}
        size={face.mark}
      />
      {face.named ? (
        <Text
          tx="board:commander.toYou"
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
}

function OpponentCell({
  cell,
  close,
  table,
  foreground,
}: {
  cell: TableTile
  close: TableRect
  table: CommanderTableProps
  foreground: string
}) {
  const from = cell.playerId
  const commanders = useSeatCommanders(table.deckOf?.(from))
  const index = table.players.findIndex(({ id }) => id === from)
  const player = table.players[index]
  if (!player) return null
  const partnerTotal = table.partner[from] ?? 0
  const split =
    !table.singleCommander && (commanders.length === 2 || !!player.partners || partnerTotal > 0)
  const tiles = (split ? partnerHalves(cell) : [cell]).flatMap(
    (half) => clearOfClose(half, close) ?? [],
  )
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
    const fill = filled ? foreground : player.color
    const ink = !filled
      ? accessibleForeground(player.color)
      : contrastRatio(player.color, foreground) >= FILLED_COUNT_CONTRAST
        ? player.color
        : accessibleForeground(foreground)
    const adjust = (delta: number) => {
      const step = clampedCommanderDelta(total, delta)
      if (step) table.onAdjust(from, commander, step)
    }
    const face = tileFace(tile, editable)
    const cellTestId = `commander-table-cell-${table.seatNumber}-${from}${tile.slot === 1 ? "-partner" : ""}`
    const totalLabel = translate("board:commander.totalFrom", { damage: total, name: label })
    return (
      <Tile
        key={tile.slot ?? 0}
        testID={cellTestId}
        tile={tile}
        fill={fill}
        rim={tier === "calm" ? overlayTint(foreground, RIM_ALPHA) : foreground}
        rimWidth={tier === "calm" ? RIM : STRONG_RIM}
        accessibilityLabel={editable ? undefined : totalLabel}
        stepper={
          editable
            ? {
                addTestID: `${cellTestId}-add`,
                subtractTestID: `${cellTestId}-subtract`,
                addLabel: formatList([
                  totalLabel,
                  translate("board:commander.tableAdd", { step: 1 }),
                ]),
                subtractLabel: formatList([
                  totalLabel,
                  translate("board:commander.tableSubtract", { step: 1 }),
                ]),
                canSubtract: clampedCommanderDelta(total, -1) !== 0,
                ink,
                pressTint: overlayTint(accessibleForeground(fill), PRESS_TINT_ALPHA),
                chevron: face.chevron,
                chevronHeight: face.chevronHeight,
                chevronInset: face.chevronInset,
                onAdd: () => adjust(1),
                onSubtract: () => adjust(-1),
              }
            : undefined
        }
      >
        {total === 0 ? (
          <PlayerMark seatNumber={index + 1} shape={player.shape} color={ink} size={face.mark} />
        ) : (
          <Text
            text={total}
            weight="bold"
            maxFontSizeMultiplier={1}
            style={[$count, { fontSize: face.digits, lineHeight: face.digits * 1.15, color: ink }]}
          />
        )}
        {face.named && (total > 0 || split) ? (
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

interface TileStepper {
  addTestID: string
  subtractTestID: string
  addLabel: string
  subtractLabel: string
  canSubtract: boolean
  ink: string
  pressTint: string
  chevron: number
  chevronHeight: number
  chevronInset: number
  onAdd: () => void
  onSubtract: () => void
}

function notchedInnerBox(tile: TableTile, rimWidth: number): ViewStyle {
  const clear = notchClearance(tile)
  return {
    left: (clear.paddingLeft ?? 0) + rimWidth,
    right: (clear.paddingRight ?? 0) + rimWidth,
    top: (clear.paddingTop ?? 0) + rimWidth,
    bottom: (clear.paddingBottom ?? 0) + rimWidth,
  }
}

function Chevron({
  direction,
  width,
  height,
  color,
  disabled,
}: {
  direction: "up" | "down"
  width: number
  height: number
  color: string
  disabled?: boolean
}) {
  if (width <= 0 || height <= 0) return null
  return (
    <Svg
      pointerEvents="none"
      width={width}
      height={height}
      viewBox="4 7 16 10"
      fill="none"
      stroke={color}
      strokeOpacity={disabled ? CHEVRON_DISABLED_ALPHA : CHEVRON_ALPHA}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Path d={direction === "up" ? TABLE_GLYPHS.chevronUp : TABLE_GLYPHS.chevronDown} />
    </Svg>
  )
}

/** why: a rounded cell, or for the tile under Close the notched outline drawn as a path, with its rim inside the edge. */
function Tile({
  tile,
  fill,
  rim,
  rimWidth,
  testID,
  accessibilityLabel,
  stepper,
  children,
}: {
  tile: TableTile
  fill: string
  rim: string
  rimWidth: number
  testID?: string
  accessibilityLabel?: string
  stepper?: TileStepper
  children: ReactNode
}) {
  const box = { left: tile.x, top: tile.y, width: tile.width, height: tile.height }
  const shape = tile.notch ? (
    <Svg
      pointerEvents="none"
      width={tile.width}
      height={tile.height}
      style={StyleSheet.absoluteFill}
    >
      <Path
        d={notchedTilePath(tile.width, tile.height, tile.notch, rimWidth / 2)}
        fill={fill}
        stroke={rim}
        strokeWidth={rimWidth}
      />
    </Svg>
  ) : null
  const look: ViewStyle = tile.notch
    ? {}
    : {
        backgroundColor: fill,
        borderColor: rim,
        borderWidth: rimWidth,
        borderRadius: TABLE_RADIUS,
        overflow: "hidden",
      }
  const inner = tile.notch ? notchedInnerBox(tile, rimWidth) : StyleSheet.absoluteFill
  return (
    <View
      testID={testID}
      accessible={!stepper && !!accessibilityLabel}
      accessibilityRole={!stepper && accessibilityLabel ? "text" : undefined}
      accessibilityLabel={!stepper ? accessibilityLabel : undefined}
      style={[$tile, box, look]}
    >
      {shape}
      {stepper ? (
        <View
          style={[
            $stepper,
            inner,
            tile.notch && { borderRadius: Math.max(TABLE_RADIUS - rimWidth, 0) },
          ]}
        >
          <BoardPressable
            testID={stepper.addTestID}
            accessibilityRole="button"
            accessibilityLabel={stepper.addLabel}
            onPress={stepper.onAdd}
            style={({ pressed }) => [
              $stepperHalf,
              $stepperTop,
              { paddingTop: stepper.chevronInset },
              pressed && { backgroundColor: stepper.pressTint },
            ]}
          >
            <Chevron
              direction="up"
              width={stepper.chevron}
              height={stepper.chevronHeight}
              color={stepper.ink}
            />
          </BoardPressable>
          <BoardPressable
            testID={stepper.subtractTestID}
            disabled={!stepper.canSubtract}
            accessibilityRole="button"
            accessibilityLabel={stepper.subtractLabel}
            onPress={stepper.onSubtract}
            style={({ pressed }) => [
              $stepperHalf,
              $stepperBottom,
              { paddingBottom: stepper.chevronInset },
              pressed && stepper.canSubtract && { backgroundColor: stepper.pressTint },
            ]}
          >
            <Chevron
              direction="down"
              width={stepper.chevron}
              height={stepper.chevronHeight}
              color={stepper.ink}
              disabled={!stepper.canSubtract}
            />
          </BoardPressable>
        </View>
      ) : null}
      <View pointerEvents="none" style={[$tileContent, inner]}>
        {children}
      </View>
    </View>
  )
}

const $fill: ViewStyle = { position: "absolute", top: 0, left: 0 }
const $clip: ViewStyle = { position: "absolute", overflow: "hidden", zIndex: 20 }
const $tile: ViewStyle = { position: "absolute" }
const $stepper: ViewStyle = { position: "absolute", flexDirection: "column", overflow: "hidden" }
const $stepperHalf: ViewStyle = { flex: 1, alignItems: "center" }
const $stepperTop: ViewStyle = { justifyContent: "flex-start" }
const $stepperBottom: ViewStyle = { justifyContent: "flex-end" }
const $tileContent: ViewStyle = {
  position: "absolute",
  alignItems: "center",
  justifyContent: "center",
  gap: 2,
  paddingHorizontal: TILE_PAD_X,
}
const $count: TextStyle = { fontVariant: ["tabular-nums"], textAlign: "center" }
const $name: TextStyle = { textAlign: "center", maxWidth: "100%" }
const $close: ViewStyle = {
  position: "absolute",
  width: TABLE_CLOSE.size,
  height: TABLE_CLOSE.size,
  borderRadius: TABLE_CLOSE.radius,
  alignItems: "center",
  justifyContent: "center",
}
