import type { PlayerId } from "@/features/game/types"

import type { CommanderBoardSeat } from "./commanderDamageLayout"
import type { LifeCardContentRotation, LifeCardEdge } from "./playerCardTypes"

export interface TableRect {
  x: number
  y: number
  width: number
  height: number
}

/** why: one seat's cell, or one partner's half of it (`slot` 1 is the partner). The tile in the table's top-right corner gives up its corner to Close. */
export interface TableTile extends TableRect {
  playerId: PlayerId
  slot?: 0 | 1
  notched: boolean
}

export const TABLE_PAD = 8
export const TABLE_GAP = 6
export const TABLE_RADIUS = 16
export const TABLE_CLOSE = { size: 36, radius: 10 } as const
// why: the notch's inner curve shares Close's corner center, so the gap around Close stays one width all the way round.
export const TABLE_NOTCH_ENTRY = 6
// why: below this a total and its name stop fitting beside Close's notch, so a crowded board's table stretches past its seat.
export const MIN_TILE = 80

type Unit = { u0: number; u1: number; v0: number; v1: number }

/** why: the board's seat spans as the seat's own player reads them, so each cell sits toward the seat it stands for. */
function readerSpan(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  rotation: LifeCardContentRotation,
): Unit {
  if (rotation === 90) return { u0: y0, u1: y1, v0: 1 - x1, v1: 1 - x0 }
  if (rotation === -90) return { u0: 1 - y1, u1: 1 - y0, v0: x0, v1: x1 }
  if (rotation === 180) return { u0: 1 - x1, u1: 1 - x0, v0: 1 - y1, v1: 1 - y0 }
  return { u0: x0, u1: x1, v0: y0, v1: y1 }
}

/** why: each board row splits evenly among the seats the grid shows, like the small grid, then turns to the reader. */
function seatSpans(seats: readonly CommanderBoardSeat[], rotation: LifeCardContentRotation) {
  const rows = [...new Set(seats.map(({ row }) => row))].sort((a, b) => a - b)
  return seats.map((seat) => {
    const row = rows.indexOf(seat.row)
    const inRow = seats
      .filter(({ row: other }) => other === seat.row)
      .sort((a, b) => a.column - b.column)
    const column = inRow.indexOf(seat)
    return {
      playerId: seat.playerId,
      ...readerSpan(
        column / inRow.length,
        (column + 1) / inRow.length,
        row / rows.length,
        (row + 1) / rows.length,
        rotation,
      ),
    }
  })
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5

/** why: the table mirrors the board from the reader's seat. Cells meet at one gap, and the cell touching the top-right corner takes the notch. */
export function commanderTableCells({
  seats,
  rotation,
  width,
  height,
}: {
  seats: readonly CommanderBoardSeat[]
  rotation: LifeCardContentRotation
  width: number
  height: number
}): TableTile[] {
  const runX = width - 2 * TABLE_PAD + TABLE_GAP
  const runY = height - 2 * TABLE_PAD + TABLE_GAP
  return seatSpans(seats, rotation).map(({ playerId, u0, u1, v0, v1 }) => {
    const x = TABLE_PAD + u0 * runX
    const y = TABLE_PAD + v0 * runY
    const cellWidth = (u1 - u0) * runX - TABLE_GAP
    return {
      playerId,
      x,
      y,
      width: cellWidth,
      height: (v1 - v0) * runY - TABLE_GAP,
      notched: near(x + cellWidth, width - TABLE_PAD) && near(y, TABLE_PAD),
    }
  })
}

// why: the narrowest cell a partner pair can split while the notched half keeps its notch beside its own rounded corner.
const SPLIT_CORNER =
  2 * (TABLE_CLOSE.size + TABLE_GAP + TABLE_NOTCH_ENTRY + TABLE_RADIUS) + TABLE_GAP

/** why: partners split their seat's cell along its longer side, first commander first, and the half that keeps the cell's top-right corner keeps its notch. A notched cell splits along a side long enough to leave that half room for the notch. */
export function partnerHalves(cell: TableTile): readonly [TableTile, TableTile] {
  const fits = (side: number) => !cell.notched || side >= SPLIT_CORNER
  const longer = cell.width >= cell.height
  const across = fits(cell.width) === fits(cell.height) ? longer : fits(cell.width)
  const half = ((across ? cell.width : cell.height) - TABLE_GAP) / 2
  const at = (slot: 0 | 1): TableTile => ({
    ...cell,
    slot,
    ...(across
      ? { x: cell.x + slot * (half + TABLE_GAP), width: half }
      : { y: cell.y + slot * (half + TABLE_GAP), height: half }),
    notched: cell.notched && slot === (across ? 1 : 0),
  })
  return [at(0), at(1)]
}

/** why: the notched tile centers its content in the larger of the two strips the notch leaves it, beside the notch or below it. */
export function notchClearance(tile: TableTile): { paddingRight?: number; paddingTop?: number } {
  if (!tile.notched) return {}
  const bite = TABLE_CLOSE.size + TABLE_GAP
  return (tile.width - bite) * tile.height >= tile.width * (tile.height - bite)
    ? { paddingRight: bite }
    : { paddingTop: bite }
}

export type TableInsets = Record<LifeCardEdge, number>

const NO_INSETS: TableInsets = { top: 0, right: 0, bottom: 0, left: 0 }

/** why: the table covers its seat and lays its cells out clear of the seat's screen insets. A seat too small for it grows around itself, toward the board's middle and inside the safe area, like the counter name panel; `inset` is where the cells start inside `rect`. */
export function commanderTableFrame({
  seat,
  insets = NO_INSETS,
  safe,
  rotation,
  seats,
}: {
  seat: TableRect
  insets?: TableInsets
  safe: TableRect
  rotation: LifeCardContentRotation
  seats: readonly CommanderBoardSeat[]
}): { rect: TableRect; inset: TableInsets } {
  const spans = seatSpans(seats, rotation)
  const smallest = (from: "u0" | "v0", to: "u1" | "v1") =>
    Math.min(...spans.map((span) => span[to] - span[from]))
  // why: a tile is the span's share of the run less one gap, so this run gives a tile of that share `tile` points.
  const run = (share: number, tile = MIN_TILE) =>
    (tile + TABLE_GAP) / share - TABLE_GAP + 2 * TABLE_PAD
  const sideways = Math.abs(rotation) === 90
  let readerWidth = run(smallest("u0", "u1"))
  let readerHeight = run(smallest("v0", "v1"))
  // why: the corner cell grows along whichever side costs less and still fits the safe area, until a partner pair can split it.
  const corner = spans.find(({ u1, v0 }) => u1 > 0.999 && v0 < 0.001)
  if (corner) {
    const room = sideways ? { width: safe.height, height: safe.width } : safe
    const wide = Math.max(readerWidth, run(corner.u1 - corner.u0, SPLIT_CORNER))
    const tall = Math.max(readerHeight, run(corner.v1 - corner.v0, SPLIT_CORNER))
    const wideFits = wide <= room.width
    const tallFits = tall <= room.height
    if (wideFits && (!tallFits || wide - readerWidth <= tall - readerHeight)) readerWidth = wide
    else if (tallFits) readerHeight = tall
  }
  const needWidth = sideways ? readerHeight : readerWidth
  const needHeight = sideways ? readerWidth : readerHeight
  if (
    seat.width - insets.left - insets.right >= needWidth &&
    seat.height - insets.top - insets.bottom >= needHeight
  )
    return { rect: seat, inset: insets }
  const width = Math.min(safe.width, Math.max(seat.width, needWidth))
  const height = Math.min(safe.height, Math.max(seat.height, needHeight))
  const clamp = (start: number, length: number, min: number, room: number) =>
    Math.max(min, Math.min(start, min + room - length))
  return {
    rect: {
      x: clamp(seat.x + (seat.width - width) / 2, width, safe.x, safe.width),
      y: clamp(seat.y + (seat.height - height) / 2, height, safe.y, safe.height),
      width,
      height,
    },
    inset: NO_INSETS,
  }
}

/**
 * why: the top-right tile's outline, with a notch around Close. The notch's inner curve is concentric with Close's corner, its radius Close's plus the gap, and small entry curves round the points where it leaves each edge. `inset` pulls the outline in so a stroke of twice that width lands inside the tile.
 */
export function notchedTilePath(width: number, height: number, inset = 0) {
  const R = TABLE_RADIUS - inset
  const { size, radius } = TABLE_CLOSE
  const e = TABLE_NOTCH_ENTRY - inset
  const inner = radius + TABLE_GAP + inset
  const left = width - size - TABLE_GAP - inset
  const bottom = size + TABLE_GAP + inset
  const right = width - inset
  const foot = height - inset
  const top = inset
  return [
    `M${inset + R} ${top}`,
    `H${left - e}`,
    `A${e} ${e} 0 0 1 ${left} ${top + e}`,
    `V${bottom - inner}`,
    `A${inner} ${inner} 0 0 0 ${left + inner} ${bottom}`,
    `H${right - e}`,
    `A${e} ${e} 0 0 1 ${right} ${bottom + e}`,
    `V${foot - R}`,
    `A${R} ${R} 0 0 1 ${right - R} ${foot}`,
    `H${inset + R}`,
    `A${R} ${R} 0 0 1 ${inset} ${foot - R}`,
    `V${top + R}`,
    `A${R} ${R} 0 0 1 ${inset + R} ${top}`,
    "Z",
  ].join("")
}
