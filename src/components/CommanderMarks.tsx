import { useEffect, type ReactNode } from "react"
import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"

import { PARTNER_COMMANDER } from "@/features/game/domain"
import type { CommanderSlot } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { flingKey, useFlingAnchors } from "./CommanderFling"
import { PlayerMark } from "./PlayerMark"
import { seatMarkArt } from "./SeatIdentity"
import { Text } from "./Text"
import { shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

/** why: set on every opponent's mark while a − waits to be told whose commander dealt it. */
export type LifeCardWho = {
  /** why: the commander this seat holds the waiting hit with; absent when it isn't this seat's. */
  chosen?: { commander: CommanderSlot }
  /** why: another seat holds the hit, so this mark dims but stays tappable to move it here. */
  elsewhere: boolean
  singleCommander: boolean
  onPress: (commander: CommanderSlot, cycles: boolean) => void
}

const WAKE_SCALE = 1.3
const WAKE_MS = 180
const PULSE_MS = 1100
const LABEL_GAP = 6
const LABEL_MAX = 110

/** why: a commander seat's mark sits above its life. After another seat's −, it wakes so a tap says this seat's commander dealt it; partners split into two marks with their names, and a seat whose partners are unknown keeps one mark, where a second tap moves the hit to its partner. */
export function CommanderMarks({
  playerId,
  seatNumber,
  playerName,
  shape,
  ink,
  swordColor,
  compact,
  foil,
  names,
  who,
  style,
}: {
  playerId?: string
  seatNumber: number
  playerName: string
  shape?: PlayerMarkShape
  ink: string
  swordColor: string
  compact?: boolean
  foil?: boolean
  names: readonly (string | undefined)[]
  who?: LifeCardWho
  style?: StyleProp<ViewStyle>
}) {
  const art = seatMarkArt(shape ?? shapeForSeat(seatNumber), compact)
  const anchors = useFlingAnchors()
  const split = !!who && !who.singleCommander && names.length === 2
  const cycles = !!who && !who.singleCommander && names.length === 0
  const slots: readonly CommanderSlot[] = split ? [undefined, PARTNER_COMMANDER] : [undefined]
  const pairGap = { gap: split ? art.height * (WAKE_SCALE - 1) + LABEL_GAP : 0 }
  const fallback = (commander: CommanderSlot) =>
    translate(commander ? "board:commander.unnamedPartner" : "board:commander.unnamed")
  return (
    <View
      testID={`commander-marks-seat-${seatNumber}`}
      pointerEvents="box-none"
      style={[$row, pairGap, style]}
    >
      {slots.map((commander, index) => {
        const held = who?.chosen && (cycles || who.chosen.commander === commander)
        const name = split ? (names[index] ?? fallback(commander)) : undefined
        const label = split
          ? name
          : cycles && who?.chosen
            ? fallback(who.chosen.commander)
            : undefined
        return (
          <WakingMark
            key={index}
            testID={`commander-mark-seat-${seatNumber}${commander ? "-partner" : ""}`}
            awake={!!who}
            held={!!held}
            dim={!!who?.elsewhere}
            label={label}
            labelSide={index === 0 && split ? "start" : "end"}
            accessibilityLabel={translate("board:commander.assignFrom", {
              identity: name ?? playerName,
            })}
            ink={ink}
            anchor={
              playerId && anchors
                ? split
                  ? anchors(flingKey.mark(playerId, !!commander))
                  : anchors(flingKey.seat(playerId))
                : undefined
            }
            onPress={() => who?.onPress(commander, cycles)}
          >
            <PlayerMark
              seatNumber={seatNumber}
              shape={shape}
              color={ink}
              insetSwordColor={swordColor}
              foil={foil}
              size={art.size}
              style={art.trim}
            />
          </WakingMark>
        )
      })}
    </View>
  )
}

/** why: one mark that wakes after another seat's −; a team zone's heads use it bare, without the seat's partner split. */
export function WakingMark({
  testID,
  awake,
  held,
  dim,
  label,
  labelSide = "end",
  accessibilityLabel,
  ink,
  anchor,
  onPress,
  children,
}: {
  testID: string
  awake: boolean
  held: boolean
  dim: boolean
  label?: string
  labelSide?: "start" | "end"
  accessibilityLabel: string
  ink: string
  anchor?: (node: View | null) => void
  onPress: () => void
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()
  const scale = useSharedValue(1)
  const pulse = useSharedValue(0)
  const pulsing = awake && !held && reducedMotion === false
  useEffect(() => {
    scale.value = withTiming(awake ? WAKE_SCALE : 1, { duration: WAKE_MS })
  }, [awake, scale])
  useEffect(() => {
    if (!pulsing) {
      cancelAnimation(pulse)
      pulse.value = 0
      return
    }
    pulse.value = withRepeat(
      withTiming(1, { duration: PULSE_MS, easing: Easing.out(Easing.quad) }),
      -1,
      false,
    )
  }, [pulsing, pulse])
  const markStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  const ringStyle = useAnimatedStyle(() => ({
    opacity: 0.8 * (1 - pulse.value),
    transform: [{ scale: 1 + 0.45 * pulse.value }],
  }))
  return (
    <BoardPressable
      testID={testID}
      accessible={awake}
      accessibilityRole={awake ? "button" : undefined}
      accessibilityLabel={awake ? accessibilityLabel : undefined}
      accessibilityState={awake ? { selected: held } : undefined}
      disabled={!awake}
      hitSlop={12}
      onPress={onPress}
      style={[$mark, dim && $dim]}
    >
      <Animated.View ref={anchor} style={markStyle}>
        {children}
        {pulsing ? (
          <Animated.View
            pointerEvents="none"
            style={[$ring, $pulseRing, { borderColor: ink }, ringStyle]}
          />
        ) : null}
        {held ? (
          <View pointerEvents="none" style={[$ring, $heldRing, { borderColor: ink }]} />
        ) : null}
      </Animated.View>
      {label ? (
        <Text
          testID={`${testID}-name`}
          text={label}
          size="xs"
          weight="medium"
          accessible={false}
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={[
            $label,
            labelSide === "start" ? $labelStart : $labelEnd,
            { color: ink, maxWidth: LABEL_MAX },
          ]}
        />
      ) : null}
    </BoardPressable>
  )
}

const $row: ViewStyle = { flexDirection: "row", justifyContent: "center", alignItems: "center" }
const $mark: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $dim: ViewStyle = { opacity: 0.45 }
const $ring: ViewStyle = { ...StyleSheet.absoluteFill, margin: -4, borderRadius: 999 }
const $pulseRing: ViewStyle = { borderWidth: 1.5 }
const $heldRing: ViewStyle = { borderWidth: 2 }
const $label: TextStyle = { position: "absolute" }
const $labelStart: TextStyle = { right: "100%", marginRight: LABEL_GAP * 2, textAlign: "right" }
const $labelEnd: TextStyle = { left: "100%", marginLeft: LABEL_GAP * 2 }
