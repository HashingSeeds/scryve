import {
  ART_HASH_AMBIGUITY_DISTANCE,
  buildOnePiecePrintingsAndPrices,
  canonicalArtHashes,
} from "./onePiecePrintingsAndPrices"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  priceCentsForFinish,
} from "../../../convex/lib/cardPricing"
import { artHashDistance, pickClosestArtHash } from "../../../src/features/decks/artHash"

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  })
}

describe("onePiecePrintingsAndPrices", () => {
  it("keeps the printed name, the card code, and a parallel as its own printing", async () => {
    const fetcher = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith("/68/groups")) {
        return jsonResponse({
          results: [
            { groupId: 3188, name: "OP01: Romance Dawn", abbreviation: "OP01" },
            { groupId: 3170, name: "ST01: Revision Pack", abbreviation: "ST01" },
            { groupId: 3169, name: "ST01: Straw Hat Crew", abbreviation: "ST01" },
          ],
        })
      }
      if (url.endsWith("/68/3188/products")) {
        return jsonResponse({
          results: [
            {
              productId: 450085,
              name: "Romance Dawn - Booster Pack",
              imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/450085_200w.jpg",
              extendedData: [],
            },
            {
              productId: 453505,
              name: "Trafalgar Law (002)",
              imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/453505_200w.jpg",
              extendedData: [
                { name: "Number", value: "OP01-002" },
                { name: "Rarity", value: "L" },
              ],
            },
            {
              productId: 453599,
              name: "Monkey.D.Luffy (024) (Parallel)",
              imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/453599_200w.jpg",
              extendedData: [{ name: "Number", value: "OP01-024" }],
            },
          ],
        })
      }
      if (url.endsWith("/68/3169/products") || url.endsWith("/68/3170/products")) {
        const revision = url.includes("/3170/")
        return jsonResponse({
          results: [
            {
              productId: revision ? 9002 : 9001,
              name: "Monkey.D.Luffy (001)",
              imageUrl: `https://tcgplayer-cdn.tcgplayer.com/product/${revision ? 9002 : 9001}_200w.jpg`,
              extendedData: [{ name: "Number", value: "ST01-001" }],
            },
          ],
        })
      }
      if (url.endsWith("/68/3169/prices") || url.endsWith("/68/3170/prices")) {
        const revision = url.includes("/3170/")
        return jsonResponse({
          results: [
            {
              productId: revision ? 9002 : 9001,
              subTypeName: revision ? "Normal" : "Foil",
              marketPrice: revision ? 0.5 : null,
            },
          ],
        })
      }
      if (url.endsWith("/68/3188/prices")) {
        return jsonResponse({
          results: [
            { productId: 453505, subTypeName: "Normal", marketPrice: 1.25 },
            { productId: 453599, subTypeName: "Foil", marketPrice: 4.5 },
          ],
        })
      }
      return new Response("Not found", { status: 404 })
    }) as unknown as typeof fetch

    const readArtHash = jest.fn(async (url: string) =>
      url.endsWith("/9001_200w.jpg") ? "0c0c88b024267650" : "a7834d4dd263670d",
    )
    const { printingsPack, pricesPack } = await buildOnePiecePrintingsAndPrices(
      fetcher,
      undefined,
      readArtHash,
    )
    const decoded = decodeMtgPrintingsPack(printingsPack)
    expect(decoded.printings.map((printing) => printing.name).sort()).toEqual([
      "Monkey.D.Luffy",
      "Monkey.D.Luffy",
      "Monkey.D.Luffy",
      "Trafalgar Law",
    ])
    const law = decoded.printings.find((printing) => printing.printingId === "tcg:453505")
    expect(law).toMatchObject({
      setCode: "op01",
      collectorNumber: "OP01-002",
      setName: "OP01: Romance Dawn",
    })
    expect(law?.artHash).toBeUndefined()
    const luffy = decoded.printings.find((printing) => printing.printingId === "tcg:453599")
    expect(luffy?.variant).toBe("Parallel")
    expect(luffy?.collectorNumber).toBe("OP01-024")
    const original = decoded.printings.find((printing) => printing.printingId === "tcg:9001")
    const revision = decoded.printings.find((printing) => printing.printingId === "tcg:9002")
    expect(original?.variant).toBeUndefined()
    expect(original?.artHash).toBe("0c0c88b024267650")
    expect(original?.setName).toBe("ST01: Straw Hat Crew")
    expect(revision?.variant).toBe("Revision")
    expect(revision?.artHash).toBe("a7834d4dd263670d")
    expect(readArtHash).toHaveBeenCalledTimes(2)
    expect(original?.collectorNumber).toBe("ST01-001")
    const prices = decodeMtgPricesPack(pricesPack)
    expect(original?.finishes).toEqual(["foil"])
    expect(prices.prices.find((row) => row.printingId === "tcg:9001")).toBeUndefined()
    expect(
      priceCentsForFinish(
        prices.prices.find((price) => price.printingId === "tcg:453505"),
        "nonfoil",
      ),
    ).toBe(125)
    expect(
      priceCentsForFinish(
        prices.prices.find((price) => price.printingId === "tcg:453599"),
        "foil",
      ),
    ).toBe(450)
  })
})

test("One Piece packs keep near-identical art ambiguous and keep distinct variants selectable", async () => {
  const products = [
    {
      productId: 541606,
      name: "The Billion-fold World Trichiliocosm",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 541731,
      name: "The Billion-fold World Trichiliocosm",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 587228,
      name: "The Billion-fold World Trichiliocosm (Premium Card Collection -Best Selection Vol. 2-)",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 593491,
      name: "The Billion-fold World Trichiliocosm (Jolly Roger Foil)",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 593898,
      name: "The Billion-fold World Trichiliocosm (Textured Foil)",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 656650,
      name: "The Billion-fold World Trichiliocosm (Zoro Deck)",
      extendedData: [{ name: "Number", value: "OP06-038" }],
    },
    {
      productId: 544538,
      name: "Cavendish",
      extendedData: [{ name: "Number", value: "EB01-012" }],
    },
    {
      productId: 544539,
      name: "Cavendish (Alternate Art)",
      extendedData: [{ name: "Number", value: "EB01-012" }],
    },
    {
      productId: 655981,
      name: "Cavendish - EB01-012 (Reprint)",
      extendedData: [{ name: "Number", value: "EB01-012" }],
    },
    {
      productId: 656644,
      name: "Cavendish (Zoro Deck)",
      extendedData: [{ name: "Number", value: "EB01-012" }],
    },
    {
      productId: 617066,
      name: "Smoker (030)",
      extendedData: [{ name: "Number", value: "OP10-030" }],
    },
    {
      productId: 617067,
      name: "Smoker (030) (Parallel)",
      extendedData: [{ name: "Number", value: "OP10-030" }],
    },
    {
      productId: 656645,
      name: "Smoker (Zoro Deck)",
      extendedData: [{ name: "Number", value: "OP10-030" }],
    },
    {
      productId: 657449,
      name: "Smoker - OP10-030 (SP)",
      extendedData: [{ name: "Number", value: "OP10-030" }],
    },
    {
      productId: 656643,
      name: "Roronoa Zoro - OP12-036 (Zoro Deck)",
      extendedData: [{ name: "Number", value: "OP12-036" }],
    },
  ].map((product) => ({
    ...product,
    imageUrl: `https://tcgplayer-cdn.tcgplayer.com/product/${product.productId}_200w.jpg`,
  }))
  const foilProducts = new Set([
    587228, 593491, 593898, 544538, 544539, 655981, 617066, 617067, 657449,
  ])
  const fetcher = jest.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith("/68/groups")) {
      return jsonResponse({
        results: [{ groupId: 24306, name: "LT01: Learn Together Deck Set", abbreviation: "LT01" }],
      })
    }
    if (url.endsWith("/68/24306/products")) return jsonResponse({ results: products })
    if (url.endsWith("/68/24306/prices")) {
      return jsonResponse({
        results: products.map((product) => ({
          productId: product.productId,
          subTypeName: foilProducts.has(product.productId) ? "Foil" : "Normal",
          marketPrice: 1,
        })),
      })
    }
    return new Response("Not found", { status: 404 })
  }) as unknown as typeof fetch

  const hashes: Record<number, string> = {
    541606: "5e7a3c3b5379ec30",
    541731: "5e7a3c3b5379ec70",
    587228: "c52a9298d230988c",
    593491: "5e7a3c3b5378ec30",
    593898: "5c7a3c3b5379ec71",
    656650: "5e7a3c3b5379ec30",
    544538: "61e1f262e0b1da73",
    544539: "3179596c695d2d25",
    655981: "61e1f262e0b1da73",
    656644: "e1e1f362e2b0d27a",
    617066: "daa69098b0969236",
    617067: "b4955551c9e3c369",
    657449: "e8d0c2cdc6a2626a",
  }
  const readArtHash = jest.fn(async (url: string) => {
    const productId = Number(/(\d+)_200w/.exec(url)?.[1])
    return hashes[productId]
  })
  const { printingsPack } = await buildOnePiecePrintingsAndPrices(fetcher, undefined, readArtHash)
  const decoded = decodeMtgPrintingsPack(printingsPack)
  const byId = new Map(decoded.printings.map((printing) => [printing.printingId, printing]))

  expect(byId.get("tcg:656643")?.name).toBe("Roronoa Zoro")
  expect(byId.get("tcg:656643")?.variant).toBe("Zoro Deck")
  expect(byId.get("tcg:657449")?.name).toBe("Smoker")
  expect(byId.get("tcg:657449")?.variant).toBe("SP")

  const eventPrinting = decoded.printings.filter((p) => p.collectorNumber === "OP06-038")
  expect(new Set(eventPrinting.map((p) => p.artHash))).toEqual(
    new Set(["5e7a3c3b5379ec70", "c52a9298d230988c"]),
  )
  expect(pickClosestArtHash(eventPrinting, "5e7a3c3b5379ec30")).toBeUndefined()
  expect(pickClosestArtHash(eventPrinting, "5e7a3c3b5378ec33")).toBeUndefined()
  expect(pickClosestArtHash(eventPrinting, hashes[593491])).toBeUndefined()
  expect(pickClosestArtHash(eventPrinting, hashes[593898])).toBeUndefined()
  expect(pickClosestArtHash(eventPrinting, "c52a9298d230988c")?.printingId).toBe("tcg:587228")

  const cavendish = decoded.printings.filter((p) => p.collectorNumber === "EB01-012")
  expect(artHashDistance(hashes[544538], hashes[656644])).toBeGreaterThan(
    ART_HASH_AMBIGUITY_DISTANCE,
  )
  expect(byId.get("tcg:656644")?.artHash).toBe(hashes[656644])
  expect(pickClosestArtHash(cavendish, hashes[656644])?.printingId).toBe("tcg:656644")
  expect(pickClosestArtHash(cavendish, hashes[544539])?.printingId).toBe("tcg:544539")
  expect(pickClosestArtHash(cavendish, hashes[544538])).toBeUndefined()

  const smoker = decoded.printings.filter((p) => p.collectorNumber === "OP10-030")
  expect(smoker.every((p) => p.artHash === undefined)).toBe(true)
  expect(byId.get("tcg:656645")?.imageUrl).toBe(
    "https://tcgplayer-cdn.tcgplayer.com/product/656645_200w.jpg",
  )
  expect(byId.get("tcg:656645")?.finishes).toEqual(["nonfoil"])
  expect(readArtHash).toHaveBeenCalledWith(
    "https://tcgplayer-cdn.tcgplayer.com/product/656645_200w.jpg",
  )
})

test("art hashes at the ambiguity distance share a fingerprint and those beyond stay distinct", () => {
  expect(ART_HASH_AMBIGUITY_DISTANCE).toBe(6)
  const base = "0000000000000000"
  const six = "000000000000003f"
  const seven = "000000000000007f"
  expect(canonicalArtHashes([base, six])).toEqual([base, base])
  expect(canonicalArtHashes([base, seven])).toEqual([base, seven])
  const chained = canonicalArtHashes([base, six, seven])
  expect(chained).toEqual([six, six, six])
  const printings = chained.map((artHash, index) => ({ artHash, index }))
  expect(pickClosestArtHash(printings, base)).toBeUndefined()
  expect(pickClosestArtHash(printings, seven)).toBeUndefined()
})

test("same-code printings get no art hash when any reference image is unavailable", async () => {
  const fetcher = jest.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith("/68/groups")) {
      return jsonResponse({
        results: [{ groupId: 3188, name: "OP01: Romance Dawn", abbreviation: "OP01" }],
      })
    }
    if (url.endsWith("/68/3188/products")) {
      return jsonResponse({
        results: [
          {
            productId: 453505,
            name: "Trafalgar Law (002)",
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/453505_200w.jpg",
            extendedData: [{ name: "Number", value: "OP01-002" }],
          },
          {
            productId: 453598,
            name: "Trafalgar Law (002) (Parallel)",
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/453598_200w.jpg",
            extendedData: [{ name: "Number", value: "OP01-002" }],
          },
        ],
      })
    }
    if (url.endsWith("/68/3188/prices")) {
      return jsonResponse({
        results: [{ productId: 453505, subTypeName: "Normal", marketPrice: 1.25 }],
      })
    }
    return new Response("Not found", { status: 404 })
  }) as unknown as typeof fetch

  const readArtHash = jest.fn(async (url: string) =>
    url.endsWith("/453505_200w.jpg") ? "0c0c88b024267650" : undefined,
  )
  const { printingsPack } = await buildOnePiecePrintingsAndPrices(fetcher, undefined, readArtHash)
  const decoded = decodeMtgPrintingsPack(printingsPack)
  expect(decoded.printings.filter((printing) => printing.artHash)).toHaveLength(0)
  expect(readArtHash).toHaveBeenCalledTimes(2)
})
