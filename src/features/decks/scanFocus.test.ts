import { newShineWatch, SHINE_COLUMNS, SHINE_ROWS, watchShine } from "./foilShine"
import { scanFocus } from "./scanFocus"
import type { LastAccepted } from "./scanSession"

const card = (finish: LastAccepted["finish"]): { lastAccepted: LastAccepted } => ({
  lastAccepted: {
    id: 1,
    name: "Sol Ring",
    finish,
    condition: "NM",
    evidence: "setAndNumber",
    language: "en",
    acceptedAt: 10_000,
  },
})
const held = { kind: "held", match: { name: "Sol Ring", similarity: 1 } } as const
const everything = { readsPicture: true, readEveryMs: 0 }

it("reads everything until a held card's printing can't change, then only watches for another card", () => {
  expect(scanFocus(held, card("nonfoil"), 12_500)).toEqual(everything)
  expect(scanFocus(held, card("nonfoil"), 12_501)).toEqual({
    readsPicture: false,
    readEveryMs: 600,
  })
  for (const kind of ["empty", "unread", "steady", "cooldown"] as const)
    expect(scanFocus({ kind }, card("nonfoil"), 20_000)).toEqual(everything)
})

it("keeps the picture on a card whose name was only read roughly, since another card may read the same", () => {
  const rough = { kind: "held", match: { name: "Sol Ring", similarity: 0.9 } } as const
  expect(scanFocus(rough, card("nonfoil"), 20_000)).toEqual({
    readsPicture: true,
    readEveryMs: 600,
  })
})

it("looks often enough to see shine while the light is on and the card could be foil", () => {
  const { readEveryMs } = scanFocus(held, card("nonfoil"), 20_000, true)
  const watch = newShineWatch()
  const seen = Array.from({ length: 14 }, (_, look) => {
    const shine = Array.from({ length: SHINE_COLUMNS * SHINE_ROWS * 3 }, (_, value) => {
      const cell = Math.floor(value / 3)
      const turn = (cell % SHINE_COLUMNS) * 0.5 + Math.floor(cell / SHINE_COLUMNS) * 0.3 + look
      return Math.round(120 + 60 * Math.sin(turn + (value % 3) * 2.1))
    })
    return watchShine(watch, 1, Buffer.from(shine).toString("hex"), look * readEveryMs)
  })
  expect(seen).toContain(true)
  expect(scanFocus(held, card("foil"), 20_000, true).readEveryMs).toBe(600)
})
