import { memo, useEffect, useRef, useState, type ReactNode } from "react"
import type { LayoutRectangle, StyleProp, TextStyle, ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated"

import type { CommanderBoardPlayer, PlayerId } from "@/features/game/types"
import { formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground, contrastRatio } from "@/utils/colorContrast"
import { structurallyEqual } from "@/utils/structurallyEqual"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import type { CommanderBoardSeat } from "./commanderDamageLayout"
import { flingKey, useFlingAnchors, useLandedValue } from "./CommanderFling"
import { overlayTint } from "./LifeControls"
import {
  type LifeCardEdge,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
} from "./playerCardTypes"
import { PlayerMark } from "./PlayerMark"
import { seatIdentityMetrics } from "./SeatIdentity"
import { Text } from "./Text"

// why: on a 4-player phone seat the grid still ends short of the − at the middle of its end.
const CELL_SIZE = 26
const COMPACT_CELL_SIZE = 22

export interface CommanderStripProps {
  seatNumber: number
  identity: string
  ownerPlayerId: PlayerId
  players: readonly CommanderBoardPlayer[]
  seats: readonly CommanderBoardSeat[]
  incoming: Record<PlayerId, number>
  /** why: each partner's total for an attacker whose partners have both dealt damage here, since lethal counts per commander. */
  split?: Record<PlayerId, readonly number[]>
  lethal: number
  foreground: string
  contentRotation: LifeCardContentRotation
  contentInsets?: LifeCardContentInsets
  compact?: boolean
  /** why: the grid sits on the seat's foot edge, below its life, centered unless a team zone's shared row places it `from` along that edge. */
  from?: number
  /** why: how far the grid's cells sit in from the foot edge, so a seat can rest them on its foot row's bottom. */
  lift?: number
  onBoundsChange?: (bounds: LayoutRectangle) => void
  /** why: the Watch board draws the grid at its screen's scale and places it in its tile itself, outside any seat corner. */
  standalone?: { cell: number }
  /** why: tapping the grid opens the seat's commander damage table. The table puts its Close on `center`, the grid's center on the card. */
  /** why: a planted sword's controls sit right beside the grid, so the grid gives up the extra touch room that would cover their ×. */
  crowded?: boolean
  onPress?: (center: { x: number; y: number }) => void
}

export function commanderDamageDealers(
  players: readonly CommanderBoardPlayer[],
  ownerPlayerId: PlayerId,
  incoming: Record<PlayerId, number>,
) {
  return players.filter(({ id }) => id !== ownerPlayerId && (incoming[id] ?? 0) > 0)
}

export function chipTotals(total: number, split?: readonly number[]) {
  const dealt = split?.filter((amount) => amount > 0) ?? []
  return dealt.length > 1 ? dealt : [total]
}

export type CommanderDamageTier = "calm" | "significant" | "nearLethal"

/** why: one attacker's total reads on its cell alone, a solid rim from half of lethal and a filled cell within five of it, both in the seat's own ink so they read on every seat color and a crowded grid gains no extra marks. */
export function commanderDamageTier(total: number, lethal: number): CommanderDamageTier {
  if (total >= lethal - NEAR_LETHAL_MARGIN) return "nearLethal"
  if (total >= Math.ceil(lethal / 2)) return "significant"
  return "calm"
}

/** why: the grid mirrors the board, one square per seat, from the first turn. A seat that hasn't dealt damage here shows its mark, faint, until its first hit puts a number in its place; partners that have both dealt damage share their square, cut across. */
export const CommanderStrip = memo(function CommanderStrip({
  seatNumber,
  identity,
  ownerPlayerId,
  players,
  seats,
  incoming: liveIncoming,
  split: liveSplit,
  lethal,
  foreground,
  contentRotation,
  contentInsets,
  compact,
  from,
  lift,
  onBoundsChange,
  standalone,
  crowded,
  onPress,
}: CommanderStripProps) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const [stripBounds, setStripBounds] = useState<LayoutRectangle | null>(null)
  const [gridBounds, setGridBounds] = useState<LayoutRectangle | null>(null)
  useEffect(() => {
    if (!stripBounds || !onBoundsChange) return
    if (from !== undefined) {
      onBoundsChange(stripBounds)
    } else if (gridBounds) {
      onBoundsChange({
        x: stripBounds.x + (stripBounds.width - gridBounds.width) / 2,
        y: stripBounds.y + (stripBounds.height - gridBounds.height) / 2,
        width: gridBounds.width,
        height: gridBounds.height,
      })
    }
  }, [stripBounds, gridBounds, from, onBoundsChange])
  const anchors = useFlingAnchors()
  const incoming = useLandedValue(ownerPlayerId, liveIncoming)
  const split = useLandedValue(ownerPlayerId, liveSplit)
  const cell = standalone?.cell ?? (compact ? COMPACT_CELL_SIZE : CELL_SIZE)
  const scale = standalone ? standalone.cell / CELL_SIZE : 1
  const pad = spacing.xxs * scale
  const gap = standalone && { gap: spacing.xxxs * scale }
  // why: the Watch board's last row starts at the left, so its grid's does too.
  const rowStart = standalone && { justifyContent: "flex-start" as const }
  const turned: ViewStyle = { transform: [{ rotate: `${contentRotation}deg` }] }
  const dealt = commanderDamageDealers(players, ownerPlayerId, incoming)
  const boardRows = Array.from(new Set(seats.map(({ row }) => row)))
    .sort((a, b) => a - b)
    .map((row) => seats.filter((seat) => seat.row === row).sort((a, b) => a.column - b.column))
  const placed = standalone
    ? undefined
    : [
        themed($strip),
        footEdge(
          FOOT[contentRotation],
          seatIdentityMetrics(compact).edge - pad,
          contentInsets,
          from,
          lift === undefined ? undefined : lift - pad,
        ),
        from === undefined && $centered,
      ]
  // why: with `from`, the strip hugs the grid; without it, the strip centers it. Either way the strip's own center is the grid's center, avoiding RNGH's GestureDetector which zeroes its child's layout origin on native.
  const center = stripBounds
    ? {
        x: stripBounds.x + stripBounds.width / 2,
        y: stripBounds.y + stripBounds.height / 2,
      }
    : undefined
  const chips = (playerId: PlayerId) => chipTotals(incoming[playerId] ?? 0, split?.[playerId])
  const sources = dealt.length
    ? formatList(
        dealt.flatMap((player) =>
          chips(player.id).map((amount, index) =>
            translate(
              index > 0 ? "board:commander.amountFromPartner" : "board:commander.amountFrom",
              {
                amount,
                name: player.name,
              },
            ),
          ),
        ),
      )
    : translate("board:commander.none")
  const radius = Math.round(cell * CELL_RADIUS)

  return (
    <Animated.View
      testID={`commander-strip-seat-${seatNumber}`}
      onLayout={({ nativeEvent: { layout } }) =>
        setStripBounds((current) =>
          current?.x === layout.x &&
          current.y === layout.y &&
          current.width === layout.width &&
          current.height === layout.height
            ? current
            : layout,
        )
      }
      pointerEvents={onPress ? "box-none" : "none"}
      style={placed}
    >
      <BoardPressable
        testID={`commander-grid-seat-${seatNumber}`}
        disabled={!onPress}
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityLabel={translate("board:counters.seatItem", { identity, label: sources })}
        accessibilityHint={onPress ? translate("board:commander.openTable") : undefined}
        hitSlop={crowded ? 0 : GRID_SLOP}
        onLayout={
          from === undefined && onBoundsChange
            ? ({ nativeEvent: { layout } }) =>
                setGridBounds((current) =>
                  current?.width === layout.width && current.height === layout.height
                    ? current
                    : layout,
                )
            : undefined
        }
        onPress={onPress && center && (() => onPress(center))}
      >
        <View
          testID={`commander-map-seat-${seatNumber}`}
          style={[themed($map), { padding: pad }, gap]}
        >
          {boardRows.map((row, rowIndex) => (
            <View
              key={rowIndex}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[themed($mapRow), gap, rowStart]}
            >
              {row.map(({ playerId }) => {
                const playerIndex = players.findIndex(({ id }) => id === playerId)
                const player = players[playerIndex]
                if (!player) return null
                const size = { width: cell, height: cell }
                if (playerId === ownerPlayerId)
                  return (
                    <View
                      key={playerId}
                      testID={`commander-own-seat-${seatNumber}`}
                      style={[$cell, size, { opacity: OWN_OPACITY }]}
                    >
                      <PlayerMark
                        seatNumber={playerIndex + 1}
                        shape={player.shape}
                        color={foreground}
                        rotation={contentRotation}
                        size={Math.round(cell * OWN_MARK_SCALE)}
                      />
                    </View>
                  )
                const totals = chips(playerId)
                const partners = totals.length > 1
                const half = partners ? (cell - HALF_GAP * scale) / 2 : cell
                const halves = totals.map((total, index) => {
                  const partner = index > 0
                  const tier = commanderDamageTier(total, lethal)
                  const filled = tier === "nearLethal"
                  const rim = (tier === "calm" ? 1 : RIM_WIDTH) * scale
                  const count = StyleSheet.flatten([
                    themed(compact ? $compactCount : $count),
                    partners && (compact ? $compactPartnerCount : $partnerCount),
                    total > 99 && (compact ? $compactThreeDigits : $threeDigits),
                  ])
                  const ends = partners
                    ? partner
                      ? { borderBottomLeftRadius: radius, borderBottomRightRadius: radius }
                      : { borderTopLeftRadius: radius, borderTopRightRadius: radius }
                    : { borderRadius: radius }
                  return (
                    <View
                      key={index}
                      testID={`commander-pip-seat-${seatNumber}-${playerId}${partner ? "-partner" : ""}`}
                      style={[
                        $half,
                        ends,
                        {
                          height: half,
                          borderWidth: rim,
                          borderColor:
                            tier === "calm" ? overlayTint(foreground, RIM_ALPHA) : foreground,
                          backgroundColor: filled ? foreground : player.color,
                        },
                        partners && (partner ? $cutTop : $cutBottom),
                      ]}
                    >
                      {total === 0 ? (
                        <PlayerMark
                          seatNumber={playerIndex + 1}
                          shape={player.shape}
                          color={accessibleForeground(player.color)}
                          size={Math.round(cell * EMPTY_MARK_SCALE)}
                        />
                      ) : (
                        <Text
                          text={total}
                          weight="bold"
                          maxFontSizeMultiplier={1}
                          style={[
                            count,
                            standalone && {
                              fontSize: (count.fontSize ?? 0) * scale,
                              lineHeight: (count.lineHeight ?? 0) * scale,
                            },
                            {
                              color: !filled
                                ? accessibleForeground(player.color)
                                : contrastRatio(player.color, foreground) >= FILLED_COUNT_CONTRAST
                                  ? player.color
                                  : accessibleForeground(foreground),
                            },
                          ]}
                        />
                      )}
                    </View>
                  )
                })
                const square = (
                  <View style={[size, partners && { gap: HALF_GAP * scale }, turned]}>
                    {halves}
                  </View>
                )
                return (
                  <Pop
                    key={playerId}
                    testID={`commander-cell-seat-${seatNumber}-${playerId}`}
                    value={totals.reduce((sum, total) => sum + total, 0)}
                    anchor={anchors?.(flingKey.cell(ownerPlayerId, playerId))}
                    style={[size, totals[0] === 0 ? $empty : $dealt]}
                  >
                    {square}
                  </Pop>
                )
              })}
            </View>
          ))}
        </View>
      </BoardPressable>
    </Animated.View>
  )
}, structurallyEqual)

// why: a total that rises pops, so a hit just labeled lands where the eye is.
function Pop({
  value,
  children,
  testID,
  style,
  anchor,
}: {
  value: number
  children: ReactNode
  testID?: string
  style?: StyleProp<ViewStyle>
  anchor?: (node: View | null) => void
}) {
  const reducedMotion = useReducedMotion()
  const scale = useSharedValue(1)
  const previous = useRef(value)
  useEffect(() => {
    const before = previous.current
    previous.current = value
    if (value <= before || reducedMotion !== false) return
    scale.value = withSequence(withTiming(1.35, { duration: 90 }), withTiming(1, { duration: 200 }))
  }, [reducedMotion, scale, value])
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Animated.View ref={anchor} testID={testID} style={[style, popStyle]}>
      {children}
    </Animated.View>
  )
}

/** why: the foot edge the grid sits on, the side its run starts from, and the side that ends it, in the card's own edges for each turn of its content. */
const FOOT = {
  0: ["bottom", "left", "right"],
  180: ["top", "right", "left"],
  90: ["left", "top", "bottom"],
  [-90]: ["right", "bottom", "top"],
} as const satisfies Record<
  LifeCardContentRotation,
  readonly [LifeCardEdge, LifeCardEdge, LifeCardEdge]
>

function footEdge(
  [edge, side, end]: readonly [LifeCardEdge, LifeCardEdge, LifeCardEdge],
  gap: number,
  insets: LifeCardContentInsets | undefined,
  from: number | undefined,
  lift: number | undefined,
): Partial<Record<LifeCardEdge, number>> {
  return {
    [edge]: lift ?? gap + (insets?.[edge] ?? 0),
    [side]: from ?? gap + (insets?.[side] ?? 0),
    ...(from === undefined ? { [end]: gap + (insets?.[end] ?? 0) } : null),
  }
}

const $strip: ThemedStyle<ViewStyle> = () => ({
  position: "absolute",
  zIndex: 10,
  alignItems: "center",
})

const $map: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxxs,
})

const $mapRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  justifyContent: "center",
  gap: spacing.xxxs,
})

const $cell: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $half: ViewStyle = { alignItems: "center", justifyContent: "center", overflow: "hidden" }
// why: a partner half has no rim along the cut, so the pair reads as one square.
const $cutTop: ViewStyle = { borderTopWidth: 0 }
const $cutBottom: ViewStyle = { borderBottomWidth: 0 }

const $count: ThemedStyle<TextStyle> = () => ({
  fontSize: 15,
  lineHeight: 19,
  fontVariant: ["tabular-nums"],
})

const $compactCount: ThemedStyle<TextStyle> = () => ({
  fontSize: 12,
  lineHeight: 15,
  fontVariant: ["tabular-nums"],
})

const $partnerCount: TextStyle = { fontSize: 11, lineHeight: 12 }
const $compactPartnerCount: TextStyle = { fontSize: 9, lineHeight: 10 }
const $threeDigits: TextStyle = { fontSize: 11 }
const $compactThreeDigits: TextStyle = { fontSize: 9 }

// why: rounded squares, not discs, so a partner pair can share one cut across.
const CELL_RADIUS = 0.27
const HALF_GAP = 1
const RIM_WIDTH = 2.5
// why: lowest rim that keeps 3:1 against every seat color.
const RIM_ALPHA = 0.75
// why: the own cell keeps the mark's muted look.
const OWN_OPACITY = 0.72
// why: a mark's art fills about 55% of its box, so the box outgrows the cell for the art to match the squares beside it.
const OWN_MARK_SCALE = 1.5
const NEAR_LETHAL_MARGIN = 5
const FILLED_COUNT_CONTRAST = 4.5
// why: before a seat's first hit its square holds its mark, faint, so the grid reads as the table without competing with real totals.
const EMPTY_OPACITY = 0.4
const EMPTY_MARK_SCALE = 1.1
const GRID_SLOP = 8
const $centered: ViewStyle = { justifyContent: "center" }
const $empty: ViewStyle = { opacity: EMPTY_OPACITY }
const $dealt: ViewStyle = { opacity: 1 }
