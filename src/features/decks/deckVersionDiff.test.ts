import type { CatalogDb, CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import { analyzeDeck } from "./deckAnalysis"
import type { DeckCard } from "./deckCards"
import {
  defaultComparePair,
  diffDeckAnalysis,
  diffDeckPrices,
  diffVersionCards,
} from "./deckVersionDiff"

const card = (name: string, quantity: number, extra: Partial<DeckCard> = {}): DeckCard => ({
  name,
  quantity,
  ...extra,
})

describe("defaultComparePair", () => {
  it("returns undefined for fewer than 2 versions", () => {
    expect(defaultComparePair([])).toBeUndefined()
    expect(defaultComparePair([{ id: "v1", versionNumber: 1 }], "v1")).toBeUndefined()
  })

  it("pairs the previous version with the active version when active is newer", () => {
    const versions = [
      { id: "v2", versionNumber: 2 },
      { id: "v1", versionNumber: 1 },
      { id: "v3", versionNumber: 3 },
    ]
    expect(defaultComparePair(versions, "v2")).toEqual({ fromId: "v1", toId: "v2" })
    expect(defaultComparePair(versions, "v3")).toEqual({ fromId: "v2", toId: "v3" })
  })

  it("pairs the oldest version with the latest when the oldest is active", () => {
    const versions = [
      { id: "v1", versionNumber: 1 },
      { id: "v2", versionNumber: 2 },
    ]
    expect(defaultComparePair(versions, "v1")).toEqual({ fromId: "v1", toId: "v2" })
  })
})

describe("diffVersionCards", () => {
  it("splits added and cut cards, merges identical printings, and preserves sections", () => {
    const v1: DeckCard[] = [
      card("Sol Ring", 1, { oracleId: "o-sol", printingId: "p-sol-1" }),
      card("Cancel", 2, { oracleId: "o-cancel" }),
      card("Island", 10, { oracleId: "o-island" }),
      card("Negate", 2, { oracleId: "o-negate", section: "sideboard" }),
    ]
    const v2: DeckCard[] = [
      card("Sol Ring", 1, { oracleId: "o-sol", printingId: "p-sol-2" }),
      card("Counterspell", 2, { oracleId: "o-counter" }),
      card("Island", 12, { oracleId: "o-island" }),
      card("Arcane Signet", 1, { oracleId: "o-signet" }),
      card("Negate", 1, { oracleId: "o-negate", section: "sideboard" }),
    ]

    const diff = diffVersionCards(v1, v2)
    expect(diff.added.map((row) => [row.name, row.quantity, row.section])).toEqual([
      ["Arcane Signet", 1, "main"],
      ["Counterspell", 2, "main"],
      ["Island", 2, "main"],
    ])
    expect(diff.cut.map((row) => [row.name, row.quantity, row.section])).toEqual([
      ["Cancel", -2, "main"],
      ["Negate", -1, "sideboard"],
    ])
    expect(diff.addedCount).toBe(5)
    expect(diff.cutCount).toBe(3)
    expect(diff.fromCardCount).toBe(15)
    expect(diff.toCardCount).toBe(17)
    expect(diff.cardCountDelta).toBe(2)
  })

  it("reports zero changes for identical lists", () => {
    const list = [card("Forest", 4), card("Llanowar Elves", 4)]
    const diff = diffVersionCards(list, list)
    expect(diff.added).toEqual([])
    expect(diff.cut).toEqual([])
    expect(diff.addedCount).toBe(0)
    expect(diff.cutCount).toBe(0)
    expect(diff.cardCountDelta).toBe(0)
  })
})

describe("diffDeckAnalysis", () => {
  const detailsByName: Record<
    string,
    { manaCost?: string; typeLine: string; oracleText?: string }
  > = {
    "Forest": { typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)" },
    "Sol Ring": { manaCost: "{1}", typeLine: "Artifact", oracleText: "{T}: Add {C}{C}." },
    "Arcane Signet": {
      manaCost: "{2}",
      typeLine: "Artifact",
      oracleText: "{T}: Add one mana of any color in your commander's color identity.",
    },
    "Colossal Dreadmaw": { manaCost: "{4}{G}{G}", typeLine: "Creature — Dinosaur" },
    "Grizzly Bears": { manaCost: "{1}{G}", typeLine: "Creature — Bear" },
  }

  it("computes curve, average mana value, land, and ramp deltas", () => {
    const v1 = analyzeDeck({
      format: "commander",
      cards: [card("Forest", 35), card("Sol Ring", 1), card("Colossal Dreadmaw", 4)],
      details: (c) => detailsByName[c.name],
    })
    const v2 = analyzeDeck({
      format: "commander",
      cards: [
        card("Forest", 37),
        card("Sol Ring", 1),
        card("Arcane Signet", 1),
        card("Colossal Dreadmaw", 2),
        card("Grizzly Bears", 2),
      ],
      details: (c) => detailsByName[c.name],
    })

    const diff = diffDeckAnalysis(v1, v2)
    expect(diff.hasData).toBe(true)
    expect(diff.lands).toEqual({ from: 35, to: 37, delta: 2, fromModal: 0, toModal: 0 })
    expect(diff.ramp).toEqual({ from: 1, to: 2, delta: 1 })
    expect(diff.averageManaValue.from).toBeCloseTo((1 + 24) / 5)
    expect(diff.averageManaValue.to).toBeCloseTo((1 + 2 + 12 + 4) / 6)
    expect(diff.averageManaValue.delta).toBeLessThan(0)
    expect(diff.curve[2]).toEqual({ bucket: 2, from: 0, to: 3, delta: 3 })
    expect(diff.curve[6]).toEqual({ bucket: 6, from: 4, to: 2, delta: -2 })
  })
  it("marks hasData false when both versions are empty", () => {
    const empty = analyzeDeck({ format: "commander", cards: [], details: () => undefined })
    expect(diffDeckAnalysis(empty, empty).hasData).toBe(false)
  })
})

describe("diffDeckPrices", () => {
  function fakeDb(
    printings: CatalogPrinting[],
    prices: CatalogPrice[],
    hasPrices = true,
  ): Pick<
    CatalogDb,
    | "hasPrices"
    | "getPrintingsBatch"
    | "findPrintingsByCardIdsBatch"
    | "findPrintingsByNamesBatch"
    | "getPricesBatch"
  > {
    return {
      hasPrices: () => hasPrices,
      getPrintingsBatch: (_game, ids) => {
        const wanted = new Set(ids)
        const map = new Map<string, CatalogPrinting>()
        for (const p of printings) {
          if (wanted.has(p.printingId)) map.set(p.printingId, p)
        }
        return map
      },
      findPrintingsByCardIdsBatch: (_game, cardIds) => {
        const wanted = new Set(cardIds)
        const map = new Map<string, CatalogPrinting[]>()
        for (const p of printings) {
          if (!wanted.has(p.cardId)) continue
          const list = map.get(p.cardId) ?? []
          list.push(p)
          map.set(p.cardId, list)
        }
        return map
      },
      findPrintingsByNamesBatch: (_game, names) => {
        const wanted = new Set(names)
        const map = new Map<string, CatalogPrinting[]>()
        for (const p of printings) {
          if (!wanted.has(p.nameNormalized)) continue
          const list = map.get(p.nameNormalized) ?? []
          list.push(p)
          map.set(p.nameNormalized, list)
        }
        return map
      },
      getPricesBatch: (_game, ids) => {
        const wanted = new Set(ids)
        const map = new Map<string, CatalogPrice[]>()
        for (const price of prices) {
          if (!wanted.has(price.printingId)) continue
          const list = map.get(price.printingId) ?? []
          list.push(price)
          map.set(price.printingId, list)
        }
        return map
      },
    }
  }

  it("computes total and delta retail cents across printings and handles unpriced cards", () => {
    const db = fakeDb(
      [
        {
          game: "mtg",
          printingId: "p-sol",
          cardId: "c-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "p-study-cheap",
          cardId: "c-study",
          name: "Rhystic Study",
          nameNormalized: "rhystic study",
          setCode: "pcy",
          collectorNumber: "45",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "p-study-fancy",
          cardId: "c-study",
          name: "Rhystic Study",
          nameNormalized: "rhystic study",
          setCode: "wot",
          collectorNumber: "91",
          finishes: ["foil"],
        },
      ],
      [
        {
          game: "mtg",
          printingId: "p-sol",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 150,
          updatedAt: "2026-01-01",
        },
        {
          game: "mtg",
          printingId: "p-study-cheap",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 4200,
          updatedAt: "2026-01-01",
        },
        {
          game: "mtg",
          printingId: "p-study-fancy",
          finish: "foil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 9900,
          updatedAt: "2026-01-01",
        },
      ],
    )

    const v1 = [card("Sol Ring", 1, { printingId: "p-sol" }), card("Mystery Card", 1)]
    const v2 = [
      card("Sol Ring", 1, { printingId: "p-sol" }),
      card("Rhystic Study", 1),
      card("Mystery Card", 1),
    ]

    const diff = diffDeckPrices("mtg", v1, v2, db)
    expect(diff.available).toBe(true)
    expect(diff.fromCents).toBe(150)
    expect(diff.toCents).toBe(4350)
    expect(diff.deltaCents).toBe(4200)
    expect(diff.unpricedCards).toBe(1)
  })

  it("marks price diff unavailable when catalog has no prices", () => {
    const db = fakeDb([], [], false)
    const diff = diffDeckPrices("mtg", [card("Sol Ring", 1)], [card("Arcane Signet", 1)], db)
    expect(diff.available).toBe(false)
  })

  it("batches exact rawIds once across both versions, ignores retailCents 0, and skips fallbacks when exact prices exist", () => {
    const db = fakeDb(
      [
        {
          game: "mtg",
          printingId: "p-sol",
          cardId: "c-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "p-foil",
          cardId: "c-foil",
          name: "Foil Promo",
          nameNormalized: "foil promo",
          setCode: "prm",
          collectorNumber: "2",
          finishes: ["nonfoil", "foil"],
        },
      ],
      [
        {
          game: "mtg",
          printingId: "p-sol",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 150,
          updatedAt: "2026-01-01",
        },
        {
          game: "mtg",
          printingId: "p-foil",
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 0,
          updatedAt: "2026-01-01",
        },
        {
          game: "mtg",
          printingId: "p-foil",
          finish: "foil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 500,
          updatedAt: "2026-01-01",
        },
      ],
    )
    const pricesSpy = jest.spyOn(db, "getPricesBatch")
    const printingsSpy = jest.spyOn(db, "getPrintingsBatch")
    const byCardSpy = jest.spyOn(db, "findPrintingsByCardIdsBatch")
    const byNameSpy = jest.spyOn(db, "findPrintingsByNamesBatch")

    const diff = diffDeckPrices(
      "mtg",
      [card("Sol Ring", 1, { scryfallId: "p-sol" })],
      [
        card("Sol Ring", 1, { scryfallId: "p-sol" }),
        card("Foil Promo", 1, { scryfallId: "p-foil" }),
      ],
      db,
    )

    expect(diff).toEqual({
      available: true,
      fromCents: 150,
      toCents: 650,
      deltaCents: 500,
      unpricedCards: 0,
    })
    expect(pricesSpy).toHaveBeenCalledTimes(1)
    expect(printingsSpy).not.toHaveBeenCalled()
    expect(byCardSpy).not.toHaveBeenCalled()
    expect(byNameSpy).not.toHaveBeenCalled()
  })
})
