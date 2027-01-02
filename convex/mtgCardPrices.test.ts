import { makeConvexTest } from "../test/convexTest"
import { internal } from "./_generated/api"
import type { DecodedPrinting } from "./lib/cardPricing"
import {
  buildMtgCardPriceRows,
  findPrinting,
  quotePrinting,
  type CardPricePrinting,
} from "./lib/mtgCardPrices"

function printing(
  printingId: string,
  name: string,
  overrides: Partial<DecodedPrinting> = {},
): DecodedPrinting {
  return {
    printingId,
    cardId: `oracle-${name}`,
    name,
    setCode: "tst",
    setName: "Test Set",
    collectorNumber: "1",
    rarity: "rare",
    finishes: ["nonfoil"],
    ...overrides,
  }
}

describe("TCGPlayer server prices", () => {
  it("keeps every priced printing per card name and skips unpriced ones", () => {
    const rows = buildMtgCardPriceRows(
      [
        printing("a", "Sol Ring", { tcgplayerId: 10, collectorNumber: "1" }),
        printing("b", "Sol Ring", { tcgplayerId: 11, collectorNumber: "2" }),
        printing("c", "Sol Ring", { tcgplayerId: 12, collectorNumber: "3" }),
        printing("d", "Lightning Bolt", { setCode: "lea", collectorNumber: "161" }),
        printing("e", "Unpriced Card"),
      ],
      [
        { printingId: "a", usdCents: 500, usdFoilCents: 2000 },
        { printingId: "b", usdCents: 300, usdFoilCents: 2500, usdEtchedCents: 4000 },
        { printingId: "c", usdCents: 300 },
        { printingId: "d", usdCents: 0 },
        { printingId: "e" },
      ],
    )
    expect(rows).toEqual([
      {
        name: "Sol Ring",
        printings: [
          {
            scryfallId: "a",
            setCode: "tst",
            collectorNumber: "1",
            tcgplayerId: 10,
            usdCents: 500,
            usdFoilCents: 2000,
          },
          {
            scryfallId: "b",
            setCode: "tst",
            collectorNumber: "2",
            tcgplayerId: 11,
            usdCents: 300,
            usdFoilCents: 2500,
            usdEtchedCents: 4000,
          },
          { scryfallId: "c", setCode: "tst", collectorNumber: "3", tcgplayerId: 12, usdCents: 300 },
        ],
      },
    ])
  })

  it("selects a printing and quotes finish and condition like the app", () => {
    const printings: CardPricePrinting[] = [
      {
        scryfallId: "a",
        setCode: "cmm",
        collectorNumber: "123",
        tcgplayerId: 10,
        usdCents: 500,
        usdFoilCents: 2000,
        usdEtchedCents: 3000,
      },
      {
        scryfallId: "b",
        setCode: "fic",
        collectorNumber: "357",
        tcgplayerId: 11,
        usdCents: 300,
        usdFoilCents: 1000,
      },
    ]
    expect(findPrinting(printings, { scryfallId: "B" })?.setCode).toBe("fic")
    expect(findPrinting(printings, { setCode: "cmm", collectorNumber: "123" })?.scryfallId).toBe(
      "a",
    )
    expect(findPrinting(printings, { setCode: "lea", collectorNumber: "1" })).toBeUndefined()
    expect(quotePrinting(printings, "nonfoil", "NM")).toMatchObject({
      cents: 300,
      printing: { scryfallId: "b" },
    })
    expect(quotePrinting(printings, "nonfoil", "MP")).toMatchObject({ cents: 204 })
    expect(quotePrinting(printings, "foil", "NM")).toMatchObject({
      cents: 1000,
      printing: { scryfallId: "b" },
    })
    expect(quotePrinting(printings, "etched", "NM")).toMatchObject({
      cents: 3000,
      printing: { scryfallId: "a" },
    })
    expect(quotePrinting([printings[1]!], "etched", "NM")).toBeUndefined()
  })

  it("writes a version, sweeps stale prices, and replaces them on the next version", async () => {
    const t = makeConvexTest()
    const card = (name: string, cents: number) => ({
      name,
      printings: [
        { scryfallId: "11111111-1111-4111-8111-111111111111", setCode: "lea", usdCents: cents },
      ],
    })
    expect(
      await t.mutation(internal.mtgCardPrices.writeDatasetBatch, {
        version: "v1",
        asOf: 100,
        offset: 0,
        cards: [card("Sol Ring", 500), card("Lightning Bolt", 250)],
      }),
    ).toBe(2)
    expect(
      await t.mutation(internal.mtgCardPrices.sweepDatasetBatch, {
        version: "v1",
        total: 2,
        cursor: null,
      }),
    ).toEqual({ cursor: null })
    expect(await t.query(internal.mtgCardPrices.datasetSync, {})).toMatchObject({ version: "v1" })

    expect(
      await t.mutation(internal.mtgCardPrices.writeDatasetBatch, {
        version: "v2",
        asOf: 200,
        storedVersion: "v1",
        offset: 0,
        cards: [card("Sol Ring", 450)],
      }),
    ).toBe(1)
    await t.mutation(internal.mtgCardPrices.sweepDatasetBatch, {
      version: "v2",
      total: 1,
      cursor: null,
    })
    const rows = await t.run((ctx) => ctx.db.query("mtgCardPrices").collect())
    expect(rows.map((row) => [row.name, row.printings[0]?.usdCents, row.version])).toEqual([
      ["Sol Ring", 450, "v2"],
    ])
  })
})
