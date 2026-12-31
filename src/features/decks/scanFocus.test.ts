import { newShineWatch, SHINE_COLUMNS, SHINE_ROWS, watchShine } from "./foilShine"
import { sameScanFocus, scanFocus } from "./scanFocus"
import { acceptedKey, type LastAccepted, type ScanSessionState } from "./scanSession"

const last = (finish: LastAccepted["finish"]): LastAccepted => ({
  id: 1,
  name: "Sol Ring",
  printingId: "fdn-259",
  setCode: "fdn",
  collectorNumber: "259",
  finish,
  condition: "NM",
  evidence: "setAndNumber",
  language: "en",
  acceptedAt: 10_000,
})

const card = (
  finish: LastAccepted["finish"],
  reads = 4,
): {
  lastAccepted: LastAccepted
  agreeingReads?: NonNullable<ScanSessionState["agreeingReads"]>
} => {
  const accepted = last(finish)
  return {
    lastAccepted: accepted,
    ...(reads > 0 ? { agreeingReads: { key: acceptedKey(accepted), count: reads } } : {}),
  }
}
const held = { kind: "held", match: { name: "Sol Ring", similarity: 1 } } as const
const everything = { readsPicture: true, readEveryMs: 0 }
const reference = { picture: "aa", art: "bb" }
const watching = { readsPicture: false, readEveryMs: 300, sameCard: reference }

it("reads everything until a held card's printing can't change, then only watches for another card", () => {
  expect(scanFocus(held, card("nonfoil", 0), 12_500)).toEqual(everything)
  expect(scanFocus(held, card("nonfoil", 0), 12_501)).toEqual({
    readsPicture: false,
    readEveryMs: 600,
  })
  for (const kind of ["empty", "unread", "steady", "cooldown"] as const)
    expect(scanFocus({ kind }, card("nonfoil"), 20_000)).toEqual(everything)
})

it("keeps the picture on a card whose name was only read roughly, since another card may read the same", () => {
  const rough = { kind: "held", match: { name: "Sol Ring", similarity: 0.9 } } as const
  expect(scanFocus(rough, card("nonfoil", 0), 20_000)).toEqual({
    readsPicture: true,
    readEveryMs: 600,
  })
})

it("looks often enough to see shine while the light is on and the card could be foil", () => {
  const { readEveryMs } = scanFocus(held, card("nonfoil", 0), 20_000, true)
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
  expect(scanFocus(held, card("foil", 0), 20_000, true).readEveryMs).toBe(600)
})

it("settles once enough reads agree on the card, even before the upgrade window ends", () => {
  expect(scanFocus(held, card("foil"), 10_500, false, reference)).toEqual(watching)
  expect(scanFocus(held, card("nonfoil"), 10_500, false, reference)).toEqual(watching)
  expect(scanFocus(held, card("nonfoil", 3), 10_500, false, reference)).toEqual(everything)
})

it("keeps same-card checks frequent enough to notice swaps quickly", () => {
  expect(scanFocus(held, card("nonfoil"), 10_500, true, reference)).toEqual({
    readsPicture: false,
    readEveryMs: 300,
    sameCard: reference,
  })
})

it("reuses the previous focus object when nothing changed so the scanner does not rerender", () => {
  const first = scanFocus(held, card("nonfoil"), 10_500, false, reference)
  const second = scanFocus(held, card("nonfoil"), 10_750, false, reference)
  expect(sameScanFocus(first, second)).toBe(true)
  expect(sameScanFocus(first, everything)).toBe(false)
})

it("ignores reads from a different card or before a printing change", () => {
  const accepted = last("nonfoil")
  const stale = {
    lastAccepted: { ...accepted, language: "de" },
    agreeingReads: { key: acceptedKey(accepted), count: 4 },
  }
  expect(scanFocus(held, stale, 10_500, false, reference)).toEqual(everything)
  expect(scanFocus(held, card("nonfoil"), 10_500, false, reference)).toEqual(watching)
})
