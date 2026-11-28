import { createContext } from "react"

import { spacing } from "@/theme/spacing"

import type { LifeCardEdge, LifeCardMenuCorner } from "./playerCardTypes"

export const MENU_BUTTON_SIZE = 80
export const COMPACT_MENU_BUTTON_SIZE = 70

export const PENTAGON_SIDES = 5
export const PENTAGON_VIEWBOX = 100
export const PENTAGON_RADIUS = 46
export const PENTAGON_CORNER_RADIUS = 9
export const PENTAGON_STROKE_WIDTH = 7

export interface Point {
  x: number
  y: number
}

export interface SoftCorner {
  enter: Point
  tip: Point
  exit: Point
}

export function towards(from: Point, to: Point, share: number): Point {
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share }
}

export function buildSoftCorners(input: {
  sides: number
  center: number
  radius: number
  cornerRadius: number
}): SoftCorner[] {
  const pointingUp = -Math.PI / 2
  const tips = Array.from({ length: input.sides }, (_, corner) => {
    const angle = pointingUp + (Math.PI * 2 * corner) / input.sides
    return {
      x: input.center + input.radius * Math.cos(angle),
      y: input.center + input.radius * Math.sin(angle),
    }
  })
  const sideLength = 2 * input.radius * Math.sin(Math.PI / input.sides)
  const share = Math.min(input.cornerRadius / sideLength, 0.45)
  return tips.map((tip, corner) => ({
    enter: towards(tip, tips[(corner + input.sides - 1) % input.sides], share),
    tip,
    exit: towards(tip, tips[(corner + 1) % input.sides], share),
  }))
}

export const PENTAGON_CORNERS = buildSoftCorners({
  sides: PENTAGON_SIDES,
  center: PENTAGON_VIEWBOX / 2,
  radius: PENTAGON_RADIUS,
  cornerRadius: PENTAGON_CORNER_RADIUS,
})

/** why: seats clear the closed pentagon as the board draws it, so they need the board edge its apex points at and its button size. */
export interface MenuPentagon {
  apex: LifeCardEdge
  size: number
}

/** why: GameBoardStage decides the pentagon's size and which way it faces; seats read both here instead of guessing from their own size. */
export const MenuPentagonContext = createContext<MenuPentagon>({
  apex: "top",
  size: MENU_BUTTON_SIZE,
})

/** why: one gap between the drawn pentagon and any control beside it. */
export const MENU_GAP = 6
// why: the pentagon centers on the seam between seats, so each seat's edge sits half the grid gap off its center.
const SEAM_HALF = spacing.xxs / 2

const QUARTER_TURNS: Record<LifeCardEdge, number> = { top: 0, right: 1, bottom: 2, left: 3 }
const EDGE_TURNS: readonly LifeCardEdge[] = ["top", "right", "bottom", "left"]

export function turnEdge(edge: LifeCardEdge, turns: number): LifeCardEdge {
  return EDGE_TURNS[(((QUARTER_TURNS[edge] + turns) % 4) + 4) % 4]
}

// why: unit vectors in board coordinates (y down) pointing from the pentagon's center toward each board edge.
const OUTWARD: Record<LifeCardEdge, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}

const OUTLINE_STEP = 0.5

/** why: the drawn outline, apex up, centered, in viewBox units, sampled finely enough that a band's edge never falls between samples by more than a fraction of a point. */
const OUTLINE: readonly Point[] = PENTAGON_CORNERS.flatMap((corner, index) => {
  const next = PENTAGON_CORNERS[(index + 1) % PENTAGON_CORNERS.length]
  const curve = Array.from({ length: 12 }, (_, step) => {
    const t = step / 12
    const along = (a: number, b: number, c: number) =>
      (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c
    return {
      x: along(corner.enter.x, corner.tip.x, corner.exit.x),
      y: along(corner.enter.y, corner.tip.y, corner.exit.y),
    }
  })
  const run = Math.hypot(next.enter.x - corner.exit.x, next.enter.y - corner.exit.y)
  const steps = Math.ceil(run / OUTLINE_STEP)
  const side = Array.from({ length: steps }, (_, step) =>
    towards(corner.exit, next.enter, step / steps),
  )
  return [...curve, ...side]
}).map(({ x, y }) => ({ x: x - PENTAGON_VIEWBOX / 2, y: y - PENTAGON_VIEWBOX / 2 }))

/**
 * why: half the button overstates the drawn shape, so this measures the outline itself: how far from its center the pentagon, half its stroke included, reaches toward board edge `toward`, plus MENU_GAP.
 * With `beside`, only the part a control could touch counts: the control lies flush against seat edge `edge`, `depth` in from it, and the pentagon's center sits half a seam outside that edge. Returns 0 when the control is deeper than the shape.
 */
export function pentagonReach(
  pentagon: MenuPentagon,
  toward: LifeCardEdge,
  beside?: { edge: LifeCardEdge; depth: number },
): number {
  const scale = pentagon.size / PENTAGON_VIEWBOX
  const halfStroke = (PENTAGON_STROKE_WIDTH / 2) * scale
  const turns = QUARTER_TURNS[pentagon.apex]
  const run = OUTWARD[toward]
  const into = beside && OUTWARD[turnEdge(beside.edge, 2)]
  const from = beside ? beside.depth + SEAM_HALF - MENU_GAP : -Infinity
  let reach = -Infinity
  for (const point of OUTLINE) {
    let { x, y } = point
    for (let turn = 0; turn < turns; turn++) [x, y] = [-y, x]
    x *= scale
    y *= scale
    const short = into ? Math.max(0, from - (x * into.x + y * into.y)) : 0
    if (short > halfStroke) continue
    reach = Math.max(reach, x * run.x + y * run.y + Math.sqrt(halfStroke ** 2 - short ** 2))
  }
  return reach === -Infinity ? 0 : reach + MENU_GAP
}

/** why: a pentagon on the corner of `edge` and `side` holds a control flush against `edge` that far along it from `side`, measured from the seat's corner; 0 when the menu sits elsewhere or the control is deeper than the shape. */
export function menuCornerStep(
  pentagon: MenuPentagon,
  menuCorner: LifeCardMenuCorner | undefined,
  edge: LifeCardEdge,
  side: LifeCardEdge,
  depth: number,
) {
  const corner = menuCorner?.toLowerCase()
  if (!corner?.includes(edge) || !corner.includes(side)) return 0
  return Math.max(0, pentagonReach(pentagon, turnEdge(side, 2), { edge, depth }) - SEAM_HALF)
}

/** why: a pentagon centered on seat edge `edge` keeps whatever spans the seat's middle this far in from that edge. */
export function menuEdgeDepth(pentagon: MenuPentagon, edge: LifeCardEdge) {
  return pentagonReach(pentagon, turnEdge(edge, 2)) - SEAM_HALF
}
