import { deckScanSlot } from "./deckScanSlot"

const MAIN_AND_SIDE = ["main", "sideboard"]

it("keeps same-name cards with different collector IDs in separate slots", () => {
  const input = {
    name: "Rocks.D.Xebec",
    sections: ["main"],
    inPlace: 0,
    extra: undefined,
    cards: [{ name: "Rocks.D.Xebec", quantity: 1, cardId: "OP17-118" }],
  }
  expect(deckScanSlot({ ...input, cardId: "op17-039" }).kind).toBe("extra")
  expect(deckScanSlot({ ...input, cardId: "op17-118" }).kind).toBe("slot")
})

it("fills the open slot a card has on the list", () => {
  expect(
    deckScanSlot({
      cards: [{ name: "Sol Ring", quantity: 1 }],
      sections: ["commander", "main", "sideboard"],
      name: "Sol Ring",
      inPlace: 0,
      extra: undefined,
    }),
  ).toEqual({ kind: "slot", section: "main", nth: 1, of: 1 })
})

it("makes a copy past the open slots an extra, kept in the box or added where chosen", () => {
  const deck = { cards: [{ name: "Sol Ring", quantity: 1 }], sections: MAIN_AND_SIDE }
  expect(deckScanSlot({ ...deck, name: "Sol Ring", inPlace: 1, extra: undefined })).toEqual({
    kind: "extra",
    section: undefined,
  })
  expect(deckScanSlot({ ...deck, name: "Mox Opal", inPlace: 0, extra: "sideboard" })).toEqual({
    kind: "extra",
    section: "sideboard",
  })
})

it("counts four copies in a 60-card deck one slot at a time", () => {
  const deck = {
    cards: [
      { name: "Lightning Bolt", quantity: 4 },
      { name: "Mountain", quantity: 20 },
    ],
    sections: MAIN_AND_SIDE,
    name: "Lightning Bolt",
    extra: undefined,
  }
  expect([0, 1, 2, 3, 4].map((inPlace) => deckScanSlot({ ...deck, inPlace }))).toEqual([
    { kind: "slot", section: "main", nth: 1, of: 4 },
    { kind: "slot", section: "main", nth: 2, of: 4 },
    { kind: "slot", section: "main", nth: 3, of: 4 },
    { kind: "slot", section: "main", nth: 4, of: 4 },
    { kind: "extra", section: undefined },
  ])
})

it("fills the sideboard once the main deck's copies are in", () => {
  const deck = {
    cards: [
      { name: "Pyroblast", quantity: 1 },
      { name: "Pyroblast", quantity: 2, section: "sideboard" },
    ],
    sections: MAIN_AND_SIDE,
    name: "Pyroblast",
    extra: undefined,
  }
  expect(deckScanSlot({ ...deck, inPlace: 1 })).toEqual({
    kind: "slot",
    section: "sideboard",
    nth: 1,
    of: 2,
  })
})

it("adds to the main deck when the list is empty and extras go there", () => {
  expect(
    deckScanSlot({ cards: [], sections: MAIN_AND_SIDE, name: "Forest", inPlace: 0, extra: "main" }),
  ).toEqual({ kind: "extra", section: "main" })
})
