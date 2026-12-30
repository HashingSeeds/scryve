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
const held = { kind: "held" } as const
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

it("keeps enough looks for shine while the light is on and the card could be foil", () => {
  expect(scanFocus(held, card("nonfoil"), 20_000, true).readEveryMs).toBe(300)
  expect(scanFocus(held, card("foil"), 20_000, true).readEveryMs).toBe(600)
})
