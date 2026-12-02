import { asPlayerId } from "@/features/game/domain"
import type { PlayerId } from "@/features/game/types"

import { commanderBoardSeats } from "./commanderDamageLayout"

const playerIds = (count: number): PlayerId[] =>
  Array.from({ length: count }, (_, index) => asPlayerId(`player-${index}`))

const GRIDS: Record<number, (number | null)[][]> = {
  2: [[0], [1]],
  3: [[0], [1, 2]],
  4: [
    [0, 1],
    [2, 3],
  ],
  5: [[0, 1], [2, 3], [4]],
  6: [
    [0, 1],
    [2, 3],
    [4, 5],
  ],
}

describe("commander damage board layout", () => {
  it.each([2, 3, 4, 5, 6])("mirrors the player grid's own seating at %i players", (count) => {
    const ids = playerIds(count)
    const { seats, rows, columns } = commanderBoardSeats(GRIDS[count], ids)
    expect(seats).toHaveLength(count)
    expect({ rows, columns }).toEqual({
      rows: GRIDS[count].length,
      columns: 2 - Number(count === 2),
    })
    for (const seat of seats)
      expect(GRIDS[count][seat.row][seat.column]).toBe(ids.indexOf(seat.playerId))
  })
})
