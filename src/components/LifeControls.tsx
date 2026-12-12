import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import type { LayoutRectangle, StyleProp, TextStyle, ViewStyle } from "react-native"
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native"
import * as Haptics from "expo-haptics"
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { LIFE_BURST_MS } from "@/features/game/LifeLog"
import { localGameRepository } from "@/features/game/localPersistence"
import { counterValueLabel, playSystemRules, type PlaySystemId } from "@/features/game/playSystems"
import type { LifeDelta } from "@/features/game/types"
import { formatSigned } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import type { ReducedMotionPreference } from "@/utils/useReducedMotion"

import { BoardPressable } from "./BoardPressable"
import { DIGIT_INK_HEIGHT, type ReadoutInk } from "./commanderDamageLayout"
import { flingKey, useFlingAnchors } from "./CommanderFling"
import {
  COMPACT_LIFE_GLYPH_LINE_HEIGHT,
  getDeltaFontSizeThatFits,
  getDeltaTextWidth,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_MAX_FONT_SCALE,
  type LifeCardContentRotation,
  type LifeCardEdge,
} from "./playerCardTypes"
import { seatIdentityLabel } from "./SeatIdentity"
import { Sword } from "./Sword"
import { Text } from "./Text"

export type PlantedCommanderAttack = {
  attackerColor: string
  /** why: known printed power (> 1) of the attacking commander; defaults to 1 when absent. */
  power?: number
  /** why: true while the sword is still flying in from the attacker's mark. */
  flying: boolean
  onHit: (amount: number) => void
  onDismiss: () => void
}

export interface LifeControlsProps {
  playerId?: string
  playerName: string
  seatNumber?: number
  disabled?: boolean
  lockedReason?: string
  reducedMotion?: ReducedMotionPreference
  contrastCheckedForeground?: string
  compact?: boolean
  contentRotation?: LifeCardContentRotation
  system?: PlaySystemId
  recentDelta?: RecentDelta
  pendingDelta?: number
  lifeFontSize?: number
  lifeDigits?: number
  obstacle?: { edge: LifeCardEdge; bounds: LayoutRectangle }
  totalInk?: ReadoutInk
  /** why: an armed attacker's ink; the − takes it as an outline, so it reads as the place to tap. */
  targetInk?: string
  /** why: set on the chosen defender when an attacker's sword is flying to or planted at this seat's −. */
  plantedAttack?: PlantedCommanderAttack
  /** why: connected unowned defender seat — exposes only the planted commander damage controls and − anchor, keeping ordinary life controls hidden. */
  plantedOnly?: boolean
  onChange: (delta: LifeDelta) => void
  onOpenEditor?: () => void
  onPreview?: (pendingDelta: number) => void
  style?: StyleProp<ViewStyle>
}

const HALF_CARD_ZONES: readonly {
  direction: -1 | 1
  glyph: string
  edge: "left" | "right"
}[] = [
  { direction: -1, glyph: "−", edge: "left" },
  { direction: 1, glyph: "+", edge: "right" },
]

const SLIDE_PADDING = {
  x: ["paddingLeft", "paddingRight"],
  y: ["paddingTop", "paddingBottom"],
} as const

function sidewaysZoneEdge(pinsToTopEdge: boolean): LifeCardEdge {
  return pinsToTopEdge ? "top" : "bottom"
}

/** why: on a short seat the glyph slides along its edge until it clears the commander grid, never inward toward the total. */
export function glyphSlide(
  { edge, bounds }: { edge: LifeCardEdge; bounds: LayoutRectangle },
  zones: { width: number; height: number },
  glyphSize: number,
  gap: number,
): ViewStyle | undefined {
  const alongY = edge === "left" || edge === "right"
  const [start, length, run] = alongY
    ? [bounds.y, bounds.height, zones.height]
    : [bounds.x, bounds.width, zones.width]
  if (start >= (run + glyphSize) / 2 || start + length <= (run - glyphSize) / 2) return undefined
  const gridAtFarEnd = start + length / 2 > run / 2
  // why: the zone centers its glyph, so padding the grid's side by twice the overlap moves the glyph by the overlap; it stops where the glyph meets the far end.
  const padding = gridAtFarEnd
    ? run - 2 * (start - gap - glyphSize / 2)
    : 2 * (start + length + gap + glyphSize / 2) - run
  return {
    [SLIDE_PADDING[alongY ? "y" : "x"][gridAtFarEnd ? 1 : 0]]: Math.min(padding, run - glyphSize),
  }
}

export function totalTargetBox(
  ink: ReadoutInk,
  zones: { width: number; height: number },
  rotation: LifeCardContentRotation,
  fontScale: number,
) {
  const scale = Math.min(fontScale, LIFE_MAX_FONT_SCALE)
  const upright = {
    width: Math.max(ink.width * scale + TOTAL_TARGET_PAD * 2, TOTAL_TARGET_MIN),
    height: Math.max(ink.height * scale + TOTAL_TARGET_PAD * 2, TOTAL_TARGET_MIN),
  }
  const sideways = Math.abs(rotation) === 90
  const width = sideways ? upright.height : upright.width
  const height = sideways ? upright.width : upright.height
  const radians = (rotation * Math.PI) / 180
  const y = ink.y * scale
  return {
    left: (zones.width - width) / 2 - y * Math.round(Math.sin(radians)),
    top: (zones.height - height) / 2 + y * Math.round(Math.cos(radians)),
    width,
    height,
  }
}

const TOTAL_TARGET_PAD = 10
const TOTAL_TARGET_MIN = 44
// why: a hold opens the editor without a step, so its press-in preview leaves once the press outlasts a tap.
const TAP_PREVIEW_MS = 150
const BUMP_DISTANCE = 4

export interface RecentDelta {
  get: () => number
  subscribe: (listener: () => void) => () => void
}

const NO_RECENT_DELTA: RecentDelta = { get: () => 0, subscribe: () => () => {} }

export function useRecentDelta(
  life: number,
  playerId?: string,
  hold?: boolean,
  releaseMs = LIFE_BURST_MS,
): RecentDelta {
  const [store] = useState(createRecentDeltaStore)
  const previous = useRef({ life, playerId })
  useLayoutEffect(() => {
    store.setHold(!!hold, releaseMs)
    const before = previous.current
    previous.current = { life, playerId }
    if (before.playerId !== playerId) store.clear()
    else if (life !== before.life) store.add(life - before.life)
  }, [life, playerId, hold, releaseMs, store])
  useEffect(() => store.stop, [store])
  return store
}

function createRecentDeltaStore() {
  let delta = 0
  let held = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const publish = (next: number) => {
    delta = next
    for (const listener of listeners) listener()
  }
  return {
    get: () => delta,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    setHold: (next: boolean, releaseMs: number) => {
      if (next === held) return
      held = next
      clearTimeout(timer)
      if (!held && delta !== 0) {
        if (releaseMs <= 0) publish(0)
        else timer = setTimeout(() => publish(0), releaseMs)
      }
    },
    add: (difference: number) => {
      publish(delta + difference)
      clearTimeout(timer)
      if (!held) timer = setTimeout(() => publish(0), LIFE_BURST_MS)
    },
    clear: () => {
      clearTimeout(timer)
      if (delta !== 0) publish(0)
    },
    stop: () => clearTimeout(timer),
  }
}

function bumpStyle(
  progress: number,
  direction: -1 | 1,
  reducedMotion: ReducedMotionPreference,
  contentRotation: LifeCardContentRotation,
) {
  "worklet"
  if (reducedMotion !== false) return { opacity: 1 - 0.6 * progress }
  const distance = BUMP_DISTANCE * progress
  if (Math.abs(contentRotation) !== 90) return { transform: [{ translateX: direction * distance }] }
  const towardTop = direction === (contentRotation === 90 ? -1 : 1)
  return { transform: [{ translateY: towardTop ? -distance : distance }] }
}

export function lifeControlTestId(seatNumber: number, delta: LifeDelta) {
  return `life-seat-${seatNumber}-${delta}`
}

export function overlayTint(foreground: string, alpha: number) {
  return foreground === "#FFFFFF" ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`
}

export function LifeControls({
  playerId,
  playerName,
  seatNumber = 1,
  disabled,
  lockedReason,
  reducedMotion = null,
  contrastCheckedForeground: foreground = "#FFFFFF",
  compact,
  contentRotation = 0,
  system,
  recentDelta: recentDeltaStore = NO_RECENT_DELTA,
  pendingDelta = 0,
  lifeFontSize = 0,
  lifeDigits = 0,
  obstacle,
  totalInk,
  targetInk,
  plantedAttack,
  plantedOnly = false,
  onChange,
  onOpenEditor,
  onPreview,
  style,
}: LifeControlsProps) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const anchors = useFlingAnchors()
  const { fontScale } = useWindowDimensions()
  const [zonesSize, setZonesSize] = useState({ width: 0, height: 0 })
  const recentDelta =
    useSyncExternalStore(recentDeltaStore.subscribe, recentDeltaStore.get) + pendingDelta
  const longPressHandled = useRef<LifeDelta | null>(null)
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const endPreview = useCallback(() => {
    clearTimeout(previewTimer.current)
    onPreview?.(0)
  }, [onPreview])
  // why: a zone that freezes or unmounts mid-press never reports press-out, so drop its preview.
  useEffect(() => {
    if (disabled) endPreview()
    return endPreview
  }, [disabled, endPreview])
  const contentRotationStyle: TextStyle | undefined = contentRotation
    ? { transform: [{ rotate: `${contentRotation}deg` }] }
    : undefined
  const identity = seatIdentityLabel(seatNumber, playerName)
  const sideways = Math.abs(contentRotation) === 90
  const glyphSize = compact ? COMPACT_GLYPH_SIZE : GLYPH_SIZE
  const glyphScale = Math.min(fontScale, LIFE_MAX_FONT_SCALE)
  const lineHeight =
    (compact ? COMPACT_LIFE_GLYPH_LINE_HEIGHT : LIFE_GLYPH_LINE_HEIGHT) * glyphScale
  // why: matching the glyph's line height keeps the ring even and scaled with system text without shifting sideways controls when it turns on.
  const targetOutlineSize = Math.round(lineHeight)
  const rules = playSystemRules(system)
  const tapStep = rules.counter.tapStep
  const locked = lockedReason !== undefined && !disabled
  const minusBump = useSharedValue(0)
  const plusBump = useSharedValue(0)
  const plantPull = useSharedValue(0)
  const plantStab = useSharedValue(0)
  const plantedLanded = !!plantedAttack && !plantedAttack.flying
  const inwardSign = contentRotation === 180 ? -1 : 1
  useEffect(() => {
    plantPull.set(
      reducedMotion === false
        ? withSpring(plantedLanded ? 1 : 0, PLANT_PULL_SPRING)
        : plantedLanded
          ? 1
          : 0,
    )
  }, [plantedLanded, reducedMotion, plantPull])
  const inwardPull = sideways
    ? Math.round(Math.min(44, Math.max(20, zonesSize.height * 0.14)))
    : Math.round(Math.min(56, Math.max(24, zonesSize.width * 0.14)))
  const plantPullStyle = useAnimatedStyle(() => {
    const shift = plantPull.value * inwardPull
    if (contentRotation === 90) return { transform: [{ translateY: shift }] }
    if (contentRotation === -90) return { transform: [{ translateY: -shift }] }
    return { transform: [{ translateX: shift }] }
  }, [contentRotation, inwardPull])
  const plantStabStyle = useAnimatedStyle(
    () => ({
      transform: [{ translateX: inwardSign * plantStab.value * STAB_DISTANCE }],
    }),
    [inwardSign],
  )
  const triggerStab = useCallback(() => {
    if (reducedMotion !== false) return
    plantStab.set(
      withSequence(
        withTiming(1, { duration: 55, easing: Easing.out(Easing.quad) }),
        withSpring(0, { damping: 14, stiffness: 260, mass: 0.6 }),
      ),
    )
  }, [reducedMotion, plantStab])
  const minusBumpStyle = useAnimatedStyle(
    () => bumpStyle(minusBump.value, -1, reducedMotion, contentRotation),
    [reducedMotion, contentRotation],
  )
  const plusBumpStyle = useAnimatedStyle(
    () => bumpStyle(plusBump.value, 1, reducedMotion, contentRotation),
    [reducedMotion, contentRotation],
  )

  function bump(value: SharedValue<number>) {
    value.set(withSequence(withTiming(1, { duration: 60 }), withTiming(0, { duration: 140 })))
    if (reducedMotion === false && localGameRepository.loadSettings().hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined)
    }
  }

  function labelFor(delta: LifeDelta) {
    return translate(delta > 0 ? "board:lifeControls.add" : "board:lifeControls.subtract", {
      identity,
      amount: counterValueLabel(system, Math.abs(delta)),
    })
  }

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, style]}>
      <View
        testID="life-control-zones"
        pointerEvents="box-none"
        onLayout={({ nativeEvent: { layout } }) =>
          setZonesSize({ width: layout.width, height: layout.height })
        }
        style={themed(
          contentRotation === 90
            ? $zonesFacingLeft
            : contentRotation === -90
              ? $zonesFacingRight
              : $zones,
        )}
      >
        {HALF_CARD_ZONES.map(({ direction, glyph, edge }) => {
          const delta = direction * tapStep
          const pinsToTopEdge = direction === (contentRotation === 90 ? -1 : 1)
          const zoneEdge = sideways ? sidewaysZoneEdge(pinsToTopEdge) : edge
          const showingDelta = direction * recentDelta > 0
          const feedback = showingDelta ? formatSigned(recentDelta) : glyph
          const deltaSize = showingDelta
            ? getDeltaFontSizeThatFits({
                text: feedback,
                baseSize: glyphSize,
                run: sideways ? zonesSize.height : zonesSize.width,
                inset: spacing.xs,
                lifeFontSize,
                lifeDigits,
                fontScale,
              })
            : undefined
          // why: a sideways glyph turns inside its unturned box, so a delta wider than the line height would reach past the card edge; move it inward by that overhang.
          const slide =
            obstacle?.edge === zoneEdge
              ? glyphSlide(
                  obstacle,
                  zonesSize,
                  DIGIT_INK_HEIGHT * glyphSize * glyphScale,
                  spacing.xxs,
                )
              : undefined
          // why: a delta wider than the glyph would cross the ring, so the ring shows only around the − glyph.
          const outlined = !!targetInk && direction === -1 && !disabled && !locked && !showingDelta
          const overhang =
            sideways && deltaSize
              ? Math.max((getDeltaTextWidth(feedback, deltaSize, fontScale) - lineHeight) / 2, 0)
              : 0
          const glyphLift = !showingDelta ? -SIGN_INK_DROP * glyphSize * glyphScale : 0
          const plantedReserved =
            direction === -1 && !!plantedAttack && !locked && (plantedOnly || !disabled)
          const plantedHere = plantedReserved && plantedLanded
          const primaryPower =
            plantedAttack?.power && plantedAttack.power > 1 ? plantedAttack.power : 1
          const hasPowerOption = primaryPower > 1
          const swordOutline = plantedAttack
            ? accessibleForeground(plantedAttack.attackerColor)
            : undefined
          const zoneBaseStyle = [
            themed($zone),
            sideways
              ? themed(pinsToTopEdge ? $zoneSidewaysTop : $zoneSidewaysBottom)
              : edge === "left"
                ? themed($zoneLeft)
                : themed($zoneRight),
            slide,
          ]
          if (plantedOnly && direction === 1) {
            return <View key={delta} pointerEvents="none" style={zoneBaseStyle} />
          }
          if (plantedHere && plantedAttack) {
            return (
              <View
                key={delta}
                testID={lifeControlTestId(seatNumber, delta)}
                pointerEvents="box-none"
                style={zoneBaseStyle}
              >
                <Animated.View style={minusBumpStyle}>
                  <Animated.View
                    ref={playerId ? anchors?.(flingKey.minus(playerId)) : undefined}
                    style={plantPullStyle}
                  >
                    <View
                      testID={`life-seat-${seatNumber}-planted`}
                      style={[$plantedCluster, contentRotationStyle]}
                    >
                      <View style={$plantedSecondaryRow}>
                        {hasPowerOption ? (
                          <BoardPressable
                            testID={`life-seat-${seatNumber}-planted-one`}
                            accessibilityRole="button"
                            accessibilityLabel={labelFor(-1)}
                            hitSlop={6}
                            onPress={() => {
                              triggerStab()
                              plantedAttack.onHit(1)
                            }}
                            style={({ pressed }) => [
                              $plantedSecondaryPill,
                              pressed && $plantedPressed,
                            ]}
                          >
                            <Text
                              text={formatSigned(-1)}
                              size="xs"
                              weight="bold"
                              maxFontSizeMultiplier={1.2}
                              style={$plantedSecondaryText}
                            />
                          </BoardPressable>
                        ) : null}
                        <BoardPressable
                          testID={`life-seat-${seatNumber}-planted-dismiss`}
                          accessibilityRole="button"
                          accessibilityLabel={translate("common:done")}
                          hitSlop={8}
                          onPress={plantedAttack.onDismiss}
                          style={({ pressed }) => [$plantedDismissPill, pressed && $plantedPressed]}
                        >
                          <Svg width={11} height={11} viewBox="0 0 12 12">
                            <Path
                              d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5"
                              stroke="#FFFFFF"
                              strokeWidth={2}
                              strokeLinecap="round"
                            />
                          </Svg>
                        </BoardPressable>
                      </View>
                      <Animated.View style={plantStabStyle}>
                        <BoardPressable
                          testID={`life-seat-${seatNumber}-planted-primary`}
                          accessibilityRole="button"
                          accessibilityLabel={labelFor(-primaryPower)}
                          onPress={() => {
                            triggerStab()
                            plantedAttack.onHit(primaryPower)
                          }}
                          style={({ pressed }) => [
                            $plantedPrimaryPill,
                            compact && $plantedPrimaryPillCompact,
                            { borderColor: plantedAttack.attackerColor },
                            inwardSign < 0 && $plantedRowReverse,
                            pressed && $plantedPressed,
                          ]}
                        >
                          <Text
                            text={formatSigned(-primaryPower)}
                            weight="bold"
                            maxFontSizeMultiplier={1.2}
                            style={[$plantedPrimaryText, compact && $plantedPrimaryTextCompact]}
                          />
                          <View style={{ transform: [{ rotate: `${inwardSign * 90}deg` }] }}>
                            <Sword
                              size={compact ? 16 : 18}
                              color={plantedAttack.attackerColor}
                              outline={swordOutline}
                            />
                          </View>
                        </BoardPressable>
                      </Animated.View>
                    </View>
                  </Animated.View>
                </Animated.View>
              </View>
            )
          }
          if (plantedOnly) {
            return (
              <View key={delta} pointerEvents="none" style={zoneBaseStyle}>
                <Animated.View
                  ref={playerId ? anchors?.(flingKey.minus(playerId)) : undefined}
                  style={plantPullStyle}
                />
              </View>
            )
          }
          return (
            <BoardPressable
              key={delta}
              testID={lifeControlTestId(seatNumber, delta)}
              // why: Pressable writes its own `disabled` over accessibilityState, so a locked zone leaves it unset to read as disabled and still take the press.
              disabled={locked ? undefined : disabled}
              accessibilityRole="button"
              accessibilityState={{ disabled: !!disabled || locked }}
              accessibilityLabel={plantedReserved ? labelFor(-primaryPower) : labelFor(delta)}
              accessibilityHint={
                locked
                  ? lockedReason
                  : plantedReserved
                    ? undefined
                    : translate(`board:lifeControls.hint.${rules.id}`, { identity, delta })
              }
              accessibilityActions={
                locked || plantedReserved
                  ? undefined
                  : [
                      {
                        name: "longpress",
                        label: translate(`board:lifeControls.moreControls.${rules.id}`, {
                          identity,
                        }),
                      },
                    ]
              }
              style={({ pressed }) => [
                ...zoneBaseStyle,
                pressed &&
                  !disabled &&
                  !locked && { backgroundColor: overlayTint(foreground, 0.14) },
              ]}
              delayLongPress={450}
              onPressIn={() => {
                if (locked || plantedReserved) return
                longPressHandled.current = null
                onPreview?.(delta)
                clearTimeout(previewTimer.current)
                previewTimer.current = setTimeout(endPreview, TAP_PREVIEW_MS)
              }}
              onPressOut={endPreview}
              onLongPress={() => {
                if (locked || plantedReserved) return
                longPressHandled.current = direction
                endPreview()
                onOpenEditor?.()
              }}
              onAccessibilityAction={({ nativeEvent }) => {
                if (plantedReserved) return
                if (nativeEvent.actionName === "longpress") onOpenEditor?.()
              }}
              onPress={() => {
                if (locked) {
                  bump(direction === -1 ? minusBump : plusBump)
                  return
                }
                if (plantedReserved && plantedAttack) {
                  triggerStab()
                  plantedAttack.onHit(primaryPower)
                  return
                }
                if (longPressHandled.current === direction) {
                  longPressHandled.current = null
                  return
                }
                // why: onPressOut can land after onPress; clearing here keeps a tap from counting twice.
                endPreview()
                onChange(delta)
              }}
            >
              <Animated.View style={direction === -1 ? minusBumpStyle : plusBumpStyle}>
                <Animated.View
                  ref={
                    direction === -1 && playerId ? anchors?.(flingKey.minus(playerId)) : undefined
                  }
                  style={[
                    outlined
                      ? { width: targetOutlineSize, height: targetOutlineSize, ...$centered }
                      : undefined,
                    direction === -1 && plantPullStyle,
                  ]}
                >
                  <>
                    {outlined ? (
                      <View
                        testID={`life-seat-${seatNumber}-outline`}
                        pointerEvents="none"
                        style={[
                          StyleSheet.absoluteFill,
                          $targetOutline,
                          { borderRadius: targetOutlineSize / 2, borderColor: targetInk },
                        ]}
                      />
                    ) : null}
                    <Text
                      text={feedback}
                      maxFontSizeMultiplier={1.3}
                      numberOfLines={1}
                      style={[
                        themed(compact ? $compactGlyph : $glyph),
                        deltaSize !== undefined && { fontSize: deltaSize },
                        overhang
                          ? {
                              transform: [
                                { translateY: pinsToTopEdge ? overhang : -overhang },
                                { rotate: `${contentRotation}deg` },
                              ],
                            }
                          : glyphLift
                            ? {
                                transform: contentRotation
                                  ? [{ rotate: `${contentRotation}deg` }, { translateY: glyphLift }]
                                  : [{ translateY: glyphLift }],
                              }
                            : contentRotationStyle,
                        { color: foreground },
                        locked && $lockedGlyph,
                      ]}
                    />
                  </>
                </Animated.View>
              </Animated.View>
            </BoardPressable>
          )
        })}
      </View>
      {!plantedOnly && totalInk && onOpenEditor && zonesSize.width > 0 && !disabled && !locked ? (
        // why: the total is the first thing people tap, so it opens the editor instead of landing on the − or + half under it.
        <BoardPressable
          testID={`life-total-target-seat-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={translate(`board:lifeControls.moreControls.${rules.id}`, {
            identity,
          })}
          onPress={onOpenEditor}
          style={({ pressed }) => [
            themed($totalTarget),
            totalTargetBox(totalInk, zonesSize, contentRotation, fontScale),
            pressed && { backgroundColor: overlayTint(foreground, 0.14) },
          ]}
        />
      ) : null}
    </View>
  )
}

const $totalTarget: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.xxxl,
  position: "absolute",
})

const $zones: ThemedStyle<ViewStyle> = () => ({
  ...StyleSheet.absoluteFill,
  flexDirection: "row",
})
const $zonesFacingLeft: ThemedStyle<ViewStyle> = () => ({
  ...StyleSheet.absoluteFill,
  flexDirection: "column",
})
const $zonesFacingRight: ThemedStyle<ViewStyle> = () => ({
  ...StyleSheet.absoluteFill,
  flexDirection: "column-reverse",
})

const $zone: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
})

const $zoneLeft: ThemedStyle<ViewStyle> = () => ({ alignItems: "flex-start" })
const $zoneRight: ThemedStyle<ViewStyle> = () => ({ alignItems: "flex-end" })
const $zoneSidewaysTop: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  justifyContent: "flex-start",
  paddingHorizontal: 0,
  paddingVertical: spacing.xs,
})
const $zoneSidewaysBottom: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  justifyContent: "flex-end",
  paddingHorizontal: 0,
  paddingVertical: spacing.xs,
})

const GLYPH_SIZE = 44
const COMPACT_GLYPH_SIZE = 30
// why: Rubik Regular's − and + ink sits below the vertical middle of its line box (measured on iOS, derived from Rubik's metrics elsewhere), so lifting it keeps the glyph centered in its box and target ring.
const SIGN_INK_DROP = Platform.select({ ios: 0.018, android: 0.018, default: 0.0425 })

const $glyph: ThemedStyle<TextStyle> = () => ({
  fontSize: GLYPH_SIZE,
  lineHeight: LIFE_GLYPH_LINE_HEIGHT,
})

const $compactGlyph: ThemedStyle<TextStyle> = () => ({
  fontSize: COMPACT_GLYPH_SIZE,
  lineHeight: COMPACT_LIFE_GLYPH_LINE_HEIGHT,
})

const $lockedGlyph: TextStyle = { opacity: 0.25 }
// why: the outline fills a box the glyph is centered in, so it stays round when the glyph turns with the seat.
const $centered: ViewStyle = { alignItems: "center", justifyContent: "center" }
const $targetOutline: ViewStyle = { borderWidth: 2 }

const STAB_DISTANCE = 10
const PLANT_PULL_SPRING = { damping: 16, stiffness: 220, mass: 0.75 }

const $plantedCluster: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  // why: symmetric top/bottom room keeps the primary pill dead-level with the resting − while keeping the secondary row above it inside the view's hit bounds.
  paddingVertical: 30,
}
const $plantedPrimaryPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 5,
  paddingHorizontal: 10,
  minHeight: 36,
  borderRadius: 999,
  backgroundColor: "rgba(14, 16, 22, 0.88)",
  borderWidth: 1.5,
  shadowColor: "#000000",
  shadowOpacity: 0.3,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 5,
}
const $plantedPrimaryPillCompact: ViewStyle = {
  paddingHorizontal: 8,
  minHeight: 32,
  gap: 4,
}
const $plantedRowReverse: ViewStyle = { flexDirection: "row-reverse" }
const $plantedPrimaryText: TextStyle = {
  color: "#FFFFFF",
  fontSize: 18,
  lineHeight: 22,
}
const $plantedPrimaryTextCompact: TextStyle = {
  fontSize: 16,
  lineHeight: 19,
}
const $plantedSecondaryRow: ViewStyle = {
  position: "absolute",
  top: 0,
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
}
const $plantedSecondaryPill: ViewStyle = {
  paddingHorizontal: 9,
  height: 24,
  borderRadius: 999,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "rgba(14, 16, 22, 0.78)",
  borderWidth: 1,
  borderColor: "rgba(255, 255, 255, 0.28)",
}
const $plantedSecondaryText: TextStyle = {
  color: "#FFFFFF",
  lineHeight: 14,
}
const $plantedDismissPill: ViewStyle = {
  width: 24,
  height: 24,
  borderRadius: 12,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "rgba(14, 16, 22, 0.72)",
  borderWidth: 1,
  borderColor: "rgba(255, 255, 255, 0.22)",
}
const $plantedPressed: ViewStyle = { opacity: 0.75, transform: [{ scale: 0.94 }] }
