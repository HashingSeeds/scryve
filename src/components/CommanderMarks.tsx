import { useEffect, useMemo, type ReactNode } from "react"
import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  FadeOut,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  ZoomIn,
} from "react-native-reanimated"

import { PARTNER_COMMANDER } from "@/features/game/domain"
import type { CommanderSlot } from "@/features/game/types"
import { translate } from "@/i18n/translate"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { flingKey, MARK_MS, RELEASE_MS, useFlingAnchors, useThrow } from "./CommanderFling"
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
  onPress: (commander: CommanderSlot) => void
}

/** why: marks grow and pulse while a − waits for a seat; once any seat takes it they all settle, still tappable to move the hit until the wait ends. */
export function isAsking(who: LifeCardWho | undefined) {
  return !!who && !who.chosen && !who.elsewhere && !who.idle
}

/** why: an armed mark stays grown and pulsing, like a mark that is asked, for as long as its − taps count as its damage. */
export function isAwake(who: LifeCardWho | undefined, commander?: CommanderSlot) {
  return isAsking(who) || (!!who?.chosen?.armed && who.chosen.commander === commander)
}

const WAKE_SCALE = 1.3
const WAKE_MS = 180
const PULSE_MS = 1100
const LABEL_GAP = 6
const LABEL_MAX = 110
const OFFER_SCALE = 0.6
const OFFER_OPACITY = 0.55
const OFFER_GAP = 4
/** why: the partner's slop stops short of the grown mark beside it. */
const OFFER_SLOP = { top: 10, bottom: 10, right: 10, left: OFFER_GAP }

/** why: a commander seat's mark sits above its life. After another seat's −, it wakes so a tap says this seat's commander dealt it. Partners from the seat's deck split into two named marks; a seat whose partners are unknown shows a small muted partner behind its mark, which takes the hit as the partner's. */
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
  const asking = isAsking(who)
  const split = !!who && !who.idle && !who.singleCommander && names.length === 2
  const offer = asking && !who?.singleCommander && names.length === 0
  const slots: readonly CommanderSlot[] = split ? [undefined, PARTNER_COMMANDER] : [undefined]
  // why: the partner sits a small gap past the grown mark's end, centered on it, so it stays clear of the life total.
  const offerLeft = art.width * (WAKE_SCALE / 2 + OFFER_SCALE / 2) + OFFER_GAP
  const pairGap = { gap: split ? art.height * (WAKE_SCALE - 1) + LABEL_GAP : 0 }
  const fallback = (commander: CommanderSlot) =>
    translate(commander ? "board:commander.unnamedPartner" : "board:commander.unnamed")
  const mark = () => (
    <PlayerMark
      seatNumber={seatNumber}
      shape={shape}
      color={ink}
      insetSwordColor={swordColor}
      foil={foil}
      size={art.size}
      style={art.trim}
    />
  )
  return (
    <View
      testID={`commander-marks-seat-${seatNumber}`}
      pointerEvents="box-none"
      style={[$row, pairGap, style]}
    >
      {slots.map((commander, index) => {
        const name = split ? (names[index] ?? fallback(commander)) : undefined
        return (
          // why: the partner is the mark's sibling, not its child, since the mark's native button drops touches outside its own bounds. It comes after, so a tap in the mark's slop that lands on the partner goes to the partner. Android only delivers touches inside a native frame, so this one stays in the tree and reaches over the partner without moving the mark.
          <View
            key={index}
            pointerEvents="box-none"
            collapsable={false}
            style={offer && { paddingRight: offerLeft, marginRight: -offerLeft }}
          >
            <WakingMark
              testID={`commander-mark-seat-${seatNumber}${commander ? "-partner" : ""}`}
              tappable={!!who}
              asking={isAwake(who, commander)}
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
              {mark()}
            </WakingMark>
            {offer ? (
              <Animated.View
                pointerEvents="box-none"
                entering={ZoomIn.duration(WAKE_MS)}
                exiting={FadeOut.duration(WAKE_MS)}
                // why: its size and fade make it the lesser choice.
                style={[
                  $offer,
                  {
                    left: offerLeft,
                    width: art.width,
                    height: art.height,
                  },
                ]}
              >
                <BoardPressable
                  testID={`commander-mark-seat-${seatNumber}-partner`}
                  accessibilityRole="button"
                  accessibilityLabel={translate("board:commander.assignFrom", {
                    identity: fallback(PARTNER_COMMANDER),
                  })}
                  hitSlop={OFFER_SLOP}
                  style={$offerMark}
                  onPress={() => who?.onPress(PARTNER_COMMANDER)}
                >
                  {mark()}
                </BoardPressable>
              </Animated.View>
            ) : null}
          </View>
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
  const pulse = useSharedValue(0)
  const pulsing = asking && reducedMotion === false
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
  const markStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { rotate: `${turn.value}deg` }],
  }))
  const ringStyle = useAnimatedStyle(() => ({
    opacity: 0.8 * (1 - pulse.value),
    transform: [{ scale: 1 + 0.45 * pulse.value }],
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
        {pulsing ? (
          <Animated.View
            pointerEvents="none"
            style={[$ring, $pulseRing, { borderColor: ink }, ringStyle]}
          />
        ) : null}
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

const $row: ViewStyle = { flexDirection: "row", justifyContent: "center", alignItems: "center" }
const $mark: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $ring: ViewStyle = { ...StyleSheet.absoluteFill, margin: -4, borderRadius: 999 }
const $pulseRing: ViewStyle = { borderWidth: 1.5 }
const $offer: ViewStyle = { position: "absolute", top: 0, opacity: OFFER_OPACITY }
const $offerMark: ViewStyle = { transform: [{ scale: OFFER_SCALE }] }
const $label: TextStyle = { position: "absolute" }
const $labelStart: TextStyle = { right: "100%", marginRight: LABEL_GAP * 2, textAlign: "right" }
const $labelEnd: TextStyle = { left: "100%", marginLeft: LABEL_GAP * 2, textAlign: "left" }
