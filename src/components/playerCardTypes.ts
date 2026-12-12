import { Platform } from "react-native"
import { FadeIn, LinearTransition, ReduceMotion } from "react-native-reanimated"

import { radius } from "@/theme/radius"
import { useReducedMotion } from "@/utils/useReducedMotion"

export type LifeCardContentRotation = -90 | 0 | 90 | 180

/** why: the seat panel's Close lands here, the name row's start at its vertical middle, in the seat's turned content box. */
export type SeatNameSpot = { x: number; y: number }
export type LifeCardMenuCorner = "topLeft" | "topRight" | "bottomLeft" | "bottomRight"
export type LifeCardMenuEdge = "top" | "bottom" | "left" | "right"

export type LifeCardEdge = "top" | "bottom" | "left" | "right"

export interface LifeCardCorner {
  edge: LifeCardEdge
  side: LifeCardEdge
  size: number
}

export interface LifeCardContentInsets extends Record<LifeCardEdge, number> {
  cutout?: LifeCardCorner
  // why: tabs are shallower than a camera hole, so the bench and full-seat overlays would give up room for nothing if they cleared them too.
  tabCorners?: readonly LifeCardCorner[]
}

export type LifeCardScreenEdges = Record<LifeCardEdge, boolean>

/** why: the turn chip and the seat fill hand off together in one beat. */
export const HANDOFF_MS = 300
export const NAME_OUT_MS = 150

export const seatCardRadius = (compact?: boolean) => (compact ? radius.xxl : radius.xxxl)

/** why: a full-seat overlay lays out whole rows and grids, so instead of stepping one row around a corner camera hole it stops at the hole's side, as screens stop at the iPhone Duo's rail. */
export function clearOfCutout(insets?: LifeCardContentInsets): LifeCardContentInsets | undefined {
  if (!insets?.cutout) return insets
  const { cutout, ...edges } = insets
  return { ...edges, [cutout.edge]: Math.max(edges[cutout.edge], cutout.size) }
}

export function lifeCardContentInsetStyle(insets?: LifeCardContentInsets): {
  paddingTop: number
  paddingBottom: number
  paddingLeft: number
  paddingRight: number
} {
  return {
    paddingTop: insets?.top ?? 0,
    paddingBottom: insets?.bottom ?? 0,
    paddingLeft: insets?.left ?? 0,
    paddingRight: insets?.right ?? 0,
  }
}

export const LIFE_TARGET_SIZE = 200
export const COMPACT_LIFE_TARGET_SIZE = 140
export const LIFE_TARGET_TEXT_INSET = 8
export const LIFE_MAX_FONT_SCALE = 1.3

export const LIFE_DIGIT_ASPECT = 0.62
export const LIFE_LINE_HEIGHT_RATIO = 1.1
export const LIFE_FONT_MIN = 12
export const LIFE_FONT_MAX = 160
export const LIFE_FONT_SIZE = 120
export const COMPACT_LIFE_FONT_SIZE = 84

export const SCREEN_CORNER_CLEARANCE = 24
/** why: iOS reserves a margin around a camera cutout, so the hole itself ends at least this far inside its inset. */
export const CUTOUT_ENDS_INSIDE_INSET = 11
export const TUCKS_INTO_SCREEN_CORNERS = Platform.OS !== "web"

export function cornerOffset(
  gap: number,
  edge: LifeCardEdge,
  side: LifeCardEdge,
  insets?: LifeCardContentInsets,
  screenEdges?: LifeCardScreenEdges,
) {
  const step = cornerStep(cornerObstacles(insets), edge, side)
  if (step > 0) return gap + step
  const inset = insets?.[edge] ?? 0
  const screenCorner = !!screenEdges?.[edge] && !!screenEdges[side]
  return screenCorner ? Math.min(gap + inset, Math.max(gap, SCREEN_CORNER_CLEARANCE)) : gap + inset
}

export function cornerObstacles(insets?: LifeCardContentInsets) {
  return [insets?.cutout, ...(insets?.tabCorners ?? [])]
}

export function cornerStep(
  corners: readonly (LifeCardCorner | undefined)[],
  edge: LifeCardEdge,
  side: LifeCardEdge,
) {
  return Math.max(
    0,
    ...corners.map((corner) => (corner?.edge === edge && corner.side === side ? corner.size : 0)),
  )
}

// why: Reanimated reads the system setting only at startup, so the live preference gates this instead.
const CORNER_SLIDE = LinearTransition.duration(220).reduceMotion(ReduceMotion.Never)

/** why: web layout transitions animate size by scaling the row, stretching the name, so web moves chrome at once. */
export function useCornerSlide() {
  return useReducedMotion() === false && Platform.OS !== "web" ? CORNER_SLIDE : undefined
}

/** why: a seat turning sideways or upright remounts its corner layer; the fade covers the swap instead of a snap. */
export const CORNER_LAYER_IN = FadeIn.duration(HANDOFF_MS)

export const LIFE_GLYPH_LINE_HEIGHT = 50
export const COMPACT_LIFE_GLYPH_LINE_HEIGHT = 34

export function getLifeLineHeight(fontSize: number) {
  return Math.ceil(fontSize * LIFE_LINE_HEIGHT_RATIO)
}

export function getLifeFontSizeThatFits(input: {
  availableWidth: number
  availableHeight: number
  digits: number
  fontScale: number
}): number {
  const scale = Math.min(Math.max(input.fontScale, 0.1), LIFE_MAX_FONT_SCALE)
  const byWidth = input.availableWidth / (Math.max(input.digits, 2) * LIFE_DIGIT_ASPECT * scale)
  const byHeight = input.availableHeight / (LIFE_LINE_HEIGHT_RATIO * scale)
  return Math.max(LIFE_FONT_MIN, Math.min(LIFE_FONT_MAX, Math.floor(Math.min(byWidth, byHeight))))
}

const DELTA_FONT_MIN = 12
const DELTA_LIFE_GAP = 4

function lifeTextScale(fontScale: number) {
  return Math.min(Math.max(fontScale, 0.1), LIFE_MAX_FONT_SCALE)
}

export function getDeltaTextWidth(text: string, fontSize: number, fontScale: number) {
  return text.length * LIFE_DIGIT_ASPECT * fontSize * lifeTextScale(fontScale)
}

export function getDeltaFontSizeThatFits(input: {
  text: string
  baseSize: number
  run: number
  inset: number
  lifeFontSize: number
  lifeDigits: number
  fontScale: number
}): number {
  if (!(input.run > 0)) return input.baseSize
  const lifeWidth =
    input.lifeDigits * LIFE_DIGIT_ASPECT * input.lifeFontSize * lifeTextScale(input.fontScale)
  const room = input.run / 2 - lifeWidth / 2 - input.inset - DELTA_LIFE_GAP
  const fits = room / getDeltaTextWidth(input.text, 1, input.fontScale)
  return Math.max(DELTA_FONT_MIN, Math.min(input.baseSize, Math.floor(fits)))
}

export function getLifeTargetTextSpace(targetSize: number) {
  return Math.max(targetSize - LIFE_TARGET_TEXT_INSET * 2, 1)
}
