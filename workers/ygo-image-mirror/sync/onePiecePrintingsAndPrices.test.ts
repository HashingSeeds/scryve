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
          results: [{ groupId: 3188, name: "OP01: Romance Dawn", abbreviation: "OP01" }],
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

    const { printingsPack, pricesPack } = await buildOnePiecePrintingsAndPrices(fetcher)
    const decoded = decodeMtgPrintingsPack(printingsPack)
    expect(decoded.printings.map((printing) => printing.name).sort()).toEqual([
      "Monkey.D.Luffy",
      "Trafalgar Law",
    ])
    const law = decoded.printings.find((printing) => printing.printingId === "tcg:453505")
    expect(law).toMatchObject({
      setCode: "op01",
      collectorNumber: "OP01-002",
      setName: "OP01: Romance Dawn",
    })
    const luffy = decoded.printings.find((printing) => printing.printingId === "tcg:453599")
    expect(luffy?.variant).toBe("Parallel")
    expect(luffy?.collectorNumber).toBe("OP01-024")
    const prices = decodeMtgPricesPack(pricesPack)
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
