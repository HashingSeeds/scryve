import { asPlayerId } from "@/features/game/domain"

import { commanderBoardSeats } from "./commanderDamageLayout"
import {
  commanderTableCells,
  commanderTableFrame,
  MIN_TILE,
  notchClearance,
  notchedTilePath,
  partnerHalves,
  TABLE_GAP,
  TABLE_PAD,
} from "./commanderTableLayout"

const ids = ["ada", "bo", "cy", "di"].map(asPlayerId)
// why: the four-player board, Ada and Bo on top, Cy and Di below.
const { seats } = commanderBoardSeats(
  [
    [0, 1],
    [2, 3],
  ],
  ids,
)

const at = (cells: ReturnType<typeof commanderTableCells>, name: string) =>
  cells.find(({ playerId }) => playerId === name)

describe("commanderTableCells", () => {
  it("places each opponent where they sit from the reader's seat, with the top-right cell notched", () => {
    // why: Ada sits on the left edge facing right (90): Bo and Di sit across from her, Cy beside her on her right.
    const cells = commanderTableCells({ seats, rotation: 90, width: 400, height: 200 })
    const inner = (400 - 2 * TABLE_PAD - TABLE_GAP) / 2
    expect(at(cells, "ada")).toMatchObject({ x: TABLE_PAD, y: 100 + TABLE_GAP / 2, width: inner })
    expect(at(cells, "bo")).toMatchObject({ x: TABLE_PAD, y: TABLE_PAD })
    expect(at(cells, "cy")).toMatchObject({ x: 200 + TABLE_GAP / 2, y: 100 + TABLE_GAP / 2 })
    expect(at(cells, "di")).toMatchObject({ x: 200 + TABLE_GAP / 2, y: TABLE_PAD, notched: true })
    expect(cells.filter(({ notched }) => notched)).toHaveLength(1)
  })

  it("splits a partner pair along the cell's longer side, the corner half keeping the notch", () => {
    const [cell] = commanderTableCells({ seats, rotation: 0, width: 300, height: 400 }).filter(
      ({ notched }) => notched,
    )
    const [first, partner] = partnerHalves(cell)
    expect(first).toMatchObject({ slot: 0, x: cell.x, y: cell.y, width: cell.width, notched: true })
    expect(partner).toMatchObject({
      slot: 1,
      y: first.y + first.height + TABLE_GAP,
      notched: false,
    })
    expect(partner.y + partner.height).toBeCloseTo(cell.y + cell.height)

    const wide = { ...cell, width: 200, height: 100 }
    const [left, right] = partnerHalves(wide)
    expect([left.notched, right.notched]).toEqual([false, true])
    expect(right.x + right.width).toBeCloseTo(wide.x + wide.width)
  })
})

describe("commanderTableFrame", () => {
  const safe = { x: 0, y: 60, width: 400, height: 700 }
  const roomy = { x: 0, y: 0, width: 200, height: 400 }

  it("covers a roomy seat, its cells clear of the seat's screen insets", () => {
    const insets = { top: 60, right: 0, bottom: 0, left: 0 }
    expect(commanderTableFrame({ seat: roomy, insets, safe, rotation: 90, seats })).toEqual({
      rect: roomy,
      inset: insets,
    })
  })

  it("stretches a cramped seat until its smallest tile fits, inside the safe area", () => {
    const tiny = { x: 300, y: 700, width: 100, height: 60 }
    const { rect, inset } = commanderTableFrame({ seat: tiny, safe, rotation: 0, seats })
    const cells = commanderTableCells({ seats, rotation: 0, ...rect })
    for (const cell of cells)
      expect(Math.min(cell.width, cell.height)).toBeGreaterThanOrEqual(MIN_TILE - 0.01)
    expect(inset).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    // why: a partner pair in the corner cell still leaves its notched half room for the notch.
    const notched = partnerHalves(cells.find((cell) => cell.notched)!).find((half) => half.notched)!
    expect(Math.max(notched.width, notched.height)).toBeGreaterThanOrEqual(64)
    expect(rect.x + rect.width).toBeLessThanOrEqual(400)
    expect(rect.y + rect.height).toBeLessThanOrEqual(760)
  })
})

describe("commanderTableFrame corner growth", () => {
  it("grows the corner cell along the side the safe area has room for", () => {
    // why: 280 wide can't take a splittable corner column, so the table grows tall instead.
    const narrow = { x: 0, y: 0, width: 280, height: 600 }
    const tiny = { x: 0, y: 0, width: 100, height: 60 }
    const { rect } = commanderTableFrame({ seat: tiny, safe: narrow, rotation: 0, seats })
    const cells = commanderTableCells({ seats, rotation: 0, ...rect })
    const notched = partnerHalves(cells.find((cell) => cell.notched)!).find((half) => half.notched)!
    expect(rect.width).toBeLessThanOrEqual(280)
    expect(Math.max(notched.width, notched.height)).toBeGreaterThanOrEqual(64)
  })
})

describe("notchClearance", () => {
  const tile = { playerId: ids[1], x: 0, y: 0, notched: true }
  it("keeps the notched tile's content in the larger strip the notch leaves", () => {
    expect(notchClearance({ ...tile, width: 200, height: 80 })).toEqual({ paddingRight: 42 })
    expect(notchClearance({ ...tile, width: 80, height: 200 })).toEqual({ paddingTop: 42 })
    expect(notchClearance({ ...tile, notched: false, width: 80, height: 80 })).toEqual({})
  })
})

describe("notchedTilePath", () => {
  it("cuts a notch concentric with Close: inner radius 16 around Close's corner, entry corners 6, outer corners 16", () => {
    expect(notchedTilePath(200, 120)).toBe(
      [
        "M16 0",
        // why: top edge to the notch, rounding into it at 6.
        "H152A6 6 0 0 1 158 6",
        // why: down the notch to the inner curve, centered on Close's corner at (174, 26).
        "V26A16 16 0 0 0 174 42",
        "H194A6 6 0 0 1 200 48",
        "V104A16 16 0 0 1 184 120H16A16 16 0 0 1 0 104V16A16 16 0 0 1 16 0Z",
      ].join(""),
    )
  })

  it("moves in by the inset, keeping the inner curve on Close's center", () => {
    const path = notchedTilePath(200, 120, 1)
    expect(path.startsWith("M16 1")).toBe(true)
    expect(path).toContain("V26A17 17 0 0 0 174 43")
  })
})
