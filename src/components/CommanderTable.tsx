import { useId, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Platform, StyleSheet, View } from "react-native"
import Animated, { FadeIn, FadeOut } from "react-native-reanimated"
import Svg, { ClipPath, Defs, Path, Rect } from "react-native-svg"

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
  pointInTile,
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

  const closeLeft = !reader.close.right
  const closeTop = !reader.close.bottom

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
        {/* why: extend Close's hit area only toward the outer seat edges so it stays 44x44 on native and web without overlapping the notched tile's inner curve. */}
        <BoardPressable
          testID={`commander-table-close-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={translate("common:close")}
          onPress={onClose}
          style={({ pressed }) => [
            $closeHit,
            {
              left: closeLeft ? 0 : reader.close.x,
              top: closeTop ? 0 : reader.close.y,
              paddingLeft: closeLeft ? TABLE_PAD : 0,
              paddingRight: closeLeft ? 0 : TABLE_PAD,
              paddingTop: closeTop ? TABLE_PAD : 0,
              paddingBottom: closeTop ? 0 : TABLE_PAD,
            },
            pressed && { opacity: 0.72 },
          ]}
        >
          <View style={[$close, { backgroundColor: color }]}>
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
          </View>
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
        rotation={table.rotation}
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

/** why: split add/subtract at the tile's true vertical midpoint across its full width (inside `borderWidth` on bordered tiles) so no visible part of a notched tile becomes a dead zone — `pointInTile` rejects taps in the blank gap beside Close, and padding moves each chevron clear of the notch. */
function stepperHalfBoxes(
  tile: TableTile,
  rimWidth: number,
  chevronInset: number,
): readonly [ViewStyle, ViewStyle] {
  const notch = tile.notch
  if (!notch) {
    const innerHalf = Math.max(tile.height - 2 * rimWidth, 0) / 2
    return [
      { top: 0, bottom: innerHalf, left: 0, right: 0, paddingTop: chevronInset },
      { top: innerHalf, bottom: 0, left: 0, right: 0, paddingBottom: chevronInset },
    ]
  }
  const midY = tile.height / 2
  const clear = notchClearance(tile)
  const horizontalClear = !!(clear.paddingLeft || clear.paddingRight)
  const sidePad = (clearNotch: boolean): ViewStyle =>
    clearNotch
      ? notch.right
        ? { paddingLeft: rimWidth, paddingRight: notch.x + rimWidth }
        : { paddingLeft: notch.x + rimWidth, paddingRight: rimWidth }
      : { paddingLeft: rimWidth, paddingRight: rimWidth }
  return [
    {
      top: 0,
      bottom: midY,
      left: 0,
      right: 0,
      paddingTop: rimWidth + chevronInset,
      ...sidePad(!notch.bottom || horizontalClear),
    },
    {
      top: midY,
      bottom: 0,
      left: 0,
      right: 0,
      paddingBottom: rimWidth + chevronInset,
      ...sidePad(notch.bottom || horizontalClear),
    },
  ]
}

function unrotateWebPoint(
  pt: TablePoint,
  rotation: LifeCardContentRotation,
  width: number,
  height: number,
): TablePoint {
  if (rotation === 180) return { x: width - pt.x, y: height - pt.y }
  if (rotation === 90) return { x: pt.y, y: height - pt.x }
  if (rotation === -90) return { x: width - pt.y, y: pt.x }
  return pt
}

function pressPoint(
  event: unknown,
  rotation: LifeCardContentRotation,
  width: number,
  height: number,
): TablePoint | undefined {
  if (!event || typeof event !== "object" || !("nativeEvent" in event)) return undefined
  const native = (event as { nativeEvent?: Record<string, unknown> }).nativeEvent
  if (!native) return undefined
  if (native.type === "click" && native.detail === 0) return undefined
  if (native.pageX === -1 && native.pageY === -1) return undefined
  if (typeof native.offsetX === "number" && typeof native.offsetY === "number") {
    if (native.offsetX < 0 || native.offsetY < 0) return undefined
    return { x: native.offsetX, y: native.offsetY }
  }
  const changed = Array.isArray(native.changedTouches) ? native.changedTouches : undefined
  const touches = Array.isArray(native.touches) ? native.touches : undefined
  const touch =
    changed && changed.length > 0
      ? changed[changed.length - 1]
      : touches && touches.length > 0
        ? touches[0]
        : undefined
  const source = (touch && typeof touch === "object" ? touch : native) as Record<string, unknown>
  const x =
    typeof source.locationX === "number"
      ? source.locationX
      : typeof native.locationX === "number"
        ? native.locationX
        : undefined
  const y =
    typeof source.locationY === "number"
      ? source.locationY
      : typeof native.locationY === "number"
        ? native.locationY
        : undefined
  if (x === undefined || y === undefined || x < 0 || y < 0) return undefined
  // why: React Native Web's responder computes locationX/Y from getBoundingClientRect (post-rotation screen axes), whereas native RNGH reports unrotated view-local coordinates.
  return Platform.OS === "web" ? unrotateWebPoint({ x, y }, rotation, width, height) : { x, y }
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
  rotation = 0,
  fill,
  rim,
  rimWidth,
  testID,
  accessibilityLabel,
  stepper,
  children,
}: {
  tile: TableTile
  rotation?: LifeCardContentRotation
  fill: string
  rim: string
  rimWidth: number
  testID?: string
  accessibilityLabel?: string
  stepper?: TileStepper
  children: ReactNode
}) {
  const clipId = `tile-${useId().replace(/[^A-Za-z0-9]/g, "")}`
  const [pressedHalf, setPressedHalf] = useState<"add" | "subtract" | null>(null)
  const activeTint = pressedHalf === "subtract" && !stepper?.canSubtract ? null : pressedHalf
  const box = { left: tile.x, top: tile.y, width: tile.width, height: tile.height }
  const shape = tile.notch ? (
    <Svg
      pointerEvents="none"
      width={tile.width}
      height={tile.height}
      style={StyleSheet.absoluteFill}
    >
      {activeTint && stepper ? (
        <Defs>
          <ClipPath id={clipId}>
            <Path d={notchedTilePath(tile.width, tile.height, tile.notch, rimWidth)} />
          </ClipPath>
        </Defs>
      ) : null}
      <Path
        d={notchedTilePath(tile.width, tile.height, tile.notch, rimWidth / 2)}
        fill={fill}
        stroke={rim}
        strokeWidth={rimWidth}
      />
      {activeTint && stepper ? (
        <Rect
          x={0}
          y={activeTint === "add" ? 0 : tile.height / 2}
          width={tile.width}
          height={tile.height / 2}
          fill={stepper.pressTint}
          clipPath={`url(#${clipId})`}
        />
      ) : null}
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
  const [topBox, bottomBox] = stepper
    ? stepperHalfBoxes(tile, rimWidth, stepper.chevronInset)
    : [undefined, undefined]
  const chevronRatio = stepper && stepper.chevron > 0 ? stepper.chevronHeight / stepper.chevron : 0
  const notchStrip = tile.notch ? Math.max(tile.width - tile.notch.x - 2 * rimWidth, 0) : Infinity
  const topChevron =
    stepper && tile.notch && !tile.notch.bottom
      ? Math.min(stepper.chevron, notchStrip)
      : (stepper?.chevron ?? 0)
  const bottomChevron =
    stepper && tile.notch && tile.notch.bottom
      ? Math.min(stepper.chevron, notchStrip)
      : (stepper?.chevron ?? 0)
  const inTile = (event: unknown, topHalf: boolean) => {
    if (!tile.notch) return true
    const pt = pressPoint(event, rotation, tile.width, tile.height / 2)
    if (!pt) return true
    return pointInTile(tile, pt.x, pt.y + (topHalf ? 0 : tile.height / 2))
  }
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
        <>
          <BoardPressable
            testID={stepper.addTestID}
            accessibilityRole="button"
            accessibilityLabel={stepper.addLabel}
            onPress={(event) => {
              if (inTile(event, true)) stepper.onAdd()
            }}
            onPressIn={
              tile.notch
                ? (event) => {
                    if (inTile(event, true)) setPressedHalf("add")
                  }
                : undefined
            }
            onPressOut={
              tile.notch ? () => setPressedHalf((cur) => (cur === "add" ? null : cur)) : undefined
            }
            style={({ pressed }) => [
              $stepperHalf,
              $stepperTop,
              topBox,
              !tile.notch && pressed && { backgroundColor: stepper.pressTint },
            ]}
          >
            <Chevron
              direction="up"
              width={topChevron}
              height={topChevron * chevronRatio}
              color={stepper.ink}
            />
          </BoardPressable>
          <BoardPressable
            testID={stepper.subtractTestID}
            disabled={!stepper.canSubtract}
            accessibilityRole="button"
            accessibilityLabel={stepper.subtractLabel}
            onPress={(event) => {
              if (inTile(event, false)) stepper.onSubtract()
            }}
            onPressIn={
              tile.notch && stepper.canSubtract
                ? (event) => {
                    if (inTile(event, false)) setPressedHalf("subtract")
                  }
                : undefined
            }
            onPressOut={
              tile.notch
                ? () => setPressedHalf((cur) => (cur === "subtract" ? null : cur))
                : undefined
            }
            style={({ pressed }) => [
              $stepperHalf,
              $stepperBottom,
              bottomBox,
              !tile.notch &&
                pressed &&
                stepper.canSubtract && { backgroundColor: stepper.pressTint },
            ]}
          >
            <Chevron
              direction="down"
              width={bottomChevron}
              height={bottomChevron * chevronRatio}
              color={stepper.ink}
              disabled={!stepper.canSubtract}
            />
          </BoardPressable>
        </>
      ) : null}
      <View
        pointerEvents="none"
        aria-hidden={!!stepper}
        accessibilityElementsHidden={!!stepper}
        importantForAccessibility={stepper ? "no-hide-descendants" : "auto"}
        style={[$tileContent, inner]}
      >
        {children}
      </View>
    </View>
  )
}

const $fill: ViewStyle = { position: "absolute", top: 0, left: 0 }
const $clip: ViewStyle = { position: "absolute", overflow: "hidden", zIndex: 20 }
const $tile: ViewStyle = { position: "absolute" }
const $stepperHalf: ViewStyle = { position: "absolute", alignItems: "center" }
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
const $closeHit: ViewStyle = {
  position: "absolute",
  width: TABLE_CLOSE.size + TABLE_PAD,
  height: TABLE_CLOSE.size + TABLE_PAD,
}
const $close: ViewStyle = {
  width: TABLE_CLOSE.size,
  height: TABLE_CLOSE.size,
  borderRadius: TABLE_CLOSE.radius,
  alignItems: "center",
  justifyContent: "center",
}
