import { Platform } from "react-native"

import type { PlayerId } from "@/features/game/types"

import { getLifeLineHeight } from "./playerCardTypes"

export interface CommanderBoardSeat {
  playerId: PlayerId
  row: number
  column: number
}

export function commanderBoardSeats(
  gridRows: readonly (number | null)[][],
  playerIds: readonly PlayerId[],
): { seats: CommanderBoardSeat[]; rows: number; columns: number } {
  const seats: CommanderBoardSeat[] = []
  let columns = 0
  gridRows.forEach((gridRow, row) => {
    columns = Math.max(columns, gridRow.length)
    gridRow.forEach((playerIndex, column) => {
      if (playerIndex === null) return
      const playerId = playerIds[playerIndex]
      if (playerId === undefined) return
      seats.push({ playerId, row, column })
    })
  })
  return { seats, rows: Math.max(gridRows.length, 1), columns: Math.max(columns, 1) }
}

/** why: the box a seat's readout inks, in its upright space; `y` is its center below the card's center. */
export interface ReadoutInk {
  width: number
  height: number
  y: number
}

// why: Rubik Bold digits ink about 0.64em wide and 0.72em tall.
export const DIGIT_INK_WIDTH = 0.64
export const DIGIT_INK_HEIGHT = 0.72
// why: a total's line box is centred on the card but its digits sit high (measured on iOS, derived from Rubik's metrics elsewhere), so its ink rises to meet them.
const DIGIT_RISE = Platform.select({ ios: 0.043, android: 0.037, default: 0.0125 })

// why: an out seat's second line under its life total: OUT, or the lethal amount after the mark or glyph of what knocked it out. LifeCard styles it from these, so the ink that measures it stays in step.
export const OUT_LABEL = { fontSize: 14, lineHeight: 24, marginTop: -8 } as const
export const OUT_CAUSE = { fontSize: 26, lineHeight: 30, marginTop: -6 } as const
export const OUT_CAUSE_GAP = 6
// why: a mark's art fills about 55% of its box, so the box outgrows the amount for the art to match its digits.
export const OUT_CAUSE_GLYPH = Math.round(OUT_CAUSE.fontSize * 1.4)

export function lifeInk(fontSize: number, digits: number): ReadoutInk {
  return {
    width: Math.max(digits, 2) * DIGIT_INK_WIDTH * fontSize,
    height: DIGIT_INK_HEIGHT * fontSize,
    y: -DIGIT_RISE * fontSize,
  }
}

export function outInk(input: {
  fontSize: number
  digits: number
  below: { fontSize: number; lineHeight: number; marginTop?: number; chars: number; lead?: number }
}): ReadoutInk {
  const { fontSize, below } = input
  const top = getLifeLineHeight(fontSize)
  const column = top + (below.marginTop ?? 0) + below.lineHeight
  const number = lifeInk(fontSize, input.digits)
  const inkTop = -column / 2 + top / 2 + number.y - number.height / 2
  const inkBottom =
    column / 2 - below.lineHeight / 2 + (DIGIT_INK_HEIGHT / 2 - DIGIT_RISE) * below.fontSize
  return {
    width: Math.max(
      number.width,
      (below.lead ?? 0) + below.chars * DIGIT_INK_WIDTH * below.fontSize,
    ),
    height: inkBottom - inkTop,
    y: (inkTop + inkBottom) / 2,
  }
}
