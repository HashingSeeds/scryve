import { gunzipSync } from "node:zlib"

import {
  attachPokemonFaceSignatures,
  buildPokemonPrintingsAndPrices,
  parseSupplementalPokemonProduct,
  syncPokemonPrintingsAndPrices,
} from "./pokemonPrintingsAndPrices"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  priceCentsForFinish,
  type MtgPrintingTuple,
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

  it("emits main-set Poké Ball and Master Ball pattern products as variant rows", async () => {
    const patternRoutes: Record<string, unknown> = {
      "https://api.tcgdex.net/v2/en/sets": [
        { id: "sv08.5", name: "Prismatic Evolutions", cardCount: { official: 131, total: 180 } },
      ],
      "https://api.tcgdex.net/v2/en/sets/sv08.5": {
        id: "sv08.5",
        name: "Prismatic Evolutions",
        abbreviation: { official: "PRE" },
        cardCount: { official: 131, total: 180 },
        cards: [
          {
            id: "sv08.5-1",
            localId: "001",
            name: "Exeggcute",
            image: "https://assets.tcgdex.net/en/sv/sv08.5/1",
          },
          {
            id: "sv08.5-2",
            localId: "002",
            name: "Exeggutor",
            image: "https://assets.tcgdex.net/en/sv/sv08.5/2",
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/groups": {
        results: [{ groupId: 23821, name: "SV: Prismatic Evolutions", abbreviation: "PRE" }],
      },
      "https://tcgcsv.com/tcgplayer/3/23821/products": {
        results: [
          {
            productId: 610356,
            name: "Exeggcute",
            cleanName: "Exeggcute",
            groupId: 23821,
            extendedData: [
              { name: "Number", value: "001/131" },
              { name: "Rarity", value: "Common" },
            ],
          },
          {
            productId: 610536,
            name: "Exeggcute (Poke Ball Pattern)",
            cleanName: "Exeggcute Poke Ball Pattern",
            groupId: 23821,
            extendedData: [
              { name: "Number", value: "001/131" },
              { name: "Rarity", value: "Common" },
            ],
          },
          {
            productId: 610537,
            name: "Exeggcute (Master Ball Pattern)",
            cleanName: "Exeggcute Master Ball Pattern",
            groupId: 23821,
            extendedData: [
              { name: "Number", value: "001/131" },
              { name: "Rarity", value: "Common" },
            ],
          },
          {
            productId: 610538,
            name: "Exeggcute (Misprint)",
            cleanName: "Exeggcute Misprint",
            groupId: 23821,
            extendedData: [
              { name: "Number", value: "001/131" },
              { name: "Rarity", value: "Common" },
            ],
          },
          {
            productId: 610539,
            name: "Prismatic Evolutions Booster Pack",
            cleanName: "Prismatic Evolutions Booster Pack",
            groupId: 23821,
            extendedData: [],
          },
          {
            productId: 610540,
            name: "Exeggutor (Master Ball Pattern)",
            cleanName: "Exeggutor Master Ball Pattern",
            groupId: 23821,
            extendedData: [
              { name: "Number", value: "002/131" },
              { name: "Rarity", value: "Uncommon" },
            ],
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/23821/prices": {
        results: [
          { productId: 610356, subTypeName: "Normal", marketPrice: 0.08 },
          { productId: 610356, subTypeName: "Reverse Holofoil", marketPrice: 0.25 },
          { productId: 610536, subTypeName: "Holofoil", marketPrice: 1.4 },
          { productId: 610537, subTypeName: "Holofoil", marketPrice: 12.75 },
          { productId: 610540, subTypeName: "Holofoil", marketPrice: 9.2 },
        ],
      },
    }
    const entries: Record<string, unknown>[] = []
    const fetcher = mockFetcher(patternRoutes)
    const { printingsPack, pricesPack } = await buildPokemonPrintingsAndPrices(
      fetcher,
      (entry) => entries.push(entry),
      {
        readFaceGrid: async (url) => {
          const cells = Array.from(
            { length: 24 * 32 },
            (_, i) => 90 + (i % 24) * 4 + Math.floor(i / 24) * 2 + ((i * 7) % 13),
          )
          if (!url.includes("610356")) {
            for (let row = 12; row < 17; row += 1) {
              for (let col = 16; col < 21; col += 1) cells[row * 24 + col] -= 90
            }
          }
          return cells
        },
      },
    )

    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    const patternRows = decodedPrintings.printings.filter((printing) =>
      printing.printingId.startsWith("tcg:"),
    )
    expect(patternRows).toHaveLength(3)
    expect(patternRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          printingId: "tcg:610536",
          name: "Exeggcute",
          setCode: "pre",
          collectorNumber: "001/131",
          rarity: "common",
          finishes: ["foil"],
          variant: "Poké Ball Pattern",
        }),
        expect.objectContaining({
          printingId: "tcg:610537",
          variant: "Master Ball Pattern",
          finishes: ["foil"],
        }),
        expect.objectContaining({
          printingId: "tcg:610540",
          name: "Exeggutor",
          collectorNumber: "002/131",
          variant: "Master Ball Pattern",
          finishes: ["foil"],
        }),
      ]),
    )
    expect(
      decodedPrintings.printings.filter((printing) =>
        ["tcg:610538", "tcg:610539"].includes(printing.printingId),
      ),
    ).toHaveLength(0)
    const baseRow = decodedPrintings.printings.find(
      (printing) => printing.printingId === "sv08.5-1",
    )
    expect(baseRow).toMatchObject({ finishes: ["nonfoil", "reverse_holo"], tcgplayerId: 610356 })
    const unmatchedRow = decodedPrintings.printings.find(
      (printing) => printing.printingId === "sv08.5-2",
    )
    expect(unmatchedRow).toMatchObject({ name: "Exeggutor", finishes: ["nonfoil"] })

    const decodedPrices = decodeMtgPricesPack(pricesPack)
    expect(
      priceCentsForFinish(
        decodedPrices.prices.find((e) => e.printingId === "tcg:610537"),
        "foil",
      ),
    ).toBe(1275)
    expect(entries.find((e) => e.event === "pokemon_catalog_joined")).toMatchObject({
      mainSetVariants: 3,
      totalCards: 5,
    })
  })

  it("emits every unmatched TCGplayer product as a variant linked to its base set by name and number", async () => {
    const unmatchedRoutes: Record<string, unknown> = {
      "https://api.tcgdex.net/v2/en/sets": [
        { id: "sv06", name: "Twilight Masquerade", cardCount: { official: 167, total: 226 } },
      ],
      "https://api.tcgdex.net/v2/en/sets/sv06": {
        id: "sv06",
        name: "Twilight Masquerade",
        abbreviation: { official: "TWM" },
        cardCount: { official: 167, total: 226 },
        releaseDate: "2024-05-24",
        cards: [
          {
            id: "sv06-12",
            localId: "012",
            name: "Phantump",
            image: "https://assets.tcgdex.net/en/sv/sv06/12",
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/groups": {
        results: [
          { groupId: 23473, name: "SV06: Twilight Masquerade", abbreviation: "TWM" },
          {
            groupId: 23561,
            name: "Trick or Trade BOOster Bundle 2024",
            abbreviation: "TTBB24",
          },
          { groupId: 24163, name: "McDonald's Promos 2024", abbreviation: "M24" },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/23473/products": {
        results: [
          {
            productId: 550056,
            name: "Phantump",
            cleanName: "Phantump",
            groupId: 23473,
            extendedData: [
              { name: "Number", value: "012/167" },
              { name: "Rarity", value: "Common" },
            ],
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/23473/prices": {
        results: [{ productId: 550056, subTypeName: "Normal", marketPrice: 0.08 }],
      },
      "https://tcgcsv.com/tcgplayer/3/23561/products": {
        results: [
          {
            productId: 558713,
            name: "Trick or Trade BOOster Bundle 2024 (35 mini packs)",
            cleanName: "Trick or Trade BOOster Bundle 2024 35 mini packs",
            groupId: 23561,
            extendedData: [],
          },
          {
            productId: 570363,
            name: "Phantump",
            cleanName: "Phantump",
            groupId: 23561,
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/570363_200w.jpg",
            extendedData: [
              { name: "Number", value: "012/167" },
              { name: "Rarity", value: "Common" },
            ],
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/23561/prices": {
        results: [{ productId: 570363, subTypeName: "Normal", marketPrice: 0.19 }],
      },
      "https://tcgcsv.com/tcgplayer/3/24163/products": {
        results: [
          {
            productId: 700001,
            name: "Pikachu (Cosmos Holo)",
            cleanName: "Pikachu Cosmos Holo",
            groupId: 24163,
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/700001_200w.jpg",
            extendedData: [
              { name: "Number", value: "001/015" },
              { name: "Rarity", value: "Holo Rare" },
            ],
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/24163/prices": {
        results: [{ productId: 700001, subTypeName: "Holofoil", marketPrice: 0.5 }],
      },
    }
    const entries: Record<string, unknown>[] = []
    const fetcher = mockFetcher(unmatchedRoutes)
    const gridUrls: string[] = []
    const faceGrid = (url: string) => {
      gridUrls.push(url)
      const cells = Array.from(
        { length: 24 * 32 },
        (_, i) => 90 + (i % 24) * 4 + Math.floor(i / 24) * 2 + ((i * 7) % 13),
      )
      if (url.includes("570363")) {
        for (let row = 12; row < 17; row += 1) {
          for (let col = 16; col < 21; col += 1) cells[row * 24 + col] -= 90
        }
      }
      return cells
    }
    const { printingsPack, pricesPack } = await buildPokemonPrintingsAndPrices(
      fetcher,
      (entry) => entries.push(entry),
      { readFaceGrid: async (url) => faceGrid(url) },
    )

    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    expect(decodedPrintings.printings).toHaveLength(3)
    const basePhantump = decodedPrintings.printings.find((row) => row.printingId === "sv06-12")
    const stampedPhantump = decodedPrintings.printings.find(
      (row) => row.printingId === "tcg:570363",
    )
    expect(basePhantump?.faceSignature).toBeTruthy()
    expect(stampedPhantump?.faceSignature).toBeTruthy()
    expect(basePhantump?.faceSignature).not.toBe(stampedPhantump?.faceSignature)
    expect(gridUrls.sort()).toEqual([
      "https://tcgplayer-cdn.tcgplayer.com/product/550056_200w.jpg",
      "https://tcgplayer-cdn.tcgplayer.com/product/570363_200w.jpg",
    ])
    expect(decodedPrintings.printings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          printingId: "tcg:570363",
          name: "Phantump",
          setCode: "twm",
          collectorNumber: "012/167",
          rarity: "common",
          finishes: ["nonfoil"],
          tcgplayerId: 570363,
          variant: "Trick or Trade 2024",
        }),
        expect.objectContaining({
          printingId: "tcg:700001",
          name: "Pikachu",
          setCode: "m24",
          collectorNumber: "001/015",
          finishes: ["foil"],
          variant: "McDonald's Promos 2024 · Cosmos Holo",
        }),
      ]),
    )
    expect(decodedPrintings.printings.find((row) => row.printingId === "sv06-12")).toMatchObject({
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      tcgplayerId: 550056,
    })
    const decodedPrices = decodeMtgPricesPack(pricesPack)
    expect(
      priceCentsForFinish(
        decodedPrices.prices.find((e) => e.printingId === "tcg:570363"),
        "nonfoil",
      ),
    ).toBe(19)
    expect(
      priceCentsForFinish(
        decodedPrices.prices.find((e) => e.printingId === "tcg:700001"),
        "foil",
      ),
    ).toBe(50)
    expect(entries.find((e) => e.event === "pokemon_catalog_joined")).toMatchObject({
      supplementalGroups: 2,
      supplementalCards: 2,
      mainSetVariants: 0,
      totalCards: 3,
    })
    expect(entries.find((e) => e.event === "pokemon_face_signatures")).toMatchObject({
      groups: 1,
      images: 2,
      signatureRows: 2,
    })
  })

  it("fails loudly when no reference face grids can be built", async () => {
    const rows: MtgPrintingTuple[] = [
      [
        "sv06-12",
        "sv06-12",
        "Phantump",
        "twm",
        "012/167",
        "common",
        1,
        550056,
        "https://assets.tcgdex.net/en/sv/sv06/12/high.webp",
        "",
      ],
      [
        "tcg:570363",
        "tcg:570363",
        "Phantump",
        "twm",
        "012/167",
        "common",
        1,
        570363,
        "https://tcgplayer-cdn.tcgplayer.com/product/570363_200w.jpg",
        "",
        "Trick or Trade 2024",
      ],
    ]
    await expect(
      attachPokemonFaceSignatures(rows, mockFetcher({}), {
        readFaceGrid: async () => undefined,
      }),
    ).rejects.toThrow("No face grids")
  })

  describe("Pokemon face reference coverage", () => {
    const row = (
      printingId: string,
      name: string,
      tcgplayerId: number,
      imageUrl: string,
      variant?: string,
    ): MtgPrintingTuple => {
      const tuple: MtgPrintingTuple = [
        printingId,
        printingId,
        name,
        "twm",
        "012/167",
        "common",
        1,
        tcgplayerId,
        imageUrl,
        "",
      ]
      if (variant) tuple.push(variant)
      return tuple
    }
    const grid = (seed: number) => {
      const cells = Array.from(
        { length: 24 * 32 },
        (_, i) => 90 + (i % 24) * 4 + Math.floor(i / 24) * 2 + ((i * 7) % 13),
      )
      if (seed > 0) {
        for (let row = 4 + seed * 4; row < 9 + seed * 4; row += 1) {
          for (let col = 1; col < 8; col += 1) cells[row * 24 + col] -= 90
        }
      }
      return cells
    }
    const primaryUrl = (id: number) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`

    it("falls back to the row's own image when its primary fetch fails", async () => {
      const baseUrl = "https://assets.tcgdex.net/en/sv/sv06/12/high.webp"
      const rows = [
        row("sv06-12", "Phantump", 550056, baseUrl, "Stamp A"),
        row("tcg:570363", "Phantump", 570363, primaryUrl(570363)),
      ]
      const readFaceGrid = jest.fn(async (url: string) => {
        if (url === primaryUrl(550056)) return undefined
        if (url === baseUrl) return grid(1)
        if (url === primaryUrl(570363)) return grid(2)
        return undefined
      })
      const entries: Record<string, unknown>[] = []
      await attachPokemonFaceSignatures(rows, mockFetcher({}), {
        readFaceGrid,
        report: (entry) => entries.push(entry),
      })
      expect(rows.map((entry) => Boolean(entry[12]))).toEqual([true, true])
      expect(rows[0][12]).not.toBe(rows[1][12])
      expect(readFaceGrid.mock.calls.map(([url]) => url).sort()).toEqual(
        [primaryUrl(550056), baseUrl, primaryUrl(570363)].sort(),
      )
      expect(entries).toContainEqual(
        expect.objectContaining({ event: "pokemon_face_signatures", signatureRows: 2 }),
      )
    })

    it("uses a row's image when its tcgplayer ID is missing", async () => {
      const baseUrl = "https://assets.tcgdex.net/en/base/basep/8/high.webp"
      const rows = [
        row("basep-8", "Mew", 0, baseUrl),
        row("tcg:87394", "Mew", 87394, primaryUrl(87394), "WoTC Promo · 8"),
      ]
      const readFaceGrid = jest.fn(async (url: string) => {
        if (url === baseUrl) return grid(1)
        if (url === primaryUrl(87394)) return grid(2)
        return undefined
      })
      const entries: Record<string, unknown>[] = []
      await attachPokemonFaceSignatures(rows, mockFetcher({}), {
        readFaceGrid,
        report: (entry) => entries.push(entry),
      })
      expect(rows.map((entry) => Boolean(entry[12]))).toEqual([true, true])
      expect(readFaceGrid.mock.calls.map(([url]) => url)).not.toContain(primaryUrl(0))
      expect(entries).toContainEqual(
        expect.objectContaining({ event: "pokemon_face_signatures", groups: 1, images: 2 }),
      )
    })

    it("falls back when the primary image is blank", async () => {
      const baseUrl = "https://assets.tcgdex.net/en/sv/sv06/12/high.webp"
      const rows = [
        row("sv06-12", "Phantump", 550056, baseUrl, "Stamp A"),
        row("tcg:570363", "Phantump", 570363, primaryUrl(570363)),
      ]
      const readFaceGrid = jest.fn(async (url: string) => {
        if (url === primaryUrl(550056)) return new Array(24 * 32).fill(255)
        if (url === baseUrl) return grid(1)
        if (url === primaryUrl(570363)) return grid(2)
        return undefined
      })
      await attachPokemonFaceSignatures(rows, mockFetcher({}), { readFaceGrid })
      expect(rows.map((entry) => Boolean(entry[12]))).toEqual([true, true])
      expect(readFaceGrid.mock.calls.map(([url]) => url)).toContain(baseUrl)
    })

    it("skips groups whose rows only reference the same image", async () => {
      const sharedUrl = "https://assets.tcgdex.net/en/sv/sv06/12/high.webp"
      const rows = [
        row("sv06-12", "Phantump", 0, sharedUrl),
        row("tcg:570363", "Phantump", 0, sharedUrl, "Stamp"),
      ]
      const readFaceGrid = jest.fn(async () => grid(1))
      const entries: Record<string, unknown>[] = []
      const count = await attachPokemonFaceSignatures(rows, mockFetcher({}), {
        readFaceGrid,
        report: (entry) => entries.push(entry),
      })
      expect(count).toBe(0)
      expect(readFaceGrid).not.toHaveBeenCalled()
      expect(rows.every((entry) => entry[12] === undefined)).toBe(true)
      expect(entries).toContainEqual(
        expect.objectContaining({ event: "pokemon_face_signatures", groups: 0 }),
      )
    })

    it("does not write partial descriptors when a sibling image is missing", async () => {
      const baseUrl = "https://assets.tcgdex.net/en/sv/sv06/12/high.webp"
      const rows = [
        row("sv06-12", "Phantump", 550056, baseUrl, "Stamp A"),
        row("tcg:570363", "Phantump", 570363, primaryUrl(570363), "Stamp B"),
        row("tcg:570365", "Phantump", 570365, primaryUrl(570365), "Stamp C"),
        row("tk-1", "Pidgey", 0, "", "Stamp B"),
        row("tcg:570364", "Pidgey", 570364, primaryUrl(570364)),
      ]
      const readFaceGrid = jest.fn(async (url: string) => {
        if (url === primaryUrl(550056)) return grid(1)
        if (url === primaryUrl(570363)) return grid(2)
        return undefined
      })
      const entries: Record<string, unknown>[] = []
      const count = await attachPokemonFaceSignatures(rows, mockFetcher({}), {
        readFaceGrid,
        report: (entry) => entries.push(entry),
      })
      expect(count).toBe(0)
      expect(rows.every((entry) => entry[12] === undefined)).toBe(true)
      expect(readFaceGrid.mock.calls.map(([url]) => url)).not.toContain(primaryUrl(570364))
      expect(readFaceGrid.mock.calls.map(([url]) => url)).not.toContain(baseUrl)
      expect(entries).toContainEqual(
        expect.objectContaining({ event: "pokemon_face_signatures", signatureRows: 0 }),
      )
    })
  })

  it("fills an unpriced base row from an unmatched base-set group instead of duplicating it as a variant", async () => {
    const baseSetRoutes: Record<string, unknown> = {
      "https://api.tcgdex.net/v2/en/sets": [
        { id: "sm1", name: "Sun & Moon", cardCount: { official: 149, total: 163 } },
      ],
      "https://api.tcgdex.net/v2/en/sets/sm1": {
        id: "sm1",
        name: "Sun & Moon",
        abbreviation: { official: "SUM" },
        cardCount: { official: 149, total: 163 },
        releaseDate: "2017-02-03",
        cards: [
          {
            id: "sm1-1",
            localId: "1",
            name: "Caterpie",
            image: "https://assets.tcgdex.net/en/sm/sm1/1",
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/groups": {
        results: [{ groupId: 1863, name: "SM Base Set", abbreviation: "SM" }],
      },
      "https://tcgcsv.com/tcgplayer/3/1863/products": {
        results: [
          {
            productId: 126872,
            name: "Caterpie",
            cleanName: "Caterpie",
            groupId: 1863,
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/126872_200w.jpg",
            extendedData: [
              { name: "Number", value: "001/149" },
              { name: "Rarity", value: "Common" },
            ],
          },
        ],
      },
      "https://tcgcsv.com/tcgplayer/3/1863/prices": {
        results: [{ productId: 126872, subTypeName: "Normal", marketPrice: 0.05 }],
      },
    }
    const { printingsPack, pricesPack } = await buildPokemonPrintingsAndPrices(
      mockFetcher(baseSetRoutes),
    )
    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    expect(decodedPrintings.printings).toHaveLength(1)
    expect(decodedPrintings.printings[0]).toMatchObject({
      printingId: "sm1-1",
      setCode: "sum",
      collectorNumber: "1/149",
      rarity: "common",
      finishes: ["nonfoil"],
      tcgplayerId: 126872,
    })
    expect(decodedPrintings.printings[0]?.variant).toBeUndefined()
    const decodedPrices = decodeMtgPricesPack(pricesPack)
    expect(priceCentsForFinish(decodedPrices.prices[0], "nonfoil")).toBe(5)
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
    expect(parseSupplementalPokemonProduct("Eevee ex (Poke Ball Pattern)", {})).toEqual({
      baseName: "Eevee ex",
      variant: "Poké Ball Pattern",
    })
    expect(parseSupplementalPokemonProduct("Eevee ex (Master Ball Pattern)", {})).toEqual({
      baseName: "Eevee ex",
      variant: "Master Ball Pattern",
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
