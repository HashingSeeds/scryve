import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { readWants, writeWants } from "./tradeWants"
import { normalizePrintingName } from "../collection/cardPricing"

const CARDS: Record<string, string[]> = {
  "Sol Ring": ["c21", "cmr"],
  "Battle Angels of Tyr": ["clb"],
  "Sword of Fire and Ice": ["2xm"],
  "Jace, the Mind Sculptor": ["wwk"],
  "Foil": ["ulg"],
  "Need for Speed": ["tmp"],
}

function find(name: string) {
  const key = normalizePrintingName(name)
  const card = Object.keys(CARDS).find((known) => normalizePrintingName(known) === key)
  return card
    ? CARDS[card].map((setCode): CatalogPrinting => ({
        game: "mtg",
        printingId: `${setCode}-${key}`,
        cardId: key,
        name: card,
        nameNormalized: key,
        setCode,
        collectorNumber: "1",
        finishes: ["nonfoil", "foil"],
      }))
    : []
}

const read = (text: string) =>
  readWants(text, find).map((line) => (line.kind === "card" ? line.want : line.text))

describe("trade wants", () => {
  it("reads a sentence the way a player says it", () => {
    expect(read("I want sol ring non foil of any printing, and battle angels of tyr clb")).toEqual([
      { name: "Sol Ring", quantity: 1, finish: "nonfoil" },
      { name: "Battle Angels of Tyr", quantity: 1, setCode: "clb" },
    ])
  })

  it("keeps commas and ands that belong to a card's name", () => {
    expect(
      read("jace, the mind sculptor and sword of fire and ice foil, sol ring").map((want) =>
        typeof want === "string" ? want : want.name,
      ),
    ).toEqual(["Jace, the Mind Sculptor", "Sword of Fire and Ice", "Sol Ring"])
  })

  it("reads quantities and a pasted list", () => {
    expect(read("2x Sol Ring (CMR) 472 *F*\n\n1 foil")).toEqual([
      { name: "Sol Ring", quantity: 2, setCode: "cmr", finish: "foil" },
      { name: "Foil", quantity: 1 },
    ])
  })

  it("keeps a name that starts like a request", () => {
    expect(read("need for speed, i need sol ring")).toMatchObject([
      { name: "Need for Speed" },
      { name: "Sol Ring" },
    ])
  })

  it("keeps large quantities", () => {
    expect(read("999 sol ring")).toMatchObject([{ quantity: 999 }])
  })

  it("leaves what it can't match for the player to search", () => {
    expect(read("rift, sol ring zzz")).toEqual(["rift", "sol ring zzz"])
  })

  it("writes a list that reads back the same", () => {
    const text = "2 Sol Ring (CMR) nonfoil\nJace, the Mind Sculptor\nrift"
    expect(writeWants(readWants(text, find))).toBe(text)
  })
})
