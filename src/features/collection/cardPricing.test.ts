import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  bestRetailPriceCents,
  catalogSetIndex,
  CHECKOUT_PRICES_MAX_AGE_MS,
  estimateListPrices,
  listCardPrintings,
  listCardPrintingsBatch,
  lookupPrintingPrice,
  normalizePrintingName,
  preferredFinish,
  PRICES_MAX_AGE_MS,
  pricesAreStale,
  resolveCardPrinting,
  resolveCardPrintings,
  STALE_PRICES_AGE_MS,
  summarizePrintingPrices,
  valueCollectionEntries,
} from "./cardPricing"

function printing(
  printingId: string,
  cardId: string,
  name: string,
  extras: Partial<CatalogPrinting> = {},
): CatalogPrinting {
  return {
    game: "mtg",
    printingId,
    cardId,
    name,
    nameNormalized: normalizePrintingName(name),
    setCode: "tst",
    collectorNumber: "1",
    finishes: ["nonfoil"],
    ...extras,
  }
}

function price(
  printingId: string,
  retailCents: number,
  extras: Partial<CatalogPrice> = {},
): CatalogPrice {
  return {
    game: "mtg",
    printingId,
    finish: "nonfoil",
    source: "tcgplayer",
    currency: "USD",
    retailCents,
    updatedAt: "2026-12-07T00:00:00Z",
    ...extras,
  }
}

describe("card pricing", () => {
  beforeEach(() => {
    catalogDb.clearAll()
  })

  it("ignores a zero retail price and falls back across source and finish", () => {
    const row = (finish: string, source: string, retailCents: number) =>
      price("p-1", retailCents, { finish, source })

    expect(
      summarizePrintingPrices([row("nonfoil", "tcgplayer", 0)], "nonfoil", "NM").retailCents,
    ).toBeUndefined()
    expect(
      summarizePrintingPrices(
        [row("nonfoil", "tcgplayer", 0), row("nonfoil", "cardkingdom", 300)],
        "nonfoil",
        "NM",
      ).retailCents,
    ).toBe(300)
    expect(
      bestRetailPriceCents([row("nonfoil", "tcgplayer", 0), row("foil", "tcgplayer", 450)]),
    ).toBe(450)
    expect(
      bestRetailPriceCents([row("foil", "tcgplayer", 0), row("etched", "cardkingdom", 700)]),
    ).toBe(700)
    expect(
      bestRetailPriceCents([row("nonfoil", "tcgplayer", 0), row("foil", "cardkingdom", 0)]),
    ).toBeUndefined()
  })

  it("scales a stored retail price by condition without downloading a pack", () => {
    catalogDb.replacePrintings("mtg", [printing("p-sol", "c-sol", "Sol Ring")], "v1")
    catalogDb.replacePrices("mtg", [price("p-sol", 200)])
    expect(lookupPrintingPrice("mtg", "p-sol", "nonfoil", "LP").retailCents).toBe(
      Math.round(200 * 0.85),
    )
    expect(lookupPrintingPrice("mtg", "missing", "nonfoil", "NM").retailCents).toBeUndefined()
  })

  it("multiplies unit prices by quantity", () => {
    catalogDb.replacePrices("mtg", [
      price("p-sol", 125),
      price("p-bolt", 40, { source: "cardkingdom", buylistCents: 10, retailCents: undefined }),
    ])
    const valued = valueCollectionEntries("mtg", [
      { printingId: "p-sol", finish: "nonfoil", condition: "NM", quantity: 2 },
      { printingId: "p-bolt", finish: "nonfoil", condition: "NM", quantity: 3 },
      { printingId: "missing", finish: "nonfoil", condition: "NM", quantity: 1 },
    ])
    expect(valued.items.map((item) => [item.retailCents, item.buylistCents])).toEqual([
      [125, 0],
      [0, 10],
      [0, 0],
    ])
    expect(valued.totals).toEqual({ cards: 6, retailCents: 250, buylistCents: 30 })
  })

  it("treats a price list as stale at each freshness boundary", () => {
    const now = 10_000_000
    expect(pricesAreStale(undefined, now)).toBe(false)
    expect(pricesAreStale(now - STALE_PRICES_AGE_MS + 1, now)).toBe(false)
    expect(pricesAreStale(now - STALE_PRICES_AGE_MS, now)).toBe(true)
    expect(
      pricesAreStale(now - CHECKOUT_PRICES_MAX_AGE_MS + 1, now, CHECKOUT_PRICES_MAX_AGE_MS),
    ).toBe(false)
    expect(pricesAreStale(now - CHECKOUT_PRICES_MAX_AGE_MS, now, CHECKOUT_PRICES_MAX_AGE_MS)).toBe(
      true,
    )
    expect(pricesAreStale(now - PRICES_MAX_AGE_MS + 1, now, PRICES_MAX_AGE_MS)).toBe(false)
    expect(pricesAreStale(now - PRICES_MAX_AGE_MS, now, PRICES_MAX_AGE_MS)).toBe(true)
  })
})

describe("printing resolution", () => {
  beforeEach(() => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("p-sol-old", "c-sol", "Sol Ring", { setCode: "lea", collectorNumber: "269" }),
        printing("p-sol-new", "c-sol", "Sol Ring", { setCode: "cmm", collectorNumber: "410" }),
        printing("p-alpha", "c-alpha", "Alpha", { setCode: "a" }),
        printing("p-alpha-b", "c-alpha", "Alpha", { setCode: "b", collectorNumber: "2" }),
        printing("p-weird", "c-weird", "Weird", { setCode: "w" }),
        printing("p-lone", "c-lone", "Lone", { setCode: "l" }),
        printing("p-foil", "c-foil", "Foil Only", { finishes: ["foil"] }),
        printing("p-etched", "c-etched", "Etched Only", { finishes: ["etched", "foil"] }),
      ],
      "v1",
    )
  })

  it("uses the first collector number in the requested set", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("p-cmm-1", "ora-a", "Alpha Card", { setCode: "cmm", collectorNumber: "50" }),
        printing("p-cmm-2", "ora-b", "Beta Card", { setCode: "cmm", collectorNumber: "350" }),
        printing("p-cmm-2b", "ora-b", "Beta Card", { setCode: "cmm", collectorNumber: "351" }),
        printing("p-neo-1", "ora-a", "Alpha Card", { setCode: "neo", collectorNumber: "9" }),
        printing("p-neo-2", "ora-c", "Gamma Card", { setCode: "neo", collectorNumber: "1" }),
      ],
      "v1",
    )
    const index = catalogSetIndex("mtg", "cmm")
    expect(index?.get("Alpha Card")?.printingId).toBe("p-cmm-1")
    expect(index?.get("Beta Card")?.printingId).toBe("p-cmm-2")
    expect(index?.has("Gamma Card")).toBe(false)
    expect(catalogSetIndex("mtg", "nope")).toBeUndefined()
  })

  it("prefers the stated printing, then the name, and keeps a missing stated id", () => {
    expect(
      resolveCardPrinting("mtg", { name: "Sol Ring", printingId: "p-sol-new" }).printing
        ?.printingId,
    ).toBe("p-sol-new")

    const missingName = resolveCardPrinting("mtg", { name: "Sol Ring", printingId: "gone" })
    expect(missingName.printing?.printingId).toBe("p-sol-new")
    expect(missingName.statedId).toBe("gone")

    const kept = resolveCardPrinting(
      "mtg",
      { name: "Sol Ring", printingId: "gone" },
      { match: "keepStated" },
    )
    expect(kept.printing).toBeUndefined()
    expect(kept.statedId).toBe("gone")
    expect(kept.nameKey).toBe("sol ring")

    const filled = resolveCardPrinting("mtg", { name: "Sol Ring" }, { match: "keepStated" })
    expect(filled.printing?.printingId).toBe("p-sol-new")
    expect(filled.statedId).toBeUndefined()

    const exact = resolveCardPrinting(
      "mtg",
      { name: "Sol Ring", scryfallId: "gone" },
      { match: "statedOnly" },
    )
    expect(exact.printing).toBeUndefined()
    expect(exact.statedId).toBe("gone")

    const absent = resolveCardPrinting("mtg", { name: "Not A Card" })
    expect(absent.printing).toBeUndefined()
    expect(absent.nameKey).toBe("not a card")
  })

  it("matches a missing stated id by collector code before the first same-name row", () => {
    catalogDb.replacePrintings(
      "onepiece",
      [
        printing("tcg:1", "OP01-003", "Monkey.D.Luffy", {
          game: "onepiece",
          setCode: "op01",
          collectorNumber: "OP01-003",
        }),
        printing("tcg:2", "OP01-024", "Monkey.D.Luffy", {
          game: "onepiece",
          setCode: "op01",
          collectorNumber: "OP01-024",
          variant: "Parallel",
        }),
        printing("tcg:3", "OP01-024", "Monkey.D.Luffy", {
          game: "onepiece",
          setCode: "op01",
          collectorNumber: "OP01-024",
        }),
      ],
      "v1",
    )
    const picked = resolveCardPrinting("onepiece", {
      name: "Monkey.D.Luffy",
      printingId: "OP01-024",
      setCode: "op01",
      collectorNumber: "OP01-024",
    })
    expect(picked.printing?.printingId).toBe("tcg:3")
  })

  it("resolves a batch with one printing lookup", () => {
    const batch = jest.spyOn(catalogDb, "getPrintingsBatch")
    const single = jest.spyOn(catalogDb, "getPrinting")
    try {
      const resolved = resolveCardPrintings("mtg", [
        { name: "Sol Ring", scryfallId: "p-sol-new" },
        { name: "Alpha", printingId: "missing" },
        { name: "Weird" },
        { name: "Gone" },
      ])
      expect(resolved.map((row) => row.printing?.printingId)).toEqual([
        "p-sol-new",
        "p-alpha",
        "p-weird",
        undefined,
      ])
      expect(batch).toHaveBeenCalledTimes(1)
      expect(single).not.toHaveBeenCalled()
    } finally {
      batch.mockRestore()
      single.mockRestore()
    }
  })

  it("lists printings by card id, stated card, name, then one printing", () => {
    expect(
      listCardPrintings("mtg", { name: "Weird", cardId: "c-sol" }).map((row) => row.printingId),
    ).toEqual(["p-sol-new", "p-sol-old"])

    expect(
      listCardPrintings(
        "mtg",
        { name: "Weird", cardId: "p-sol-new" },
        { cardIdMayBePrinting: true },
      ).map((row) => row.printingId),
    ).toEqual(["p-sol-new", "p-sol-old"])

    expect(
      listCardPrintings("mtg", { name: "Weird", printingId: "p-alpha" }).map(
        (row) => row.printingId,
      ),
    ).toEqual(["p-alpha", "p-alpha-b"])

    expect(
      listCardPrintings("mtg", {
        name: "Weird",
        oracleId: "missing-oracle",
        printingId: "p-alpha",
      }).map((row) => row.printingId),
    ).toEqual(["p-weird"])

    expect(
      listCardPrintings(
        "mtg",
        { name: "Not A Card", cardId: "missing-card", printingId: "p-lone" },
        { lonePrinting: true },
      ).map((row) => row.printingId),
    ).toEqual(["p-lone"])

    expect(listCardPrintings("mtg", { name: "Not A Card" })).toEqual([])
  })

  it("lists a batch in the same order as the cards", () => {
    const groups = listCardPrintingsBatch(
      "mtg",
      [
        { name: "Weird", cardId: "c-alpha" },
        { name: "Weird", printingId: "p-sol-old" },
        { name: "Not A Card", cardId: "missing", printingId: "p-lone" },
      ],
      { lonePrinting: true },
    )
    expect(groups.map((group) => group.map((row) => row.printingId))).toEqual([
      ["p-alpha", "p-alpha-b"],
      ["p-sol-new", "p-sol-old"],
      ["p-lone"],
    ])
  })

  it("prefers a finish the printing actually has", () => {
    expect(preferredFinish(undefined, "foil")).toBe("foil")
    expect(preferredFinish({ finishes: [] }, "etched")).toBe("etched")
    expect(preferredFinish({ finishes: ["nonfoil", "foil"] }, "etched")).toBe("nonfoil")
    expect(preferredFinish({ finishes: ["foil"] }, "nonfoil")).toBe("foil")
    expect(preferredFinish({ finishes: ["etched", "foil"] }, "nonfoil")).toBe("etched")
    const etched = catalogDb.getPrinting("mtg", "p-etched")
    expect(preferredFinish(etched, "nonfoil")).toBe("etched")
  })

  it("prices the stated printing, otherwise the cheapest printing of that card", () => {
    catalogDb.replacePrices("mtg", [
      price("p-sol-old", 80),
      price("p-sol-new", 400),
      price("p-alpha-b", 20),
      price("p-weird", 10),
    ])

    const exact = estimateListPrices("mtg", [
      [{ name: "Sol Ring", quantity: 2, printingId: "p-sol-new" }],
    ])
    expect(exact[0]).toEqual({ totalCents: 800, pricedCards: 2, unpricedCards: 0 })

    const cheapestSibling = estimateListPrices("mtg", [
      [{ name: "Weird", quantity: 1, printingId: "p-alpha" }],
    ])
    expect(cheapestSibling[0].totalCents).toBe(20)

    const nameInsteadOfSibling = estimateListPrices("mtg", [
      [{ name: "Weird", quantity: 1, oracleId: "missing-oracle", printingId: "p-alpha" }],
    ])
    expect(nameInsteadOfSibling[0].totalCents).toBe(10)

    const missing = estimateListPrices("mtg", [[{ name: "Not A Card", quantity: 4 }]])
    expect(missing[0]).toEqual({ totalCents: 0, pricedCards: 0, unpricedCards: 4 })
  })

  it("does not match empty normalized names against punctuation-only cards", () => {
    catalogDb.replacePrintings("mtg", [printing("p-blank", "c-blank", "_____")], "v-blank")
    catalogDb.replacePrices("mtg", [price("p-blank", 500)])

    expect(estimateListPrices("mtg", [[{ name: "???", quantity: 1 }]])[0]).toEqual({
      totalCents: 0,
      pricedCards: 0,
      unpricedCards: 1,
    })
    expect(listCardPrintings("mtg", { name: "???" })).toEqual([])
    expect(listCardPrintingsBatch("mtg", [{ name: "???" }])).toEqual([[]])
  })

  it("queries card IDs once when mixing oracle IDs and printing-only siblings", () => {
    const findPrintingsByCardIdsBatch = jest.fn(
      catalogDb.findPrintingsByCardIdsBatch.bind(catalogDb),
    )
    const groups = listCardPrintingsBatch(
      "mtg",
      [
        { name: "Sol Ring", oracleId: "c-sol" },
        { name: "Sol Ring", printingId: "p-sol-old" },
      ],
      {
        db: {
          getPrintingsBatch: catalogDb.getPrintingsBatch.bind(catalogDb),
          findPrintingsByCardIdsBatch,
          findPrintingsByNamesBatch: catalogDb.findPrintingsByNamesBatch.bind(catalogDb),
        },
      },
    )
    expect(findPrintingsByCardIdsBatch).toHaveBeenCalledTimes(1)
    expect(groups.map((group) => group.map((row) => row.printingId))).toEqual([
      ["p-sol-new", "p-sol-old"],
      ["p-sol-new", "p-sol-old"],
    ])
  })

  it("normalizes a printing name the catalog can index", () => {
    expect(normalizePrintingName("Ángel's Grace")).toBe("angels grace")
  })
})
