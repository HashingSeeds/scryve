import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react"
import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { useWindowDimensions, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { PHONE_HINT_FOLD_MS, type PhoneHint } from "@/features/game/usePhoneHint"
import { translate } from "@/i18n/translate"
import { radius } from "@/theme/radius"
import { useElapsedSince } from "@/utils/useElapsedSince"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { HANDOFF_MS, NAME_OUT_MS } from "./playerCardTypes"
import { MARK_ART_BOUNDS, MARK_VIEW_BOX, PlayerMark } from "./PlayerMark"
import { TABLE_GLYPHS } from "./tableGlyphs"
import { $sizeStyles, Text, type TextProps } from "./Text"
import { shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

// why: the mark, dice bag, and calculator all draw `icon` tall, so a seat's bottom row reads as one band.
const SEAT_IDENTITY = {
  regular: { icon: 32, name: "md", gap: 8, edge: 16 },
  compact: { icon: 24, name: "sm", gap: 6, edge: 12 },
} as const satisfies Record<
  string,
  { icon: number; name: TextProps["size"]; gap: number; edge: number }
>

export function seatIdentityMetrics(compact?: boolean) {
  return compact ? SEAT_IDENTITY.compact : SEAT_IDENTITY.regular
}

const NAME_MAX_SCALE = 1.3
const PILL_PAD_Y = 4

/** why: the identity row is laid out this tall, centered on the mark. A row only as tall as the mark squeezes the name pill's text box, and iOS cuts off the name's descenders. */
export function seatIdentityRowHeight(compact: boolean | undefined, fontScale: number) {
  const { icon, name } = seatIdentityMetrics(compact)
  const line = Math.ceil($sizeStyles[name].lineHeight * Math.min(fontScale, NAME_MAX_SCALE))
  return Math.max(icon, line + 2 * PILL_PAD_Y)
}

export function useSeatIdentityRowHeight(compact?: boolean) {
  return seatIdentityRowHeight(compact, useWindowDimensions().fontScale)
}

// why: a safe-area inset already keeps clear of the home indicator's swipe strip or a camera cutout, so the pair sits right on it, as the HIG places a bottom toolbar.
export function seatIdentityBottomGap(edge: number, inset: number) {
  return inset === 0 ? edge : 0
}

export function seatMarkArt(shape: PlayerMarkShape, compact?: boolean) {
  const art = MARK_ART_BOUNDS[shape]
  const height = seatIdentityMetrics(compact).icon
  const scale = height / (art.bottom - art.top)
  return {
    size: MARK_VIEW_BOX * scale,
    width: (art.right - art.left) * scale,
    height,
    trim: {
      marginTop: -art.top * scale,
      marginBottom: -(MARK_VIEW_BOX - art.bottom) * scale,
      marginLeft: -art.left * scale,
      marginRight: -(MARK_VIEW_BOX - art.right) * scale,
    } satisfies ViewStyle,
  }
}

const PLAYER_MARK_MUTED_OPACITY = 0.72

export function seatIdentityLabel(seatNumber: number, playerName: string) {
  return translate("board:seat.identity", {
    seat: seatNumber,
    name: playerName.trim() || translate("board:seat.unnamedPlayer"),
  })
}

export interface SeatIdentityProps {
  seatNumber: number
  playerName: string
  shape?: PlayerMarkShape
  color: string
  compact?: boolean
  insetSwordColor?: string
  insetGlyph?: "sword" | "check" | "none"
  insetRef?: Ref<View>
  foil?: boolean
  staleSince?: number
  markOnly?: boolean
  markHidden?: boolean
  nameStyle?: ComponentProps<typeof Animated.View>["style"]
  style?: StyleProp<ViewStyle>
  /** why: a commander seat's mark is its sword, so the card wraps the mark alone and the name stays free for the seat panel. */
  renderMark?: (mark: ReactElement) => ReactNode
  onPressName?: () => void
  phoneHint?: Exclude<PhoneHint, "gone">
  onPhone?: boolean
}

/** why: a plain name is hidden from screen readers because every seat already announces "Seat N, name" on its card or controls; a pressable name announces the seat and its panel. */
export function SeatIdentity({
  seatNumber,
  playerName,
  shape,
  color,
  compact,
  insetSwordColor,
  insetGlyph,
  insetRef,
  foil,
  staleSince,
  markOnly,
  markHidden,
  nameStyle,
  style,
  renderMark,
  onPressName,
  phoneHint,
  onPhone,
}: SeatIdentityProps) {
  const metrics = seatIdentityMetrics(compact)
  const art = seatMarkArt(shape ?? shapeForSeat(seatNumber), compact)
  const mark = (
    <PlayerMark
      seatNumber={seatNumber}
      shape={shape}
      color={color}
      insetSwordColor={insetSwordColor}
      insetGlyph={insetGlyph}
      insetRef={insetRef}
      foil={foil}
      size={art.size}
      style={[$mark, art.trim, markHidden && $hidden]}
    />
  )
  const glyph = metrics.icon / 2
  // why: the name keeps its full width while the hint finds out how much of it fits, so it never flashes cut short.
  const [hintFit, setHintFit] = useState<HintFit>()
  const pill = !!phoneHint && hintFit !== "name"
  const name = (
    <>
      {onPhone ? <SeatGlyph id="check" size={glyph} color={color} /> : null}
      <Text
        testID={`player-name-seat-${seatNumber}`}
        text={playerName}
        accessible={false}
        size={metrics.name}
        weight="medium"
        maxFontSizeMultiplier={NAME_MAX_SCALE}
        numberOfLines={1}
        style={[$name, pill && hintFit === undefined && $nameHeld, { color }]}
      />
      {phoneHint && pill ? (
        // why: each step measures afresh, so a width from before the words went can't skip the next step.
        <PhoneHintTail
          key={hintFit}
          phase={phoneHint}
          color={color}
          glyph={glyph}
          fit={hintFit}
          onFit={setHintFit}
        />
      ) : null}
    </>
  )
  return (
    <View testID={`seat-identity-seat-${seatNumber}`} style={[$row, { gap: metrics.gap }, style]}>
      {renderMark ? renderMark(mark) : mark}
      <Animated.View testID={`life-status-seat-${seatNumber}`} style={[$text, nameStyle]}>
        <LayoutAnimationConfig skipEntering>
          {markOnly ? null : (
            <Animated.View entering={NAME_IN} exiting={NAME_OUT}>
              {onPressName ? (
                <BoardPressable
                  testID={`seat-name-seat-${seatNumber}`}
                  accessibilityRole="button"
                  accessibilityLabel={translate("board:seat.options", {
                    identity: seatIdentityLabel(seatNumber, playerName),
                  })}
                  hitSlop={8}
                  onPress={onPressName}
                  style={({ pressed }) => [$nameRow, pill && $pill, pressed && { opacity: 0.72 }]}
                >
                  {pill ? <HintRing color={color} /> : null}
                  {name}
                </BoardPressable>
              ) : (
                <View style={$nameRow}>{name}</View>
              )}
            </Animated.View>
          )}
        </LayoutAnimationConfig>
        {staleSince !== undefined ? <UpdatedAgo since={staleSince} color={color} /> : null}
      </Animated.View>
    </View>
  )
}

function SeatGlyph({ id, size, color }: { id: string; size: number; color: string }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Path d={TABLE_GLYPHS[id]} />
    </Svg>
  )
}

/** why: how much of the phone hint the seat has room for, beside its name. */
type HintFit = "words" | "icon" | "name"

const HINT_PULSE_MS = 1_600

// why: the ring pulses out this far past its resting place, the same in both directions, so a long pill's ring stays clear of the mark and the seat's bag.
const RING_GROW = 3
const RING_REACH = 2 + RING_GROW

/** why: the pill's ring, pulsing outward while the hint is up, so a new table notices it without reading. */
function HintRing({ color }: { color: string }) {
  const motion = useReducedMotion() === false
  const pulse = useSharedValue(0)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!motion) return
    pulse.value = withRepeat(
      withTiming(1, { duration: HINT_PULSE_MS, easing: Easing.out(Easing.quad) }),
      -1,
    )
    return () => cancelAnimation(pulse)
  }, [motion, pulse])
  const ringStyle = useAnimatedStyle(() => ({
    opacity: 0.75 * (1 - pulse.value),
    transform: [
      { scaleX: size.width ? 1 + (2 * RING_GROW * pulse.value) / size.width : 1 },
      { scaleY: size.height ? 1 + (2 * RING_GROW * pulse.value) / size.height : 1 },
    ],
  }))
  return (
    <>
      <View pointerEvents="none" style={[$pillFill, { backgroundColor: color }]} />
      <Animated.View
        pointerEvents="none"
        onLayout={({ nativeEvent: { layout } }) =>
          setSize({ width: layout.width, height: layout.height })
        }
        style={[$pillRing, { borderColor: color }, ringStyle]}
      />
    </>
  )
}

/** why: folding collapses the tail's measured width rather than unmounting it, so the pill shrinks back into the name instead of snapping. Where the seat squeezes the pill, it gives way so the name keeps its room: first the words go for the phone alone, then the pill itself goes for the plain name. The words stay hidden until they are known to fit. */
function PhoneHintTail({
  phase,
  color,
  glyph,
  fit,
  onFit,
}: {
  phase: Exclude<PhoneHint, "gone">
  color: string
  glyph: number
  fit: HintFit | undefined
  onFit: (fit: HintFit) => void
}) {
  const motion = useReducedMotion() === false
  const [width, setWidth] = useState<number>()
  const [room, setRoom] = useState<number>()
  const folding = phase === "folding"
  useEffect(() => {
    if (folding || width === undefined || room === undefined) return
    if (room < width - 0.5) onFit(fit === "icon" ? "name" : "icon")
    else if (!fit) onFit("words")
  }, [fit, folding, onFit, room, width])
  const open = useSharedValue(1)
  useEffect(() => {
    if (!folding) return
    open.value = motion
      ? withTiming(0, { duration: PHONE_HINT_FOLD_MS, easing: Easing.inOut(Easing.quad) })
      : 0
  }, [motion, open, folding])
  const foldStyle = useAnimatedStyle(() =>
    width === undefined ? {} : { width: width * open.value, opacity: open.value },
  )
  return (
    <Animated.View
      testID="phone-hint"
      onLayout={({ nativeEvent }) => {
        if (!folding) setRoom(nativeEvent.layout.width)
      }}
      style={[$tailClip, foldStyle]}
    >
      <View
        testID="phone-hint-tail"
        onLayout={({ nativeEvent }) => {
          if (!folding) setWidth(nativeEvent.layout.width)
        }}
        style={$tail}
      >
        <View style={[$divider, { backgroundColor: color }]} />
        <SeatGlyph id="phone" size={glyph} color={color} />
        {fit === "icon" ? null : (
          <Text
            tx="board:seat.playOnPhone"
            accessible={false}
            size="xs"
            weight="medium"
            maxFontSizeMultiplier={NAME_MAX_SCALE}
            numberOfLines={1}
            style={[{ color }, !fit && $hidden]}
          />
        )}
      </View>
    </Animated.View>
  )
}

const NAME_IN = FadeIn.duration(HANDOFF_MS).delay(NAME_OUT_MS)
const NAME_OUT = FadeOut.duration(NAME_OUT_MS)

function UpdatedAgo({ since, color }: { since: number; color: string }) {
  const elapsed = useElapsedSince(since)
  return (
    <Text
      text={translate("board:seat.updatedAgo", { elapsed })}
      weight="bold"
      size="xxs"
      maxFontSizeMultiplier={NAME_MAX_SCALE}
      numberOfLines={1}
      style={[$status, { color }]}
    />
  )
}

const $row: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $mark: ViewStyle = { opacity: PLAYER_MARK_MUTED_OPACITY }
const $hidden: ViewStyle = { opacity: 0 }
const $text: ViewStyle = { flexShrink: 1, alignItems: "flex-start" }
const $nameRow: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }
const $name: TextStyle = { flexShrink: 1 }
const $nameHeld: TextStyle = { flexShrink: 0 }
const $pill: ViewStyle = {
  paddingHorizontal: 8,
  paddingVertical: PILL_PAD_Y,
  marginHorizontal: RING_REACH,
  borderRadius: radius.md,
}
const $pillFill: ViewStyle = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  borderRadius: radius.md,
  opacity: 0.16,
}
const $pillRing: ViewStyle = {
  position: "absolute",
  top: -2,
  left: -2,
  right: -2,
  bottom: -2,
  borderRadius: radius.md + 2,
  borderWidth: 2,
}
const $tailClip: ViewStyle = { overflow: "hidden", flexShrink: 1 }
const $tail: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 5,
  alignSelf: "flex-start",
}
const $divider: ViewStyle = { width: 1, alignSelf: "stretch", marginEnd: 3, opacity: 0.4 }
const $status: TextStyle = { opacity: 0.9 }
