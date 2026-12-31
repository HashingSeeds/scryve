import { newShineWatch, SHINE_COLUMNS, SHINE_ROWS, watchShine } from "./foilShine"
import { scanFocus } from "./scanFocus"
import type { LastAccepted, ScanSessionState } from "./scanSession"

const card = (
  finish: LastAccepted["finish"],
  onlyPrinting = false,
  onlyFinish = false,
): { lastAccepted: LastAccepted; languageRead: NonNullable<ScanSessionState["languageRead"]> } => ({
  lastAccepted: {
    id: 1,
    name: "Sol Ring",
    finish,
    condition: "NM",
    evidence: "setAndNumber",
    language: "en",
    acceptedAt: 10_000,
    ...(onlyPrinting ? { onlyPrinting: true } : {}),
    ...(onlyFinish ? { onlyFinish: true } : {}),
  },
  languageRead: { key: "Sol Ring", last: "en", agreed: "en" },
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

const reference = { picture: "aa", art: "bb" }
const watching = { readsPicture: false, readEveryMs: 0, sameCard: reference }

it("checks the picture instead of reading text once a foil card is settled", () => {
  expect(scanFocus(held, card("foil", true), 10_500, false, reference)).toEqual(watching)
  expect(scanFocus(held, card("foil"), 10_500, false, reference)).toEqual(everything)
  expect(scanFocus(held, card("foil"), 20_000, false, reference)).toEqual(watching)
  const rough = { kind: "held", match: { name: "Sol Ring", similarity: 0.9 } } as const
  expect(scanFocus(rough, card("foil", true), 10_500, false, reference)).toEqual(watching)
  expect(scanFocus(held, card("foil"), 20_000)).toEqual({
    readsPicture: false,
    readEveryMs: 600,
  })
})

it("keeps reading text while a nonfoil card's finish can still change without the light", () => {
  expect(scanFocus(held, card("nonfoil"), 10_500, false, reference)).toEqual(everything)
  expect(scanFocus(held, card("nonfoil"), 20_000, false, reference)).toEqual({
    readsPicture: false,
    readEveryMs: 600,
  })
  expect(scanFocus(held, card("nonfoil", true), 10_500, true, reference)).toEqual({
    readsPicture: false,
    readEveryMs: 300,
    sameCard: reference,
  })
  expect(scanFocus(held, card("nonfoil"), 20_000, false, reference, true)).toEqual(watching)
})

it("settles a card with only one printing and one finish option once its number and language agree", () => {
  expect(scanFocus(held, card("nonfoil", true, true), 10_500, false, reference)).toEqual(watching)
  expect(scanFocus(held, card("nonfoil", true, false), 10_500, false, reference)).toEqual(
    everything,
  )
  const unsure = card("nonfoil", true, true)
  unsure.languageRead = { key: "Sol Ring", last: "de", agreed: "en" }
  expect(scanFocus(held, unsure, 10_500, false, reference)).toEqual(everything)
})

it("does not settle a guessed or symbol-only printing early", () => {
  const guessed = {
    lastAccepted: { ...card("foil").lastAccepted, evidence: "none" as const },
  }
  expect(scanFocus(held, guessed, 10_500, false, reference)).toEqual(everything)
  const symbol = {
    lastAccepted: { ...card("foil").lastAccepted, symbolOnly: true as const },
  }
  expect(scanFocus(held, symbol, 10_500, false, reference)).toEqual(everything)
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
