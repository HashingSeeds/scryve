import { buildOnePiecePrintingsAndPrices } from "./onePiecePrintingsAndPrices"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  priceCentsForFinish,
} from "../../../convex/lib/cardPricing"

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
