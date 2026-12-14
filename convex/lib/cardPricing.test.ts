import {
  compressScryfallImagePath,
  decodeFinishes,
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  encodeFinishes,
  encodeRarity,
  expandScryfallImageUrls,
  parsePriceCents,
  priceCentsForFinish,
  trimPriceTuple,
} from "./cardPricing"

describe("cardPricing", () => {
  it("encodes and decodes finishes bitmasks and image paths", () => {
    const mask = encodeFinishes(["nonfoil", "foil", "etched"])
    expect(decodeFinishes(mask)).toEqual(["nonfoil", "foil", "etched"])
    expect(decodeFinishes(encodeFinishes([]))).toEqual(["nonfoil"])

    const compressed = compressScryfallImagePath(
      "https://cards.scryfall.io/normal/front/a/b/abcd.jpg?1234",
    )
    expect(compressed).toBe("front/a/b/abcd.jpg?1234")
    expect(expandScryfallImageUrls(compressed)).toEqual({
      imageUrl: "https://cards.scryfall.io/normal/front/a/b/abcd.jpg?1234",
      smallImageUrl: "https://cards.scryfall.io/small/front/a/b/abcd.jpg?1234",
    })
  })

  it("decodes printings and prices packs and adjusts prices by finish and condition", () => {
    const printings = decodeMtgPrintingsPack({
      version: "2026-11-24",
      sets: { cmm: "Commander Masters" },
      rows: [
        [
          "scry-1",
          "ora-1",
          "Sol Ring",
          "cmm",
          "410",
          encodeRarity("uncommon"),
          encodeFinishes(["nonfoil", "foil"]),
          504123,
          "front/1/2/scry-1.jpg",
        ],
      ],
    })
    expect(printings.printings).toEqual([
      {
        printingId: "scry-1",
        cardId: "ora-1",
        name: "Sol Ring",
        setCode: "cmm",
        setName: "Commander Masters",
        collectorNumber: "410",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
        tcgplayerId: 504123,
        imageUrl: "https://cards.scryfall.io/normal/front/1/2/scry-1.jpg",
        smallImageUrl: "https://cards.scryfall.io/small/front/1/2/scry-1.jpg",
      },
    ])

    const tuple = trimPriceTuple([
      parsePriceCents("2.00"),
      parsePriceCents("5.00"),
      undefined,
      parsePriceCents("1.50"),
      undefined,
      parsePriceCents("2.49"),
      parsePriceCents("5.99"),
      parsePriceCents("1.10"),
      parsePriceCents("2.75"),
    ])
    expect(tuple).toEqual([200, 500, null, 150, null, 249, 599, 110, 275])

    const decoded = decodeMtgPricesPack({
      version: "2026-11-24",
      asOf: 1_700_000_000_000,
      prices: { "scry-1": tuple! },
    })
    const price = decoded.prices[0]
    expect(printings.splitCardIds).toEqual([])
    expect(decoded.ckOutOfStock).toEqual([])
    expect(decoded.ckNames).toEqual({})
    expect(priceCentsForFinish(price, "nonfoil", "NM", "tcgplayer")).toBe(200)
    expect(priceCentsForFinish(price, "nonfoil", "LP", "tcgplayer")).toBe(170)
    expect(priceCentsForFinish(price, "foil", "NM", "tcgplayer")).toBe(500)
    expect(priceCentsForFinish(price, "nonfoil", "NM", "cardkingdom")).toBe(249)
    expect(priceCentsForFinish(price, "foil", "NM", "cardkingdom_buylist")).toBe(275)
    expect(priceCentsForFinish(price, "nonfoil", "NM", "cardmarket")).toBe(150)
    expect(priceCentsForFinish(price, "etched", "NM", "tcgplayer")).toBeUndefined()
    expect(priceCentsForFinish(price, "foil", "NM", "cardmarket")).toBeUndefined()

    const stockPack = decodeMtgPricesPack({
      version: "2026-12-03",
      asOf: 1_764_000_000_000,
      prices: {
        "scry-low": [
          100,
          null,
          null,
          null,
          null,
          200,
          null,
          null,
          null,
          null,
          null,
          null,
          2,
          null,
          1,
          95,
          249,
          1,
          199,
          3,
          149,
          null,
          210,
          95,
        ],
      },
    })
    expect(stockPack.prices[0]).toMatchObject({
      printingId: "scry-low",
      ckQty: 2,
      ckFoilQty: undefined,
      mpQty: 1,
      mpBelowLpCents: 95,
      ckNmCents: 249,
      ckNmQty: 1,
      ckLpCents: 199,
      ckLpQty: 3,
      ckAnyCents: 149,
      ckAnyQty: undefined,
      mpNmCents: 210,
      mpAnyCents: 95,
    })
  })

  it("supports reverse_holo and first_ed finishes, full rarity labels, and TCGdex image expansion", () => {
    const mask = encodeFinishes(["nonfoil", "foil", "reverse_holo", "first_ed"])
    expect(decodeFinishes(mask)).toEqual(["nonfoil", "foil", "reverse_holo", "first_ed"])
    expect(expandScryfallImageUrls("https://assets.tcgdex.net/en/sv/sv03/125/high.webp")).toEqual({
      imageUrl: "https://assets.tcgdex.net/en/sv/sv03/125/high.webp",
      smallImageUrl: "https://assets.tcgdex.net/en/sv/sv03/125/low.webp",
    })
    const decoded = decodeMtgPrintingsPack({
      version: "2026-12-14",
      sets: { obf: "Obsidian Flames" },
      rows: [
        [
          "sv03-125",
          "sv03-125",
          "Charizard ex",
          "obf",
          "125/197",
          encodeRarity("Double Rare"),
          encodeFinishes(["foil", "reverse_holo"]),
          509879,
          "https://assets.tcgdex.net/en/sv/sv03/125/high.webp",
          "",
        ],
      ],
    })
    expect(decoded.printings[0].rarity).toBe("Double Rare")
    expect(decoded.printings[0].smallImageUrl).toBe(
      "https://assets.tcgdex.net/en/sv/sv03/125/low.webp",
    )

    const values = new Array<number | undefined>(26)
    values[0] = 100
    values[24] = 250
    values[25] = 400
    const pack = decodeMtgPricesPack({
      version: "2026-12-14",
      asOf: 1_765_000_000_000,
      prices: { "sv03-125": trimPriceTuple(values)! },
    })
    expect(priceCentsForFinish(pack.prices[0], "nonfoil")).toBe(100)
    expect(priceCentsForFinish(pack.prices[0], "reverse_holo")).toBe(250)
    expect(priceCentsForFinish(pack.prices[0], "first_ed")).toBe(400)
  })
})
