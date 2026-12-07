import { Fragment, useEffect, useMemo, type ReactNode } from "react"
import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnUI,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated"
import Svg, { Circle } from "react-native-svg"

import type { AwakeWindow } from "@/features/game/commanderWho"
import { PARTNER_COMMANDER } from "@/features/game/domain"
import type { CommanderSlot } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import {
  flingKey,
  MARK_MS,
  RELEASE_MS,
  useFlingAnchors,
  useThrow,
  useThrowingAttacker,
} from "./CommanderFling"
import { InsetSwordContext, PlayerMark } from "./PlayerMark"
import { seatMarkArt } from "./SeatIdentity"
import { Text } from "./Text"
import { shapeForSeat, type PlayerMarkShape } from "../../convex/lib/appearance"

/** why: set on every mark that can say whose commander dealt a −, before the − or after it. */
export type LifeCardWho = {
  /** why: the commander this seat holds the waiting hit or the arm with; absent when it isn't this seat's. `armed` when its mark was tapped before the −, so the − taps after it land as its damage. */
  chosen?: { commander: CommanderSlot; armed: boolean }
  /** why: another seat holds the hit or the arm; this mark stays tappable to move it here. */
  elsewhere: boolean
  /** why: nothing waits; a tap arms this seat. */
  idle: boolean
  singleCommander: boolean
  /** why: the board's timer for this state, which an awake mark's ring drains over. */
  window?: AwakeWindow
  onPress: (commander: CommanderSlot) => void
}

/** why: marks grow and drain a ring while a − waits for a seat; once any seat takes it they all settle, still tappable to move the hit until the wait ends. */
export function isAsking(who: LifeCardWho | undefined) {
  return !!who && !who.chosen && !who.elsewhere && !who.idle
}

/** why: an armed mark stays grown and pulsing, like a mark that is asked, for as long as its − taps count as its damage. */
export function isAwake(who: LifeCardWho | undefined, commander?: CommanderSlot) {
  return isAsking(who) || (!!who?.chosen?.armed && who.chosen.commander === commander)
}

const WAKE_SCALE = 1.3
const WAKE_MS = 180
const LABEL_GAP = 6
const LABEL_MAX = 110

// why: the ring is sized from the mark's box (about 2× the box, centered on it) so its arc clears the mark's corners instead of sitting on its ink.
const RING_RADIUS = 40
const RING_STROKE = 4
const RING_LENGTH = 2 * Math.PI * RING_RADIUS
const RING_REACH = (WAKE_SCALE * 4 * (RING_RADIUS + RING_STROKE / 2)) / 100
const RING_CLEARANCE = 1

/** why: a head hugging a card edge or corner needs this much room past its mark's box, or its grown ring is cut off by the card. */
export function wakeRingOverhang(art: { width: number; height: number }) {
  return ((RING_REACH - 1) / 2) * Math.min(art.width, art.height) + RING_CLEARANCE
}

/** why: a commander seat's mark sits above its life. After another seat's −, it wakes so a tap says this seat's commander dealt it. A seat with partners, from its deck or turned on in its seat sheet, splits into two marks, named from the deck when it has them. */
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
  partners,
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
  partners?: boolean
  who?: LifeCardWho
  style?: StyleProp<ViewStyle>
}) {
  const art = seatMarkArt(shape ?? shapeForSeat(seatNumber), compact)
  const throwing = useThrowingAttacker(playerId)
  const split =
    ((!!who && !who.idle && !who.singleCommander) || throwing) && (partners || names.length === 2)
  const slots: readonly CommanderSlot[] = split ? [undefined, PARTNER_COMMANDER] : [undefined]
  const ringDiameter = RING_REACH * Math.min(art.width, art.height)
  // why: both partners wake at once. Their grown rings need room past the marks and between them, but the pair gives the gap back, down to the marks' own, when the row is too short for both.
  const pairRoom: ViewStyle = {
    paddingHorizontal: split ? Math.max(0, (ringDiameter - art.width) / 2) : 0,
  }
  const pairGap: ViewStyle = {
    flexBasis: Math.max(0, ringDiameter - art.width + RING_CLEARANCE),
    flexShrink: 1,
    minWidth: art.height * (WAKE_SCALE - 1) + LABEL_GAP,
  }
  const fallback = (commander: CommanderSlot) =>
    translate(commander ? "board:commander.unnamedPartner" : "board:commander.unnamed")
  return (
    <View
      testID={`commander-marks-seat-${seatNumber}`}
      pointerEvents="box-none"
      style={[$row, pairRoom, style]}
    >
      {slots.map((commander, index) => {
        const name = split ? (names[index] ?? fallback(commander)) : undefined
        return (
          <Fragment key={index}>
            {index > 0 ? (
              <View testID={`commander-marks-seat-${seatNumber}-gap`} style={pairGap} />
            ) : null}
            <WakingMark
              testID={`commander-mark-seat-${seatNumber}${commander ? "-partner" : ""}`}
              tappable={!!who}
              asking={isAwake(who, commander)}
              ring={who?.window}
              selected={!!who?.chosen && who.chosen.commander === commander}
              label={name}
              labelSide={index === 0 && split ? "start" : "end"}
              accessibilityLabel={translate("board:commander.assignFrom", {
                identity: name ?? playerName,
              })}
              ink={ink}
              anchorKey={
                playerId && (split ? flingKey.mark(playerId, !!commander) : flingKey.seat(playerId))
              }
              onPress={() => who?.onPress(commander)}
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
          </Fragment>
        )
      })}
    </View>
  )
}

/** why: one mark that wakes after another seat's −; a team zone's heads use it bare, without the seat's partners. */
export function WakingMark({
  testID,
  tappable,
  asking,
  ring,
  selected,
  label,
  labelSide = "end",
  accessibilityLabel,
  ink,
  anchorKey,
  onPress,
  children,
}: {
  testID: string
  tappable: boolean
  asking: boolean
  /** why: the timer window of the state this mark is in; only drawn while the mark is `asking`, and it stays full under reduced motion. */
  ring?: AwakeWindow
  selected: boolean
  label?: string
  labelSide?: "start" | "end"
  accessibilityLabel: string
  ink: string
  /** why: the `flingKey` this mark throws its inset sword from. */
  anchorKey?: string
  onPress: () => void
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()
  const anchors = useFlingAnchors()
  const { turn, swordStyle } = useThrow(anchorKey)
  const scale = useSharedValue(1)
  const drain = useSharedValue(1)
  const draining = reducedMotion === false
  // why: only an awake mark drains; the ring belongs to the state its mark is awake for.
  const drainWindow = asking ? ring : undefined
  useEffect(() => {
    // why: the mark that was tapped throws its sword while still grown, so every mark shrinks back as the sword lets go, easing down with the swing's settle.
    scale.value = asking
      ? withTiming(WAKE_SCALE, { duration: WAKE_MS })
      : withDelay(
          RELEASE_MS,
          withTiming(1, { duration: MARK_MS - RELEASE_MS, easing: Easing.inOut(Easing.quad) }),
        )
  }, [asking, scale])
  useEffect(() => {
    const awake = draining ? drainWindow : undefined
    // why: the time left is read and the tween starts in one UI-thread worklet, so the ring ends with the timer even when the JS-to-UI handoff is late.
    runOnUI(() => {
      "worklet"
      cancelAnimation(drain)
      drain.value = 1
      if (!awake) return
      const left = Math.max(0, awake.startedAt + awake.ms - Date.now())
      drain.value = left / awake.ms
      // why: ReduceMotion.Never, so the live check above decides whether to tween, not Reanimated's startup setting.
      drain.value = withTiming(0, {
        duration: left,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      })
    })()
  }, [drainWindow, draining, drain])
  const markStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { rotate: `${turn.value}deg` }],
  }))
  const sword = useMemo(
    () =>
      anchorKey && anchors
        ? {
            box: anchors(anchorKey),
            tip: anchors(flingKey.tip(anchorKey)),
            style: swordStyle,
          }
        : undefined,
    [anchorKey, anchors, swordStyle],
  )
  return (
    <BoardPressable
      testID={testID}
      accessible={tappable}
      accessibilityRole={tappable ? "button" : undefined}
      accessibilityLabel={tappable ? accessibilityLabel : undefined}
      accessibilityState={tappable ? { selected } : undefined}
      disabled={!tappable}
      hitSlop={12}
      onPress={onPress}
      style={$mark}
    >
      <Animated.View
        ref={anchorKey ? anchors?.(flingKey.pivot(anchorKey)) : undefined}
        style={markStyle}
      >
        <InsetSwordContext.Provider value={sword}>{children}</InsetSwordContext.Provider>
        {drainWindow ? <DrainRing testID={`${testID}-ring`} color={ink} progress={drain} /> : null}
      </Animated.View>
      {label && asking ? (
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
            // why: a set width, since an absolute label is otherwise squeezed to the mark's own width and cut to a letter.
            { color: ink, width: LABEL_MAX },
          ]}
        />
      ) : null}
    </BoardPressable>
  )
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

/** why: a full ring that loses its arc as the window runs out, starting from the top and shrinking back toward it; progress is a shared value, so the drain runs on the UI thread. */
function DrainRing({
  testID,
  color,
  progress,
}: {
  testID: string
  color: string
  progress: SharedValue<number>
}) {
  const arc = useAnimatedProps(() => ({ strokeDashoffset: RING_LENGTH * (1 - progress.value) }))
  return (
    <View testID={testID} pointerEvents="none" style={$ring}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        <Circle
          cx={50}
          cy={50}
          r={RING_RADIUS}
          fill="none"
          stroke={color}
          strokeOpacity={0.25}
          strokeWidth={RING_STROKE}
        />
        <AnimatedCircle
          cx={50}
          cy={50}
          r={RING_RADIUS}
          fill="none"
          stroke={color}
          strokeWidth={RING_STROKE}
          strokeDasharray={[RING_LENGTH, RING_LENGTH]}
          rotation={-90}
          origin="50, 50"
          animatedProps={arc}
        />
      </Svg>
    </View>
  )
}

const $row: ViewStyle = { flexDirection: "row", justifyContent: "center", alignItems: "center" }
const $mark: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $ring: ViewStyle = {
  position: "absolute",
  top: "-50%",
  bottom: "-50%",
  left: "-50%",
  right: "-50%",
}
const $label: TextStyle = { position: "absolute" }
const $labelStart: TextStyle = { right: "100%", marginRight: LABEL_GAP * 2, textAlign: "right" }
const $labelEnd: TextStyle = { left: "100%", marginLeft: LABEL_GAP * 2, textAlign: "left" }
