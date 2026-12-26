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
import { DIGIT_INK_HEIGHT, lifeInk, type ReadoutInk } from "./commanderDamageLayout"
import { flingKey, useFlingAnchors } from "./CommanderFling"
import {
  COMPACT_LIFE_GLYPH_LINE_HEIGHT,
  getDeltaFontSizeThatFits,
  getDeltaTextWidth,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_MAX_FONT_SCALE,
  type LifeCardContentInsets,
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
  /** why: the card's screen insets in box coords; a sign floors past the inset its own box edge carries while the total leaves room (signFloor). */
  contentInsets?: LifeCardContentInsets
  cardSize?: { width: number; height: number }
  system?: PlaySystemId
  recentDelta?: RecentDelta
  pendingDelta?: number
  lifeFontSize?: number
  lifeDigits?: number
  /** why: the commander grid's box on the card; a planted pill moves off it on a short seat. */
  gridBounds?: LayoutRectangle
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

function sidewaysZoneEdge(pinsToTopEdge: boolean): LifeCardEdge {
  return pinsToTopEdge ? "top" : "bottom"
}

/** why: a sign clears the system UI at its card edge, but a short seat (ten players) hasn't the room, and a sign near the edge beats one hidden behind the total. */
export function signFloor(input: {
  edgeInset: number
  minimum: number
  gap: number
  run: number
  lifeWidth: number
  signLength: number
}) {
  const { edgeInset, minimum, gap, run, lifeWidth, signLength } = input
  const floor = edgeInset + gap
  if (run <= 0 || lifeWidth <= 0) return Math.max(minimum, floor)
  return Math.max(minimum, Math.min(floor, (run - lifeWidth) / 2 - signLength))
}

export function totalTargetBox(
  ink: ReadoutInk,
  zones: { width: number; height: number },
  rotation: LifeCardContentRotation,
  fontScale: number,
  clearStart?: number,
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
  const box = {
    left: (zones.width - width) / 2 - y * Math.round(Math.sin(radians)),
    top: (zones.height - height) / 2 + y * Math.round(Math.cos(radians)),
    width,
    height,
  }
  if (clearStart === undefined) return box
  if (rotation === 90) {
    const top = Math.max(box.top, clearStart)
    return { ...box, top, height: Math.max(0, box.top + box.height - top) }
  }
  if (rotation === -90) {
    const bottom = Math.min(box.top + box.height, zones.height - clearStart)
    return { ...box, height: Math.max(0, bottom - box.top) }
  }
  const left = Math.max(box.left, clearStart)
  return { ...box, left, width: Math.max(0, box.left + box.width - left) }
}

const PLANT_LIFE_GAP = 10
const PLANT_LIFE_GAP_COMPACT = 8
const PLANT_TIGHT_EDGE_INSET = 4
const PLANT_MIN_SCALE = 0.5
const PLANT_MIN_TARGET = 44
const PLANT_GRID_GAP = 5
/** why: a five-player side seat on a 390pt phone keeps the row by shrinking it slightly; below this the sword reads smaller than the stacked pill's. */
const PLANT_ROW_MIN_SCALE = 0.8
/** why: the × sits where the − was, so a run of taps that began in flight lands on it; within this pause those taps still deal damage. */
const PLANT_BURST_MS = 500
/** why: covers the pull-in spring plus a press that began before the landing. */
const PLANT_SETTLE_MS = 400
const MAX_PLANT_PULL = 56
const MAX_PLANT_PULL_SIDEWAYS = 44

export function shouldStackPlantedPill(input: {
  run: number
  edgeInset: number
  lifeWidth: number
  horizontalPillWidth: number
  compact?: boolean
}) {
  const { run, edgeInset, lifeWidth, horizontalPillWidth, compact } = input
  if (!(run > 0) || !(horizontalPillWidth > 0)) return false
  const lifeStart = Math.max(0, (run - lifeWidth) / 2)
  const targetEdge = Math.min(edgeInset, PLANT_TIGHT_EDGE_INSET)
  const tightGap = Math.min(
    compact ? PLANT_LIFE_GAP_COMPACT : PLANT_LIFE_GAP,
    PLANT_TIGHT_EDGE_INSET,
  )
  return lifeStart - targetEdge - tightGap < horizontalPillWidth * PLANT_ROW_MIN_SCALE
}

type Box = { left: number; top: number; width: number; height: number }

/** why: a box on the card, seen in the planted controls' frame, which turns with a sideways seat. */
function boxInFrame(
  { x, y, width, height }: LayoutRectangle,
  card: { width: number; height: number },
  rotation: LifeCardContentRotation,
): Box {
  if (rotation === 90) return { left: y, top: card.width - x - width, width: height, height: width }
  if (rotation === -90)
    return { left: card.height - y - height, top: x, width: height, height: width }
  return { left: x, top: y, width, height }
}

/** why: on a short wide seat the commander grid reaches up over a sign's line. This is where it starts and ends, measured in from that sign's edge, or undefined when it stays off the line. */
function signGridReach(
  grid: Box,
  direction: -1 | 1,
  { run, crossRun, lineHeight }: { run: number; crossRun: number; lineHeight: number },
) {
  if (Math.abs(grid.top + grid.height / 2 - crossRun / 2) >= (grid.height + lineHeight) / 2) return
  const end = grid.left + grid.width
  return direction === -1 ? { start: grid.left, end } : { start: run - end, end: run - grid.left }
}

/** why: on a short seat the commander grid reaches up beside the total, so the pill moves toward the reader's top until it clears the grid, as far as `room` allows. */
export function plantedLift(pill: Box, grid: Box | undefined, room: number) {
  if (!grid || pill.left >= grid.left + grid.width || pill.left + pill.width <= grid.left) return 0
  const overlap = pill.top + pill.height + PLANT_GRID_GAP - grid.top
  return Math.max(0, Math.min(overlap, room))
}

/** why: splits the joined pill at its line, in the reader's coordinates. Each half's touch target grows away from the line, never over it, so a fast −1 can't close the attack; the ×'s runs out to the card edge. `flipped` is a seat read upside down in those coordinates, whose top is the pill's bottom. */
export function plantedHalves(input: {
  pill: Box
  split: number
  stacked: boolean
  flipped: boolean
}): Record<"dismiss" | "hit", { part: Box; target: Box }> {
  const { pill, split, stacked, flipped } = input
  const right = pill.left + pill.width
  if (stacked) {
    const bottom = pill.top + pill.height
    const line = flipped ? bottom - split : pill.top + split
    const reach = Math.max(PLANT_MIN_TARGET, split)
    const above = { ...pill, height: line - pill.top }
    const below = { ...pill, top: line, height: bottom - line }
    const target = { left: 0, width: right }
    return flipped
      ? {
          dismiss: { part: below, target: { ...target, top: line, height: reach } },
          hit: { part: above, target: { ...above, ...target } },
        }
      : {
          dismiss: { part: above, target: { ...target, top: line - reach, height: reach } },
          hit: { part: below, target: { ...below, ...target } },
        }
  }
  const line = pill.left + split
  const height = Math.max(PLANT_MIN_TARGET, pill.height)
  const tall = { top: pill.top - (height - pill.height) / 2, height }
  const hit = { ...pill, left: line, width: right - line }
  return {
    dismiss: { part: { ...pill, width: split }, target: { ...tall, left: 0, width: line } },
    hit: { part: hit, target: { ...hit, ...tall } },
  }
}

/** why: a planted pill replaces − on one edge of the card; sizing pull, outer edge, and tight-seat scale against the life readout and cross-axis height keeps the pill clear of the total and inside the card across every size and rotation. */
export function plantedPlacement(input: {
  run: number
  crossRun?: number
  edgeInset: number
  lifeWidth: number
  pillWidth: number
  clusterHeight: number
  sideways: boolean
  compact?: boolean
}): {
  pull: number
  scale: number
  outerEdge: number
  innerEdge: number
  clearance: number
} {
  const {
    run,
    crossRun = 0,
    edgeInset,
    lifeWidth,
    pillWidth,
    clusterHeight,
    sideways,
    compact,
  } = input
  const crossScale =
    crossRun > 0 && clusterHeight > crossRun
      ? Math.max(PLANT_MIN_SCALE, crossRun / clusterHeight)
      : 1
  if (!(run > 0) || !(pillWidth > 0)) {
    const visualAlong = pillWidth * crossScale
    return {
      pull: 0,
      scale: crossScale,
      outerEdge: edgeInset,
      innerEdge: edgeInset + Math.max(visualAlong, 0),
      clearance: STAB_DISTANCE,
    }
  }
  const lifeStart = Math.max(0, (run - lifeWidth) / 2)
  const gap = compact ? PLANT_LIFE_GAP_COMPACT : PLANT_LIFE_GAP
  const availableRoom = lifeStart - edgeInset
  if (availableRoom >= pillWidth * crossScale + gap) {
    const visualAlong = pillWidth * crossScale
    const slack = availableRoom - visualAlong
    const maxPull = slack - gap
    const cap = sideways ? MAX_PLANT_PULL_SIDEWAYS : MAX_PLANT_PULL
    const pull = Math.max(0, Math.min(cap, Math.floor(maxPull), Math.round(slack / 2)))
    const outerEdge = edgeInset + pull
    const innerEdge = outerEdge + visualAlong
    return {
      pull,
      scale: crossScale,
      outerEdge,
      innerEdge,
      clearance: Math.max(0, lifeStart - innerEdge),
    }
  }
  const targetEdge = Math.min(edgeInset, PLANT_TIGHT_EDGE_INSET)
  const tightGap = Math.min(gap, PLANT_TIGHT_EDGE_INSET)
  const tightRoom = Math.max(0, lifeStart - targetEdge - tightGap)
  const alongScale = Math.max(PLANT_MIN_SCALE, Math.min(1, tightRoom / pillWidth))
  const scale = Math.min(alongScale, crossScale)
  const visualAlong = pillWidth * scale
  const desiredEdge = Math.max(targetEdge, Math.min(edgeInset, lifeStart - tightGap - visualAlong))
  const innerEdge = desiredEdge + visualAlong
  return {
    pull: 0,
    scale,
    outerEdge: desiredEdge,
    innerEdge,
    clearance: Math.max(0, lifeStart - innerEdge),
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
  contentInsets,
  cardSize,
  system,
  recentDelta: recentDeltaStore = NO_RECENT_DELTA,
  pendingDelta = 0,
  lifeFontSize = 0,
  lifeDigits = 0,
  gridBounds,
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
  const [zonesSize, setZonesSize] = useState(() => cardSize ?? { width: 0, height: 0 })
  const [plantedPrimarySize, setPlantedPrimarySize] = useState<{
    width: number
    height: number
    stacked: boolean
  }>()
  const recentDelta =
    useSyncExternalStore(recentDeltaStore.subscribe, recentDeltaStore.get) + pendingDelta
  const longPressHandled = useRef<LifeDelta | null>(null)
  const plantedLandedAt = useRef(0)
  const landingTapAt = useRef(0)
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
  const glyphInk = DIGIT_INK_HEIGHT * glyphSize * glyphScale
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
  const plantedShown = plantedLanded && !locked && (plantedOnly || !disabled)
  if (!plantedShown && plantedPrimarySize !== undefined) setPlantedPrimarySize(undefined)
  const primaryPower = plantedAttack?.power && plantedAttack.power > 1 ? plantedAttack.power : 1
  const hasPowerOption = primaryPower > 1
  const powerExtraDigits = Math.max(0, String(primaryPower).length - 1)
  const horizontalPillWidth = (compact ? 79 : 94) + powerExtraDigits * (compact ? 9 : 10)
  const run = sideways ? zonesSize.height : zonesSize.width
  const crossRun = sideways ? zonesSize.width : zonesSize.height
  const lifeWidth = totalInk
    ? totalInk.width * glyphScale
    : lifeFontSize > 0 && lifeDigits > 0
      ? lifeInk(lifeFontSize * glyphScale, lifeDigits).width
      : 0
  const plantStacked = shouldStackPlantedPill({
    run,
    edgeInset: spacing.xs,
    lifeWidth,
    horizontalPillWidth,
    compact,
  })
  const activePrimarySize =
    plantedPrimarySize?.stacked === plantStacked ? plantedPrimarySize : undefined
  const primaryWidth =
    activePrimarySize?.width ?? (plantStacked ? 33 + powerExtraDigits * 8 : horizontalPillWidth)
  const primaryHeight = activePrimarySize?.height ?? (plantStacked ? 68 : compact ? 34 : 38)
  const plantLayout = plantedPlacement({
    run,
    crossRun,
    edgeInset: spacing.xs,
    lifeWidth,
    pillWidth: primaryWidth,
    clusterHeight: primaryHeight + (hasPowerOption ? 2 * (PLANT_ONE_HEIGHT + PLANT_ONE_GAP) : 0),
    sideways,
    compact,
  })
  const flipped = contentRotation === 180
  const plantedOneRoom = hasPowerOption ? (PLANT_ONE_GAP + PLANT_ONE_HEIGHT) * plantLayout.scale : 0
  const centeredPill: Box = {
    left: plantLayout.outerEdge,
    top: (crossRun - primaryHeight * plantLayout.scale) / 2,
    width: primaryWidth * plantLayout.scale,
    height: primaryHeight * plantLayout.scale,
  }
  // why: on the reader's top side, clear of the commander grid at the foot; a stacked pill has its × there, so the option goes by the amount and the pair lifts together.
  const plantedOneAbove = plantStacked === flipped
  const grid = gridBounds && boxInFrame(gridBounds, zonesSize, contentRotation)
  // why: a seat read upside down keeps its grid by the +, out of the pill's way.
  const plantedLifted =
    grid && !flipped
      ? plantedLift(
          plantedOneAbove
            ? centeredPill
            : { ...centeredPill, height: centeredPill.height + plantedOneRoom },
          grid,
          centeredPill.top - (plantedOneAbove ? plantedOneRoom : 0) - PLANT_TIGHT_EDGE_INSET,
        )
      : 0
  const plantedPill = { ...centeredPill, top: centeredPill.top - plantedLifted }
  const plantedHalf = plantedHalves({
    pill: plantedPill,
    split: (compact || plantStacked ? PLANT_SPLIT_COMPACT : PLANT_SPLIT) * plantLayout.scale,
    stacked: plantStacked,
    flipped,
  })
  const plantedOneOffset =
    plantedPill.height / 2 + (PLANT_ONE_GAP + PLANT_ONE_HEIGHT / 2) * plantLayout.scale
  const plantedOneBox: ViewStyle = {
    left: plantedHalf.hit.part.left + (plantedHalf.hit.part.width - PLANT_ONE_WIDTH) / 2,
    top:
      plantedPill.top +
      (plantedPill.height - PLANT_ONE_HEIGHT) / 2 +
      (plantedOneAbove ? -plantedOneOffset : plantedOneOffset),
  }
  useEffect(() => {
    if (plantedLanded) plantedLandedAt.current = Date.now()
    plantPull.set(
      reducedMotion === false
        ? withSpring(plantedLanded ? 1 : 0, PLANT_PULL_SPRING)
        : plantedLanded
          ? 1
          : 0,
    )
  }, [plantedLanded, reducedMotion, plantPull])
  const plantPullStyle = useAnimatedStyle(() => {
    return { transform: [{ translateX: (plantPull.value - 1) * plantLayout.pull }] }
  })
  const stabDistance = Math.min(STAB_DISTANCE, plantLayout.clearance / plantLayout.scale)
  const plantStabStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: plantStab.value * stabDistance }],
  }))
  const triggerStab = useCallback(() => {
    if (reducedMotion !== false) return
    plantStab.set(
      withSequence(
        withTiming(1, { duration: 55, easing: Easing.out(Easing.quad) }),
        withSpring(0, { damping: 14, stiffness: 260, mass: 0.6 }),
      ),
    )
  }, [reducedMotion, plantStab])
  function hitPlanted(amount: number) {
    // why: until the pill settles, a fast run of taps can cross either half as it slides under the finger.
    const now = Date.now()
    const settled = plantedLanded && now - plantedLandedAt.current >= PLANT_SETTLE_MS
    landingTapAt.current = settled ? 0 : now
    triggerStab()
    plantedAttack?.onHit(amount)
  }
  function pressPlantedDismiss() {
    const now = Date.now()
    if (now - landingTapAt.current < PLANT_BURST_MS) {
      hitPlanted(primaryPower)
      landingTapAt.current = now
      return
    }
    plantedAttack?.onDismiss()
  }
  const minusBumpStyle = useAnimatedStyle(() =>
    bumpStyle(minusBump.value, -1, reducedMotion, contentRotation),
  )
  const plusBumpStyle = useAnimatedStyle(() =>
    bumpStyle(plusBump.value, 1, reducedMotion, contentRotation),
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

  const zonesStyle = themed(
    contentRotation === 90
      ? $zonesFacingLeft
      : contentRotation === -90
        ? $zonesFacingRight
        : $zones,
  )
  const swordOutline = plantedAttack ? accessibleForeground(plantedAttack.attackerColor) : undefined
  // why: Android clips touches to every ancestor's box, so the planted controls sit in a card-sized frame turned to the reader instead of a small turned box.
  const plantedFrame: ViewStyle =
    run > 0
      ? {
          position: "absolute",
          left: (zonesSize.width - run) / 2,
          top: (zonesSize.height - crossRun) / 2,
          width: run,
          height: crossRun,
          transform: sideways ? [{ rotate: `${contentRotation}deg` }] : undefined,
        }
      : StyleSheet.absoluteFill

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, style]}>
      <View
        testID="life-control-zones"
        pointerEvents="box-none"
        onLayout={({ nativeEvent: { layout } }) =>
          setZonesSize((current) =>
            current.width === layout.width && current.height === layout.height
              ? current
              : { width: layout.width, height: layout.height },
          )
        }
        style={zonesStyle}
      >
        {HALF_CARD_ZONES.map(({ direction, glyph, edge }) => {
          const delta = direction * tapStep
          const pinsToTopEdge = direction === (contentRotation === 90 ? -1 : 1)
          const zoneEdge = sideways ? sidewaysZoneEdge(pinsToTopEdge) : edge
          const showingDelta = direction * recentDelta > 0
          const feedback = showingDelta ? formatSigned(recentDelta) : glyph
          // why: a delta wider than the glyph would cross the ring, so the ring shows only around the − glyph.
          const outlined = !!targetInk && direction === -1 && !disabled && !locked && !showingDelta
          const restReach = outlined
            ? targetOutlineSize
            : sideways
              ? (lineHeight + glyphInk) / 2
              : glyphInk
          const floorPast = (edgeInset: number) =>
            signFloor({
              edgeInset,
              minimum: spacing.xs,
              gap: spacing.xxs,
              run,
              lifeWidth,
              signLength: restReach,
            })
          // why: zoneEdge is the box edge every rotation pins the glyph to.
          const edgeFloor = floorPast(contentInsets?.[zoneEdge] ?? 0)
          // why: the grid takes touches a little past its cells, so the sign clears that too.
          const gridReach = grid && signGridReach(grid, direction, { run, crossRun, lineHeight })
          const glyphFloor =
            gridReach && gridReach.start < edgeFloor + restReach
              ? Math.max(edgeFloor, floorPast(gridReach.end + spacing.xxs))
              : edgeFloor
          const deltaSize = showingDelta
            ? getDeltaFontSizeThatFits({
                text: feedback,
                baseSize: glyphSize,
                run,
                inset: glyphFloor,
                lifeFontSize,
                lifeDigits,
                fontScale,
              })
            : undefined
          // why: a sideways glyph turns inside its unturned box, so a delta wider than the line height would reach past the card edge; move it inward by that overhang.
          const overhang =
            sideways && deltaSize
              ? Math.max((getDeltaTextWidth(feedback, deltaSize, fontScale) - lineHeight) / 2, 0)
              : 0
          const glyphLift = !showingDelta ? -SIGN_INK_DROP * glyphSize * glyphScale : 0
          const plantedReserved =
            direction === -1 && !!plantedAttack && !locked && (plantedOnly || !disabled)
          const plantedHere = plantedReserved && plantedLanded
          const zoneBaseStyle = [
            themed($zone),
            sideways
              ? themed(pinsToTopEdge ? $zoneSidewaysTop : $zoneSidewaysBottom)
              : edge === "left"
                ? themed($zoneLeft)
                : themed($zoneRight),
            zoneEdge === "left"
              ? { paddingLeft: glyphFloor }
              : zoneEdge === "right"
                ? { paddingRight: glyphFloor }
                : zoneEdge === "top"
                  ? { paddingTop: glyphFloor }
                  : { paddingBottom: glyphFloor },
          ]
          if (plantedOnly && direction === 1) {
            return <View key={delta} pointerEvents="none" style={zoneBaseStyle} />
          }
          if (plantedOnly && !plantedHere) {
            return (
              <View key={delta} pointerEvents="none" style={zoneBaseStyle}>
                <View ref={playerId ? anchors?.(flingKey.minus(playerId)) : undefined} />
              </View>
            )
          }
          return (
            <BoardPressable
              key={delta}
              testID={lifeControlTestId(seatNumber, delta)}
              // why: Pressable writes its own `disabled` over accessibilityState, so a locked zone leaves it unset to read as disabled and still take the press.
              disabled={locked ? undefined : disabled && !plantedHere}
              // why: once the sword lands, the pill's own −1 speaks for this half; the rest of it stays tappable without a second button for screen readers.
              accessible={!plantedHere}
              aria-hidden={plantedHere}
              tabIndex={plantedHere ? -1 : undefined}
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
                  hitPlanted(primaryPower)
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
              {plantedHere ? null : (
                <Animated.View style={direction === -1 ? minusBumpStyle : plusBumpStyle}>
                  <View
                    ref={
                      direction === -1 && playerId ? anchors?.(flingKey.minus(playerId)) : undefined
                    }
                    style={
                      outlined
                        ? { width: targetOutlineSize, height: targetOutlineSize, ...$centered }
                        : undefined
                    }
                  >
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
                  </View>
                </Animated.View>
              )}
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
            totalTargetBox(
              totalInk,
              zonesSize,
              contentRotation,
              fontScale,
              plantedShown ? Math.min(run / 2, plantLayout.innerEdge) : undefined,
            ),
            pressed && { backgroundColor: overlayTint(foreground, 0.14) },
          ]}
        />
      ) : null}
      {plantedShown && plantedAttack ? (
        // why: drawn over the life-total editor target, so the planted buttons always win touches over it.
        <View
          testID={`life-seat-${seatNumber}-planted`}
          pointerEvents="box-none"
          style={plantedFrame}
        >
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, plantPullStyle]}>
            <View
              pointerEvents="none"
              // why: the buttons over the pill speak for it; without this a screen reader also stops on the bare amount.
              aria-hidden
              style={[
                $plantedPillSlot,
                {
                  left: plantedPill.left,
                  transform: [{ translateY: -plantedLifted }, { scale: plantLayout.scale }],
                },
              ]}
            >
              <Animated.View style={plantStabStyle}>
                <View
                  ref={playerId ? anchors?.(flingKey.minus(playerId)) : undefined}
                  testID={`life-seat-${seatNumber}-planted-pill`}
                  onLayout={({ nativeEvent: { layout } }) =>
                    setPlantedPrimarySize((current) =>
                      current?.width === layout.width &&
                      current.height === layout.height &&
                      current.stacked === plantStacked
                        ? current
                        : { width: layout.width, height: layout.height, stacked: plantStacked },
                    )
                  }
                  style={[
                    $plantedPill,
                    plantStacked && $plantedPillStacked,
                    plantStacked && flipped && $plantedPillStackedFlipped,
                    { borderColor: plantedAttack.attackerColor },
                  ]}
                >
                  <View
                    style={[
                      $centered,
                      plantStacked
                        ? { height: PLANT_SPLIT_COMPACT - PLANT_BORDER }
                        : {
                            width: (compact ? PLANT_SPLIT_COMPACT : PLANT_SPLIT) - PLANT_BORDER,
                            paddingLeft: PLANT_BORDER,
                          },
                    ]}
                  >
                    <Svg width={11} height={11} viewBox="0 0 12 12">
                      <Path
                        d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5"
                        stroke="#FFFFFF"
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                    </Svg>
                  </View>
                  <View style={plantStacked ? $plantedLineAcross : $plantedLine} />
                  <View
                    style={[
                      $plantedHit,
                      compact && $plantedHitCompact,
                      plantStacked && $plantedHitStacked,
                      plantStacked && flipped && $plantedPillStackedFlipped,
                    ]}
                  >
                    <Text
                      text={formatSigned(-primaryPower)}
                      weight="bold"
                      maxFontSizeMultiplier={1.2}
                      style={[
                        $plantedPrimaryText,
                        (compact || plantStacked) && $plantedPrimaryTextCompact,
                        flipped && $upsideDown,
                      ]}
                    />
                    <View style={[$plantedSword, plantStacked && $plantedSwordStacked]}>
                      <Sword
                        size={compact || plantStacked ? 24 : 27}
                        color={plantedAttack.attackerColor}
                        outline={swordOutline}
                      />
                    </View>
                  </View>
                </View>
              </Animated.View>
            </View>
            <BoardPressable
              testID={`life-seat-${seatNumber}-planted-primary`}
              accessibilityRole="button"
              accessibilityLabel={labelFor(-primaryPower)}
              onPress={() => hitPlanted(primaryPower)}
              style={[$plantedTarget, plantedHalf.hit.target]}
            >
              {({ pressed }) => (pressed ? <PlantedPress {...plantedHalf.hit} /> : null)}
            </BoardPressable>
            <BoardPressable
              testID={`life-seat-${seatNumber}-planted-dismiss`}
              accessibilityRole="button"
              accessibilityLabel={translate("common:done")}
              onPress={pressPlantedDismiss}
              style={[$plantedTarget, plantedHalf.dismiss.target]}
            >
              {({ pressed }) => (pressed ? <PlantedPress {...plantedHalf.dismiss} /> : null)}
            </BoardPressable>
            {hasPowerOption ? (
              <BoardPressable
                testID={`life-seat-${seatNumber}-planted-one`}
                accessibilityRole="button"
                accessibilityLabel={labelFor(-1)}
                hitSlop={{
                  top: plantedOneAbove ? 12 : 0,
                  bottom: plantedOneAbove ? 0 : 12,
                  left: 6,
                  right: 6,
                }}
                onPress={() => hitPlanted(1)}
                style={({ pressed }) => [
                  $plantedOne,
                  plantedOneBox,
                  { transform: [{ scale: plantLayout.scale }] },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text
                  text={formatSigned(-1)}
                  size="xs"
                  weight="bold"
                  maxFontSizeMultiplier={1.2}
                  style={[$plantedOneText, flipped && $upsideDown]}
                />
              </BoardPressable>
            ) : null}
          </Animated.View>
        </View>
      ) : null}
    </View>
  )
}

/** why: the touch target is larger than the half it stands for, so the press lights only that half of the pill. */
function PlantedPress({ part, target }: { part: Box; target: Box }) {
  return (
    <View
      style={[
        $plantedPress,
        {
          left: part.left - target.left,
          top: part.top - target.top,
          width: part.width,
          height: part.height,
        },
      ]}
    />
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
const PLANT_PULL_SPRING = { damping: 18, stiffness: 220, mass: 0.75, overshootClamping: true }
const PLANT_BORDER = 1.5
// why: how far the line sits from the pill's × end, border included.
const PLANT_SPLIT = 31
const PLANT_SPLIT_COMPACT = 26
const PLANT_ONE_WIDTH = 36
const PLANT_ONE_HEIGHT = 24
const PLANT_ONE_GAP = 4

const $plantedPillSlot: ViewStyle = {
  position: "absolute",
  top: 0,
  bottom: 0,
  justifyContent: "center",
  transformOrigin: "left center",
}
const $plantedPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "stretch",
  borderRadius: 999,
  backgroundColor: "rgba(14, 16, 22, 0.88)",
  borderWidth: PLANT_BORDER,
  shadowColor: "#000000",
  shadowOpacity: 0.3,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 5,
}
const $plantedPillStacked: ViewStyle = { flexDirection: "column", borderRadius: 14 }
const $plantedPillStackedFlipped: ViewStyle = { flexDirection: "column-reverse" }
const $plantedLine: ViewStyle = { width: 1, backgroundColor: "rgba(255, 255, 255, 0.28)" }
const $plantedLineAcross: ViewStyle = { ...$plantedLine, width: undefined, height: 1 }
const $plantedHit: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  minHeight: 35,
  paddingLeft: 6,
  paddingRight: 5,
}
const $plantedHitCompact: ViewStyle = { minHeight: 31, paddingLeft: 4, paddingRight: 3 }
const $plantedHitStacked: ViewStyle = {
  flexDirection: "column",
  minHeight: 0,
  paddingLeft: 3,
  paddingRight: 3,
  paddingVertical: 3,
}
const $plantedSword: ViewStyle = { transform: [{ rotate: "90deg" }] }
// why: a sword on its side leaves half its square box empty above and below.
const $plantedSwordStacked: ViewStyle = { marginVertical: -5 }
const $upsideDown: TextStyle = { transform: [{ rotate: "180deg" }] }
const $plantedPrimaryText: TextStyle = {
  color: "#FFFFFF",
  fontSize: 18,
  lineHeight: 22,
}
const $plantedPrimaryTextCompact: TextStyle = {
  fontSize: 16,
  lineHeight: 19,
}
const $plantedTarget: ViewStyle = { position: "absolute" }
const $plantedPress: ViewStyle = {
  position: "absolute",
  borderRadius: 14,
  backgroundColor: "rgba(255, 255, 255, 0.18)",
}
const $plantedOne: ViewStyle = {
  position: "absolute",
  width: PLANT_ONE_WIDTH,
  height: PLANT_ONE_HEIGHT,
  borderRadius: 999,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "rgba(14, 16, 22, 0.78)",
  borderWidth: 1,
  borderColor: "rgba(255, 255, 255, 0.28)",
}
const $plantedOneText: TextStyle = {
  color: "#FFFFFF",
  lineHeight: 14,
}
