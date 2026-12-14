import { gunzipSync } from "node:zlib"

import { buildYgoPrintingsAndPrices, syncYgoPrintingsAndPrices } from "./ygoPrintingsAndPrices"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  priceCentsForFinish,
} from "../../../convex/lib/cardPricing"

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function mockFetcher(
  routes: Record<string, unknown>,
  onPut?: (url: string, body: Uint8Array) => void,
) {
  return jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (init?.method === "PUT") {
      onPut?.(url, init.body as Uint8Array)
      return jsonResponse({ ok: true })
    }
    if (url in routes) return jsonResponse(routes[url])
    return new Response("Not found", { status: 404 })
  }) as unknown as typeof fetch
}

describe("ygoPrintingsAndPrices", () => {
  const routes: Record<string, unknown> = {
    "https://db.ygoprodeck.com/api/v7/cardinfo.php": {
      data: [
        {
          id: 14558127,
          name: "Ash Blossom & Joyous Spring",
          card_images: [{ id: 14558127 }],
          card_sets: [
            {
              set_name: "25th Anniversary Rarity Collection",
              set_code: "RA01-EN008",
              set_rarity: "Super Rare",
              set_rarity_code: "(SR)",
            },
            {
              set_name: "25th Anniversary Rarity Collection",
              set_code: "RA01-EN008",
              set_rarity: "Quarter Century Secret Rare",
              set_rarity_code: "(QCR)",
            },
          ],
          card_prices: [{ cardmarket_price: "3.10", tcgplayer_price: "4.00" }],
        },
        {
          id: 89631139,
          name: "Blue-Eyes White Dragon",
          card_images: [{ id: 89631139 }],
          card_sets: [
            {
              set_name: "Legend of Blue Eyes White Dragon",
              set_code: "LOB-EN001",
              set_rarity: "Ultra Rare",
              set_rarity_code: "(UR)",
            },
          ],
          card_prices: [{ cardmarket_price: "12.50", tcgplayer_price: "15.00" }],
        },
      ],
    },
    "https://tcgcsv.com/tcgplayer/2/groups": {
      results: [
        { groupId: 23275, name: "25th Anniversary Rarity Collection", abbreviation: "RA01" },
        { groupId: 1001, name: "Legend of Blue Eyes White Dragon", abbreviation: "LOB" },
      ],
    },
    "https://tcgcsv.com/tcgplayer/2/23275/products": {
      results: [
        {
          productId: 522101,
          name: "Ash Blossom & Joyous Spring (Super Rare)",
          cleanName: "Ash Blossom Joyous Spring Super Rare",
          groupId: 23275,
          extendedData: [
            { name: "Number", value: "RA01-EN008" },
            { name: "Rarity", value: "Super Rare" },
          ],
        },
        {
          productId: 522102,
          name: "Ash Blossom & Joyous Spring (Quarter Century Secret Rare)",
          cleanName: "Ash Blossom Joyous Spring Quarter Century Secret Rare",
          groupId: 23275,
          extendedData: [
            { name: "Number", value: "RA01-EN008" },
            { name: "Rarity", value: "Quarter Century Secret Rare" },
          ],
        },
      ],
    },
    "https://tcgcsv.com/tcgplayer/2/23275/prices": {
      results: [
        { productId: 522101, subTypeName: "1st Edition", marketPrice: 3.45 },
        { productId: 522101, subTypeName: "Unlimited", marketPrice: 2.95 },
        { productId: 522102, subTypeName: "1st Edition", marketPrice: 48.0 },
      ],
    },
    "https://tcgcsv.com/tcgplayer/2/1001/products": {
      results: [
        {
          productId: 21790,
          name: "Blue-Eyes White Dragon",
          cleanName: "Blue Eyes White Dragon",
          groupId: 1001,
          extendedData: [
            { name: "Number", value: "LOB-001" },
            { name: "Rarity", value: "Ultra Rare" },
          ],
        },
      ],
    },
    "https://tcgcsv.com/tcgplayer/2/1001/prices": {
      results: [
        { productId: 21790, subTypeName: "Unlimited", marketPrice: 18.5 },
        { productId: 21790, subTypeName: "1st Edition", marketPrice: 520.0 },
      ],
    },
  }

  it("joins YGOPRODeck sets with TCGCSV products by set code and rarity, including legacy -EN fallback", async () => {
    const fetcher = mockFetcher(routes)
    const { printingsPack, pricesPack } = await buildYgoPrintingsAndPrices(fetcher)

    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    expect(decodedPrintings.printings).toHaveLength(3)
    expect(decodedPrintings.printings[0]).toMatchObject({
      printingId: "tcg:522101",
      cardId: "14558127",
      name: "Ash Blossom & Joyous Spring",
      setCode: "ra01",
      setName: "25th Anniversary Rarity Collection",
      collectorNumber: "RA01-EN008",
      rarity: "Super Rare",
      finishes: ["nonfoil", "first_ed"],
      tcgplayerId: 522101,
      imageUrl: "https://ygo-images.scryve.sow.care/images/yugioh/cards/14558127.jpg",
    })
    expect(decodedPrintings.printings[1]).toMatchObject({
      printingId: "tcg:522102",
      rarity: "Quarter Century Secret Rare",
      finishes: ["first_ed"],
      tcgplayerId: 522102,
    })
    expect(decodedPrintings.printings[2]).toMatchObject({
      printingId: "tcg:21790",
      cardId: "89631139",
      setCode: "lob",
      collectorNumber: "LOB-EN001",
      rarity: "Ultra Rare",
      tcgplayerId: 21790,
    })

    const decodedPrices = decodeMtgPricesPack(pricesPack)
    const ashSr = decodedPrices.prices.find((entry) => entry.printingId === "tcg:522101")
    const ashQcr = decodedPrices.prices.find((entry) => entry.printingId === "tcg:522102")
    const bewd = decodedPrices.prices.find((entry) => entry.printingId === "tcg:21790")
    expect(priceCentsForFinish(ashSr, "nonfoil")).toBe(295)
    expect(priceCentsForFinish(ashSr, "first_ed")).toBe(345)
    expect(priceCentsForFinish(ashQcr, "first_ed")).toBe(4800)
    expect(priceCentsForFinish(bewd, "nonfoil")).toBe(1850)
    expect(priceCentsForFinish(bewd, "first_ed")).toBe(52000)
  })

  it("uploads gzipped Yu-Gi-Oh! printings and prices packs to R2", async () => {
    const uploaded = new Map<string, unknown>()
    const fetcher = mockFetcher(routes, (url, body) => {
      uploaded.set(url, JSON.parse(gunzipSync(body).toString("utf8")))
    })

    const result = await syncYgoPrintingsAndPrices({
      mirrorBaseUrl: "https://ygo-images.scryve.sow.care",
      mirrorToken: "secret",
      minPrintings: 3,
      minPrices: 3,
      fetch: fetcher,
      report: () => {},
    })

    expect(result.printings).toBe(3)
    expect(result.prices).toBe(3)
    expect([...uploaded.keys()]).toEqual([
      "https://ygo-images.scryve.sow.care/datasets/ygo/printings.json",
      "https://ygo-images.scryve.sow.care/datasets/ygo/prices.json",
    ])
  })
})
