import { asPlayerId } from "@/features/game/domain"

import { commanderBoardSeats } from "./commanderDamageLayout"
import {
  clearOfClose,
  commanderTableCells,
  commanderTableReader,
  notchClearance,
  notchedTilePath,
  partnerHalves,
  TABLE_GAP,
  TABLE_PAD,
  tileFace,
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
  it("places each opponent where they sit from the reader's seat", () => {
    // why: Ada sits on the left edge facing right (90): Bo and Di sit across from her, Cy beside her on her right.
    const cells = commanderTableCells({ seats, rotation: 90, width: 400, height: 200 })
    const inner = (400 - 2 * TABLE_PAD - TABLE_GAP) / 2
    expect(at(cells, "ada")).toMatchObject({ x: TABLE_PAD, y: 100 + TABLE_GAP / 2, width: inner })
    expect(at(cells, "bo")).toMatchObject({ x: TABLE_PAD, y: TABLE_PAD })
    expect(at(cells, "cy")).toMatchObject({ x: 200 + TABLE_GAP / 2, y: 100 + TABLE_GAP / 2 })
    expect(at(cells, "di")).toMatchObject({ x: 200 + TABLE_GAP / 2, y: TABLE_PAD })
  })

  it("splits a partner pair along the cell's longer side", () => {
    const cell = { playerId: ids[1], x: 8, y: 8, width: 100, height: 200 }
    const [first, partner] = partnerHalves(cell)
    expect(first).toMatchObject({ slot: 0, x: 8, y: 8, width: 100 })
    expect(partner).toMatchObject({ slot: 1, y: first.y + first.height + TABLE_GAP })
    expect(partner.y + partner.height).toBeCloseTo(cell.y + cell.height)
  })
})

describe("commanderTableReader", () => {
  const card = { width: 200, height: 300 }
  // why: the grid sits in the card's top-left corner, which each turn puts in a different corner of the reader's frame.
  it.each([
    [0, { width: 200, height: 300, close: { x: 22, y: 32 } }],
    [90, { width: 300, height: 200, close: { x: 32, y: 142 } }],
    [-90, { width: 300, height: 200, close: { x: 232, y: 22 } }],
    [180, { width: 200, height: 300, close: { x: 142, y: 232 } }],
  ] as const)("centers Close on the grid at %i degrees", (rotation, expected) => {
    expect(commanderTableReader({ card, rotation, grid: { x: 40, y: 50 } })).toMatchObject(expected)
  })

  it("stays on the seat, inside its insets, with Close inside the table's padding", () => {
    const insets = { top: 60, right: 0, bottom: 0, left: 0 }
    expect(commanderTableReader({ card, insets, rotation: 0, grid: { x: 2, y: 62 } })).toEqual({
      left: 0,
      top: 60,
      width: 200,
      height: 240,
      close: { x: TABLE_PAD, y: TABLE_PAD, width: 36, height: 36 },
    })
  })
})

describe("clearOfClose", () => {
  const close = { x: 8, y: 8, width: 36, height: 36 }
  const tile = (x: number, y: number, width: number, height: number) => ({
    playerId: ids[1],
    x,
    y,
    width,
    height,
  })

  it("notches the corner Close sits in, one gap past Close", () => {
    expect(clearOfClose(tile(8, 8, 100, 80), close)?.notch).toEqual({
      right: false,
      bottom: false,
      x: 42,
      y: 42,
    })
    // why: Close off the tile's edges still notches from the nearest corner, so the notch reaches past Close's outer sides too.
    const inset = { ...close, x: 64, y: 44 }
    expect(clearOfClose(tile(8, 8, 100, 80), inset)?.notch).toEqual({
      right: true,
      bottom: true,
      x: 50,
      y: 50,
    })
  })

  it("leaves a tile clear of Close alone, and cuts a tile too small to notch straight", () => {
    const apart = tile(50, 8, 40, 100)
    expect(clearOfClose(apart, close)).toBe(apart)
    expect(clearOfClose(tile(8, 8, 40, 100), close)).toMatchObject({ x: 8, y: 50, height: 58 })
    // why: a neighbour only the gap reaches loses that sliver instead of a notch.
    expect(clearOfClose(tile(50, 8, 80, 100), { ...close, x: 12 })).toMatchObject({
      x: 54,
      width: 76,
    })
    expect(clearOfClose(tile(10, 10, 30, 30), close)).toBeUndefined()
  })

  it("cuts along the side that fits the larger total", () => {
    // why: cut across, the strip fits an 8.5 point total; cut down, a 15 point one.
    const cut = clearOfClose(tile(8, 8, 64, 68), { ...close, x: 43, y: 14 })!
    expect(cut).toMatchObject({ x: 8, y: 56, width: 64, height: 20 })
    expect(tileFace({ ...cut, width: 8 }).digits).toBe(0)
    // why: a tile no wider than Close's reach keeps the strip below Close, not an empty one beside it.
    expect(clearOfClose(tile(8, 8, 10, 100), close)).toMatchObject({ y: 50, height: 58 })
  })
})

describe("notchClearance", () => {
  const tile = { playerId: ids[1], x: 0, y: 0 }
  const notch = { right: true, bottom: false, x: 42, y: 42 }
  it("keeps the notched tile's content in the larger strip the notch leaves", () => {
    expect(notchClearance({ ...tile, notch, width: 200, height: 80 })).toEqual({
      paddingRight: 42,
    })
    expect(
      notchClearance({ ...tile, notch: { ...notch, bottom: true }, width: 80, height: 200 }),
    ).toEqual({ paddingBottom: 42 })
    expect(notchClearance({ ...tile, width: 80, height: 80 })).toEqual({})
  })
})

describe("tileFace", () => {
  const tile = { playerId: ids[1], x: 0, y: 0 }
  it("names a roomy tile, and shows a cramped one's total alone, larger than it would be named", () => {
    expect(tileFace({ ...tile, width: 120, height: 120 }).named).toBe(true)
    const cramped = tileFace({ ...tile, width: 60, height: 44 })
    expect(cramped.named).toBe(false)
    expect(cramped.digits).toBeGreaterThan(Math.min(48 * 0.3, 44 * 0.42))
    expect(tileFace({ ...tile, width: 30, height: 30 }).mark).toBeLessThanOrEqual(30)
  })
})

describe("notchedTilePath", () => {
  const notch = { right: true, bottom: false, x: 42, y: 42 }
  it("cuts a notch concentric with Close: inner radius 16 around Close's corner, entry corners 6, outer corners 16", () => {
    expect(notchedTilePath(200, 120, notch)).toBe(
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

  it("mirrors to Close's corner, keeping the inner curve on Close's corner", () => {
    const path = notchedTilePath(200, 120, { ...notch, right: false, bottom: true })
    // why: Close sits bottom-left, so its top-right corner centers at (26, 94).
    expect(path.startsWith("M184 120H48A6 6 0 0 1 42 114")).toBe(true)
    expect(path).toContain("V94A16 16 0 0 0 26 78")
  })

  it("moves in by the inset, keeping the inner curve on Close's center", () => {
    const path = notchedTilePath(200, 120, notch, 1)
    expect(path.startsWith("M16 1")).toBe(true)
    expect(path).toContain("V26A17 17 0 0 0 174 43")
  })
})
