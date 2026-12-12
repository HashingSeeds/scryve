import type { PlayerId } from "@/features/game/types"

import type { CommanderBoardSeat } from "./commanderDamageLayout"
import type { LifeCardContentRotation, LifeCardEdge } from "./playerCardTypes"

export interface TableRect {
  x: number
  y: number
  width: number
  height: number
}

/** why: one seat's cell, or one partner's half of it (`slot` 1 is the partner). A tile under Close gives up the corner nearest it as a notch. */
export interface TableTile extends TableRect {
  playerId: PlayerId
  slot?: 0 | 1
  notch?: TableNotch
}

/** why: how far the notch reaches into the tile from the corner on its `right`/`bottom` sides (or left/top when false). */
export interface TableNotch {
  right: boolean
  bottom: boolean
  x: number
  y: number
}

export type TablePoint = { x: number; y: number }

export const TABLE_PAD = 8
export const TABLE_GAP = 6
export const TABLE_RADIUS = 16
export const TABLE_CLOSE = { size: 36, radius: 10 } as const
// why: the notch's inner curve shares Close's corner center, so the gap around Close stays one width all the way round.
export const TABLE_NOTCH_ENTRY = 6
// why: a notch shorter than this along either side, or leaving less than this of the tile, can't round its corners, so the tile is cut straight instead.
const NOTCH_MIN = TABLE_RADIUS + TABLE_NOTCH_ENTRY
export const TILE_PAD_X = 6
const NAME_LINE = 21
const MAX_DIGITS = 56
// why: smaller than this a total next to a name stops reading at a glance, so the tile shows the total alone and its colour names the opponent.
const MIN_NAMED_DIGITS = 18
const MARK = 40
const STEPPER_CHEVRON_MAX = 20
const STEPPER_CHEVRON_RATIO = 10 / 16
const STEPPER_INSET_MAX = 6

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

/** why: the table mirrors the board from the reader's seat, and cells meet at one gap. */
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
  return seatSpans(seats, rotation).map(({ playerId, u0, u1, v0, v1 }) => ({
    playerId,
    x: TABLE_PAD + u0 * runX,
    y: TABLE_PAD + v0 * runY,
    width: (u1 - u0) * runX - TABLE_GAP,
    height: (v1 - v0) * runY - TABLE_GAP,
  }))
}

/** why: partners split their seat's cell along its longer side, first commander first. */
export function partnerHalves(cell: TableTile): readonly [TableTile, TableTile] {
  const across = cell.width >= cell.height
  const half = ((across ? cell.width : cell.height) - TABLE_GAP) / 2
  const at = (slot: 0 | 1): TableTile => ({
    ...cell,
    slot,
    ...(across
      ? { x: cell.x + slot * (half + TABLE_GAP), width: half }
      : { y: cell.y + slot * (half + TABLE_GAP), height: half }),
  })
  return [at(0), at(1)]
}

export type TableInsets = Record<LifeCardEdge, number>

const NO_INSETS: TableInsets = { top: 0, right: 0, bottom: 0, left: 0 }

// why: [cos, sin] of each content turn, exact so edges land on whole points.
const TURNS: Record<LifeCardContentRotation, readonly [number, number]> = {
  0: [1, 0],
  90: [0, 1],
  180: [-1, 0],
  [-90]: [0, -1],
}

/** why: the table covers its own seat and nothing past it, its cells clear of the seat's screen insets, turned so the seat's player reads it. Close sits in the table's corner nearest the seat's commander grid (`grid`, its center on the card), so it stays by the tap that opened the table while the tile in that corner gives up only a corner. `left`/`top` place the turned reader box on the card; `close` is in the reader's frame. */
export function commanderTableReader({
  card,
  insets = NO_INSETS,
  rotation,
  grid,
}: {
  card: { width: number; height: number }
  insets?: TableInsets
  rotation: LifeCardContentRotation
  grid: TablePoint
}) {
  const inner = {
    width: card.width - insets.left - insets.right,
    height: card.height - insets.top - insets.bottom,
  }
  const sideways = Math.abs(rotation) === 90
  const width = sideways ? inner.height : inner.width
  const height = sideways ? inner.width : inner.height
  const [cos, sin] = TURNS[rotation]
  const dx = grid.x - insets.left - inner.width / 2
  const dy = grid.y - insets.top - inner.height / 2
  const { size } = TABLE_CLOSE
  const right = dx * cos + dy * sin + width / 2 >= width / 2
  const bottom = dy * cos - dx * sin + height / 2 >= height / 2
  return {
    left: insets.left + (inner.width - width) / 2,
    top: insets.top + (inner.height - height) / 2,
    width,
    height,
    close: {
      x: right ? width - TABLE_PAD - size : TABLE_PAD,
      y: bottom ? height - TABLE_PAD - size : TABLE_PAD,
      width: size,
      height: size,
      right,
      bottom,
    },
  }
}

/** why: the tile in Close's corner gives up that corner as a notch reaching one gap past Close. A tile too small to round a notch, as on a crowded board, is cut straight along the side that fits the larger total, or keeps more of the tile once both totals read at a glance; a tile Close covers entirely is dropped. */
export function clearOfClose(tile: TableTile, close: TableRect): TableTile | undefined {
  const keep = {
    left: close.x - TABLE_GAP,
    top: close.y - TABLE_GAP,
    right: close.x + close.width + TABLE_GAP,
    bottom: close.y + close.height + TABLE_GAP,
  }
  const tileRight = tile.x + tile.width
  const tileBottom = tile.y + tile.height
  if (
    keep.left >= tileRight ||
    keep.right <= tile.x ||
    keep.top >= tileBottom ||
    keep.bottom <= tile.y
  )
    return tile
  const right = close.x + close.width / 2 > tile.x + tile.width / 2
  const bottom = close.y + close.height / 2 > tile.y + tile.height / 2
  const x = Math.min(right ? tileRight - keep.left : keep.right - tile.x, tile.width)
  const y = Math.min(bottom ? tileBottom - keep.top : keep.bottom - tile.y, tile.height)
  const fits = (bite: number, side: number) => bite >= NOTCH_MIN && side - bite >= NOTCH_MIN
  if (fits(x, tile.width) && fits(y, tile.height))
    return { ...tile, notch: { right, bottom, x, y } }
  const cuts = [
    { ...tile, x: right ? tile.x : tile.x + x, width: tile.width - x },
    { ...tile, y: bottom ? tile.y : tile.y + y, height: tile.height - y },
  ].filter((cut) => cut.width > 0 && cut.height > 0)
  const score = (cut: TableTile) =>
    [Math.min(tileFace(cut).digits, MIN_NAMED_DIGITS), cut.width * cut.height] as const
  return cuts.reduce<TableTile | undefined>((best, cut) => {
    if (!best) return cut
    const [digits, area] = score(cut)
    const [bestDigits, bestArea] = score(best)
    return digits > bestDigits || (digits === bestDigits && area > bestArea) ? cut : best
  }, undefined)
}

/** why: the notched tile centers its content in the larger of the two strips the notch leaves it, beside the notch or past it. */
export function notchClearance(tile: TableTile): {
  paddingLeft?: number
  paddingRight?: number
  paddingTop?: number
  paddingBottom?: number
} {
  const { notch } = tile
  if (!notch) return {}
  return (tile.width - notch.x) * tile.height >= tile.width * (tile.height - notch.y)
    ? notch.right
      ? { paddingRight: notch.x }
      : { paddingLeft: notch.x }
    : notch.bottom
      ? { paddingBottom: notch.y }
      : { paddingTop: notch.y }
}

/** why: a tile shows the total with its name while both read at a glance, else the total alone, bigger; at 0 it shows the opponent's mark instead of the total. When `stepper` is true, vertical room is reserved for the top and bottom chevrons. */
export function tileFace(tile: TableTile, stepper = false) {
  const clear = notchClearance(tile)
  const width = Math.max(
    tile.width - 2 * TILE_PAD_X - (clear.paddingLeft ?? 0) - (clear.paddingRight ?? 0),
    0,
  )
  const clearHeight = Math.max(
    tile.height - (clear.paddingTop ?? 0) - (clear.paddingBottom ?? 0),
    0,
  )
  const chevron = stepper ? Math.min(width * 0.32, clearHeight * 0.22, STEPPER_CHEVRON_MAX) : 0
  const chevronHeight = chevron * STEPPER_CHEVRON_RATIO
  const chevronInset = stepper ? Math.min(clearHeight * 0.06, STEPPER_INSET_MAX) : 0
  const height = Math.max(clearHeight - 2 * (chevronHeight + chevronInset), 0)
  const namedDigits = Math.min(width * 0.3, height * 0.42, MAX_DIGITS)
  const named = namedDigits >= MIN_NAMED_DIGITS && height >= namedDigits * 1.15 + 2 + NAME_LINE
  return {
    named,
    digits: named ? namedDigits : Math.min(width * 0.5, height * 0.75, MAX_DIGITS),
    mark: Math.min(MARK, width, named ? height - NAME_LINE - 2 : height),
    chevron,
    chevronHeight,
    chevronInset,
  }
}

/**
 * why: a notched tile's outline. The notch's inner curve is concentric with Close's corner, its radius Close's plus the gap, and small entry curves round the points where it leaves each edge. It is drawn for a top-right notch and mirrored to the notch's corner. `inset` pulls the outline in so a stroke of twice that width lands inside the tile.
 */
export function notchedTilePath(width: number, height: number, notch: TableNotch, inset = 0) {
  const R = TABLE_RADIUS - inset
  const e = TABLE_NOTCH_ENTRY - inset
  const inner = TABLE_CLOSE.radius + TABLE_GAP + inset
  const left = width - notch.x - inset
  const bottom = notch.y + inset
  const right = width - inset
  const foot = height - inset
  const top = inset
  const X = (x: number) => (notch.right ? x : width - x)
  const Y = (y: number) => (notch.bottom ? height - y : y)
  const flip = notch.right === notch.bottom
  const arc = (r: number, sweep: 0 | 1, x: number, y: number) =>
    `A${r} ${r} 0 0 ${flip ? 1 - sweep : sweep} ${X(x)} ${Y(y)}`
  return [
    `M${X(inset + R)} ${Y(top)}`,
    `H${X(left - e)}`,
    arc(e, 1, left, top + e),
    `V${Y(bottom - inner)}`,
    arc(inner, 0, left + inner, bottom),
    `H${X(right - e)}`,
    arc(e, 1, right, bottom + e),
    `V${Y(foot - R)}`,
    arc(R, 1, right - R, foot),
    `H${X(inset + R)}`,
    arc(R, 1, inset, foot - R),
    `V${Y(top + R)}`,
    arc(R, 1, inset + R, top),
    "Z",
  ].join("")
}

/** why: matches the inner curve, entrance fillets, and outer `TABLE_RADIUS` corners of `notchedTilePath` so taps in any blank corner outside the drawn tile ignore it while taps inside the drawn outline register. */
export function pointInTile(tile: TableTile, x: number, y: number): boolean {
  if (x < 0 || x > tile.width || y < 0 || y > tile.height) return false
  const { notch } = tile
  const r = Math.min(TABLE_RADIUS, tile.width / 2, tile.height / 2)
  const inOuterCorner = (px: number, py: number) => {
    const dx = px > tile.width - r ? px - (tile.width - r) : px < r ? r - px : 0
    const dy = py > tile.height - r ? py - (tile.height - r) : py < r ? r - py : 0
    return !(dx > 0 && dy > 0 && dx * dx + dy * dy > r * r)
  }
  if (!notch) return inOuterCorner(x, y)
  const nx = notch.right ? tile.width - x : x
  const ny = notch.bottom ? tile.height - y : y
  if (nx < notch.x && ny < notch.y) {
    const inner = TABLE_CLOSE.radius + TABLE_GAP
    const cx = notch.x - inner
    const cy = notch.y - inner
    return nx > cx && ny > cy && (nx - cx) ** 2 + (ny - cy) ** 2 >= inner ** 2
  }
  const e = TABLE_NOTCH_ENTRY
  if (nx < notch.x + e && ny < e) {
    return (nx - (notch.x + e)) ** 2 + (ny - e) ** 2 <= e ** 2
  }
  if (nx < e && ny < notch.y + e) {
    return (nx - e) ** 2 + (ny - (notch.y + e)) ** 2 <= e ** 2
  }
  return inOuterCorner(nx, ny)
}
