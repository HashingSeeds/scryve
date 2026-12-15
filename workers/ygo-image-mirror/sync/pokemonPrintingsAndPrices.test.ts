import { gunzipSync } from "node:zlib"

import {
  buildPokemonPrintingsAndPrices,
  parseSupplementalPokemonProduct,
  syncPokemonPrintingsAndPrices,
} from "./pokemonPrintingsAndPrices"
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

describe("pokemonPrintingsAndPrices", () => {
  const routes: Record<string, unknown> = {
    "https://api.tcgdex.net/v2/en/sets": [
      { id: "sv03", name: "Obsidian Flames", cardCount: { official: 197, total: 230 } },
      { id: "A1", name: "Genetic Apex (TCG Pocket)", cardCount: { official: 226, total: 286 } },
    ],
    "https://api.tcgdex.net/v2/en/sets/sv03": {
      id: "sv03",
      name: "Obsidian Flames",
      abbreviation: { official: "OBF" },
      cardCount: { official: 197, total: 230 },
      cards: [
        {
          id: "sv03-125",
          localId: "125",
          name: "Charizard ex",
          image: "https://assets.tcgdex.net/en/sv/sv03/125",
        },
        {
          id: "sv03-157",
          localId: "157",
          name: "Dratini",
          image: "https://assets.tcgdex.net/en/sv/sv03/157",
        },
      ],
    },
    "https://tcgcsv.com/tcgplayer/3/groups": {
      results: [{ groupId: 23228, name: "SV03: Obsidian Flames", abbreviation: "OBF" }],
    },
    "https://tcgcsv.com/tcgplayer/3/23228/products": {
      results: [
        {
          productId: 509879,
          name: "Charizard ex - 125/197",
          cleanName: "Charizard ex",
          groupId: 23228,
          extendedData: [
            { name: "Number", value: "125/197" },
            { name: "Rarity", value: "Double Rare" },
          ],
        },
        {
          productId: 509636,
          name: "Dratini",
          cleanName: "Dratini",
          groupId: 23228,
          extendedData: [
            { name: "Number", value: "157/197" },
            { name: "Rarity", value: "Common" },
          ],
        },
      ],
    },
    "https://tcgcsv.com/tcgplayer/3/23228/prices": {
      results: [
        { productId: 509879, subTypeName: "Holofoil", marketPrice: 4.52 },
        { productId: 509636, subTypeName: "Normal", marketPrice: 0.08 },
        { productId: 509636, subTypeName: "Reverse Holofoil", marketPrice: 0.25 },
      ],
    },
  }

  it("joins TCGdex sets with TCGCSV products and prices while skipping TCG Pocket", async () => {
    const fetcher = mockFetcher(routes)
    const { printingsPack, pricesPack } = await buildPokemonPrintingsAndPrices(fetcher)

    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    expect(decodedPrintings.printings).toHaveLength(2)
    expect(decodedPrintings.printings[0]).toMatchObject({
      printingId: "sv03-125",
      cardId: "sv03-125",
      name: "Charizard ex",
      setCode: "obf",
      setName: "Obsidian Flames",
      collectorNumber: "125/197",
      rarity: "Double Rare",
      finishes: ["foil"],
      tcgplayerId: 509879,
      imageUrl: "https://assets.tcgdex.net/en/sv/sv03/125/high.webp",
      smallImageUrl: "https://assets.tcgdex.net/en/sv/sv03/125/low.webp",
    })
    expect(decodedPrintings.printings[1]).toMatchObject({
      printingId: "sv03-157",
      finishes: ["nonfoil", "reverse_holo"],
      tcgplayerId: 509636,
    })

    const decodedPrices = decodeMtgPricesPack(pricesPack)
    const charizard = decodedPrices.prices.find((entry) => entry.printingId === "sv03-125")
    const dratini = decodedPrices.prices.find((entry) => entry.printingId === "sv03-157")
    expect(priceCentsForFinish(charizard, "foil")).toBe(452)
    expect(priceCentsForFinish(dratini, "nonfoil")).toBe(8)
    expect(priceCentsForFinish(dratini, "reverse_holo")).toBe(25)
  })

  it("uploads gzipped Pokémon printings and prices packs to R2", async () => {
    const uploaded = new Map<string, unknown>()
    const fetcher = mockFetcher(routes, (url, body) => {
      uploaded.set(url, JSON.parse(gunzipSync(body).toString("utf8")))
    })

    const result = await syncPokemonPrintingsAndPrices({
      mirrorBaseUrl: "https://ygo-images.scryve.sow.care",
      mirrorToken: "secret",
      minPrintings: 2,
      minPrices: 2,
      fetch: fetcher,
      report: () => {},
    })

    expect(result.printings).toBe(2)
    expect(result.prices).toBe(2)
    expect([...uploaded.keys()]).toEqual([
      "https://ygo-images.scryve.sow.care/datasets/pokemon/printings.json",
      "https://ygo-images.scryve.sow.care/datasets/pokemon/prices.json",
    ])
  })

  it("parses supplemental Pokémon variant titles into clean base names and variant labels", () => {
    expect(parseSupplementalPokemonProduct("Gengar - 050/088 (Cosmos Holo)", {})).toEqual({
      baseName: "Gengar",
      variant: "Cosmos Holo",
    })
    expect(
      parseSupplementalPokemonProduct("Gengar (Cosmos Holo) (Gamestop Exclusive)", {}),
    ).toEqual({
      baseName: "Gengar",
      variant: "Cosmos Holo · Gamestop Exclusive",
    })
    expect(
      parseSupplementalPokemonProduct("Hisuian Decidueye VSTAR - 2022 (Ondrej Skubal)", {
        defaultVariant: "World Championship",
      }),
    ).toEqual({
      baseName: "Hisuian Decidueye VSTAR",
      variant: "2022 · Ondrej Skubal",
    })
    expect(
      parseSupplementalPokemonProduct("Zeraora - 078/182 (Cosmos Holo)", {
        defaultVariant: "Prize Pack",
        prefixVariant: "Prize Pack",
      }),
    ).toEqual({
      baseName: "Zeraora",
      variant: "Prize Pack · Cosmos Holo",
    })
    expect(
      parseSupplementalPokemonProduct("Gengar - 050/088", {
        defaultVariant: "Prize Pack",
        prefixVariant: "Prize Pack",
      }),
    ).toEqual({
      baseName: "Gengar",
      variant: "Prize Pack",
    })
    expect(
      parseSupplementalPokemonProduct(
        "Quick Ball - 237/264 (North America Championships) [Staff]",
        { defaultVariant: "League Promo" },
      ),
    ).toEqual({
      baseName: "Quick Ball",
      variant: "North America Championships · Staff",
    })
  })
})
