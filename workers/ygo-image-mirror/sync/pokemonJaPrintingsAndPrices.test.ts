import {
  buildPokemonJaPrintingsAndPrices,
  runPokemonJaPrintingsAndPricesSync,
  TCGCSV_POKEMON_JA_CATEGORY_ID,
  TCGDEX_JA_BASE_URL,
} from "./pokemonJaPrintingsAndPrices"
import { TCGCSV_BASE_URL } from "./tcgcsv"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("pokemonJaPrintingsAndPrices", () => {
  const mockFetcher: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (url === `${TCGDEX_JA_BASE_URL}/sets`) {
      return jsonResponse([
        { id: "SV2a", name: "ポケモンカード151", cardCount: { total: 210, official: 165 } },
        { id: "A1", name: "最強の遺伝子", cardCount: { total: 286, official: 226 } },
      ])
    }
    if (url === `${TCGDEX_JA_BASE_URL}/sets/SV2a`) {
      return jsonResponse({
        id: "SV2a",
        name: "ポケモンカード151",
        releaseDate: "2023-06-16",
        cardCount: { official: 165, total: 210 },
        cards: [
          {
            id: "SV2a-001",
            localId: "001",
            name: "フシギダネ",
            image: "https://assets.tcgdex.net/ja/SV/SV2a/001",
          },
          {
            id: "SV2a-003",
            localId: "003",
            name: "フシギバナex",
            image: "https://assets.tcgdex.net/ja/SV/SV2a/003",
          },
        ],
      })
    }
    if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/groups`) {
      return jsonResponse({
        results: [{ groupId: 23599, name: "SV2a: Pokemon Card 151", abbreviation: "SV2a" }],
      })
    }
    if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/products`) {
      return jsonResponse({
        results: [
          {
            productId: 566346,
            name: "Bulbasaur - 001/165",
            cleanName: "Bulbasaur 001 165",
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/566346_200w.jpg",
            groupId: 23599,
            extendedData: [
              { name: "Number", value: "001/165" },
              { name: "Rarity", value: "Common" },
            ],
          },
          {
            productId: 566347,
            name: "Bulbasaur - 001/165 (Master Ball Pattern)",
            cleanName: "Bulbasaur 001 165 Master Ball Pattern",
            imageUrl: "https://tcgplayer-cdn.tcgplayer.com/product/566347_200w.jpg",
            groupId: 23599,
            extendedData: [
              { name: "Number", value: "001/165" },
              { name: "Rarity", value: "Common" },
            ],
          },
        ],
      })
    }
    if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/prices`) {
      return jsonResponse({
        results: [
          { productId: 566346, subTypeName: "Normal", marketPrice: 0.2 },
          { productId: 566347, subTypeName: "Reverse Holofoil", marketPrice: 18.5 },
        ],
      })
    }
    return new Response("Not Found", { status: 404 })
  }

  it("builds Japanese printings with stable identity separate from exact printing and price", async () => {
    const { printingsPack, pricesPack } = await buildPokemonJaPrintingsAndPrices(mockFetcher)

    expect(printingsPack.sets).toEqual({ sv2a: "ポケモンカード151" })
    expect(printingsPack.setYears).toEqual({ sv2a: 2023 })
    expect(printingsPack.rows).toHaveLength(3)

    const baseBulbasaur = printingsPack.rows.find((row) => row[0] === "ja:SV2a-001")
    const masterBallBulbasaur = printingsPack.rows.find((row) => row[0] === "ja:tcg:566347")
    const venusaur = printingsPack.rows.find((row) => row[0] === "ja:SV2a-003")

    expect(baseBulbasaur).toBeDefined()
    expect(baseBulbasaur?.[1]).toBe("ja:SV2a-001")
    expect(baseBulbasaur?.[2]).toBe("フシギダネ")
    expect(baseBulbasaur?.[3]).toBe("sv2a")
    expect(baseBulbasaur?.[4]).toBe("001/165")
    expect(baseBulbasaur?.[7]).toBe(566346)

    expect(masterBallBulbasaur).toBeDefined()
    expect(masterBallBulbasaur?.[1]).toBe("ja:SV2a-001")
    expect(masterBallBulbasaur?.[2]).toBe("フシギダネ")
    expect(masterBallBulbasaur?.[10]).toBe("Master Ball Pattern")

    expect(venusaur?.[2]).toBe("フシギバナex")
    expect(pricesPack.prices["ja:SV2a-001"]?.[0]).toBe(20)
    expect(pricesPack.prices["ja:tcg:566347"]?.[24]).toBe(1850)
    expect(pricesPack.prices["ja:SV2a-003"]).toBeUndefined()
  })

  it("publishes to pokemon-ja dataset paths without touching English pokemon", async () => {
    const uploadedPaths: string[] = []
    const syncFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith("https://mirror.example.com/")) {
        const method = init?.method ?? "GET"
        uploadedPaths.push(`${method} ${new URL(url).pathname}`)
        return new Response(method === "HEAD" ? null : "ok", {
          status: method === "HEAD" ? 404 : 200,
        })
      }
      return mockFetcher(input, init)
    }

    await runPokemonJaPrintingsAndPricesSync({
      mirrorBaseUrl: "https://mirror.example.com",
      mirrorToken: "secret",
      minPrintings: 1,
      minPrices: 1,
      fetch: syncFetcher,
      report: () => {},
    })

    expect(uploadedPaths.every((entry) => entry.includes("/datasets/pokemon-ja/"))).toBe(true)
    expect(
      uploadedPaths.some((entry) => entry.includes("/datasets/pokemon-ja/manifest.json")),
    ).toBe(true)
  })

  it("refuses to report published when the mirror does not support manifest packs", async () => {
    const events: string[] = []
    const unsupportedFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith("https://mirror.example.com/")) {
        const pathname = new URL(url).pathname
        if (pathname.includes("/packs/")) return new Response("Not Found", { status: 404 })
        return new Response("ok", { status: 200 })
      }
      return mockFetcher(input, init)
    }

    await expect(
      runPokemonJaPrintingsAndPricesSync({
        mirrorBaseUrl: "https://mirror.example.com",
        mirrorToken: "secret",
        minPrintings: 1,
        minPrices: 1,
        fetch: unsupportedFetcher,
        report: (entry) => events.push(String(entry.event ?? "")),
      }),
    ).rejects.toThrow("Mirror does not support pokemon-ja catalog manifest packs")

    expect(events).toContain("pokemon_ja_catalog_publish_unsupported")
    expect(events).not.toContain("pokemon_ja_catalog_published")
  })

  it("does not attach an arbitrary price when multiple base products share the same collector number", async () => {
    const ambiguousFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/products`) {
        return jsonResponse({
          results: [
            {
              productId: 566346,
              name: "Bulbasaur - 001/165",
              groupId: 23599,
              extendedData: [{ name: "Number", value: "001/165" }],
            },
            {
              productId: 566999,
              name: "Bulbasaur Promo - 001/165",
              groupId: 23599,
              extendedData: [{ name: "Number", value: "001/165" }],
            },
          ],
        })
      }
      if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/prices`) {
        return jsonResponse({
          results: [
            { productId: 566346, subTypeName: "Normal", marketPrice: 0.2 },
            { productId: 566999, subTypeName: "Normal", marketPrice: 5.0 },
          ],
        })
      }
      return mockFetcher(input, init)
    }

    const { pricesPack } = await buildPokemonJaPrintingsAndPrices(ambiguousFetcher)
    expect(pricesPack.prices["ja:SV2a-001"]).toBeUndefined()
  })

  it("rejects mismatched base and pattern products when explicit denominators disagree, while allowing missing denominators", async () => {
    const mismatchedFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/products`) {
        return jsonResponse({
          results: [
            {
              productId: 566346,
              name: "Bulbasaur - 001/190",
              groupId: 23599,
              extendedData: [{ name: "Number", value: "001/190" }],
            },
            {
              productId: 566347,
              name: "Bulbasaur - 001/190 (Master Ball Pattern)",
              groupId: 23599,
              extendedData: [{ name: "Number", value: "001/190" }],
            },
            {
              productId: 566348,
              name: "Venusaur ex - 003",
              groupId: 23599,
              extendedData: [{ name: "Number", value: "003" }],
            },
          ],
        })
      }
      if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/prices`) {
        return jsonResponse({
          results: [
            { productId: 566346, subTypeName: "Normal", marketPrice: 0.2 },
            { productId: 566347, subTypeName: "Reverse Holofoil", marketPrice: 18.5 },
            { productId: 566348, subTypeName: "Holofoil", marketPrice: 4.5 },
          ],
        })
      }
      return mockFetcher(input, init)
    }

    const { printingsPack, pricesPack } = await buildPokemonJaPrintingsAndPrices(mismatchedFetcher)
    expect(pricesPack.prices["ja:SV2a-001"]).toBeUndefined()
    expect(printingsPack.rows.find((row) => row[0] === "ja:tcg:566347")).toBeUndefined()
    expect(pricesPack.prices["ja:SV2a-003"]?.[1]).toBe(450)
  })

  it("fails closed when a listed set detail is unavailable, and falls back from zero marketPrice to positive midPrice", async () => {
    const missingSetFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === `${TCGDEX_JA_BASE_URL}/sets/SV2a`) {
        return new Response("Not Found", { status: 404 })
      }
      return mockFetcher(input, init)
    }
    await expect(buildPokemonJaPrintingsAndPrices(missingSetFetcher)).rejects.toThrow(
      "TCGdex Japanese set detail missing for SV2a",
    )

    const zeroPriceFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url === `${TCGCSV_BASE_URL}/${TCGCSV_POKEMON_JA_CATEGORY_ID}/23599/prices`) {
        return jsonResponse({
          results: [{ productId: 566346, subTypeName: "Normal", marketPrice: 0, midPrice: 1.25 }],
        })
      }
      return mockFetcher(input, init)
    }
    const { pricesPack } = await buildPokemonJaPrintingsAndPrices(zeroPriceFetcher)
    expect(pricesPack.prices["ja:SV2a-001"]?.[0]).toBe(125)
  })

  it("publishes only immutable packs and manifest for pokemon-ja without legacy paths", async () => {
    const mirrorRequests: { method: string; path: string }[] = []
    const stored = new Set<string>()
    const publishFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith("https://mirror.example/")) {
        const pathname = new URL(url).pathname
        const method = init?.method ?? "GET"
        mirrorRequests.push({ method, path: pathname })
        if (method === "HEAD") {
          return new Response(null, { status: stored.has(pathname) ? 200 : 404 })
        }
        if (method === "PUT") {
          stored.add(pathname)
          return jsonResponse({ key: pathname.slice(1) })
        }
      }
      return mockFetcher(input, init)
    }

    const result = await runPokemonJaPrintingsAndPricesSync({
      mirrorBaseUrl: "https://mirror.example",
      mirrorToken: "test-token",
      minPrintings: 1,
      minPrices: 1,
      fetch: publishFetcher,
      report: () => {},
    })

    expect(result.printings).toBe(3)
    expect(result.prices).toBe(2)
    expect(mirrorRequests.some((req) => req.path === "/datasets/pokemon-ja/printings.json")).toBe(
      false,
    )
    expect(mirrorRequests.some((req) => req.path === "/datasets/pokemon-ja/prices.json")).toBe(
      false,
    )
    expect(
      mirrorRequests.some(
        (req) =>
          req.method === "PUT" &&
          /^\/datasets\/pokemon-ja\/packs\/printings-[0-9a-f]{32}\.json$/.test(req.path),
      ),
    ).toBe(true)
    expect(
      mirrorRequests.some(
        (req) =>
          req.method === "PUT" &&
          /^\/datasets\/pokemon-ja\/packs\/prices-[0-9a-f]{32}\.json$/.test(req.path),
      ),
    ).toBe(true)
    expect(
      mirrorRequests.some(
        (req) => req.method === "PUT" && req.path === "/datasets/pokemon-ja/manifest.json",
      ),
    ).toBe(true)
  })
})
