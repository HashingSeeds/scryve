import { gunzipSync, gzipSync } from "node:zlib"

import {
  fetchCardKingdomPrices,
  fetchManaPoolPrices,
  syncMtgPrintingsAndPrices,
} from "./mtgPrintingsAndPrices"
import { decodeMtgPricesPack, decodeMtgPrintingsPack } from "../../../convex/lib/cardPricing"

describe("MTG printings and prices sync", () => {
  it("joins Scryfall default-cards, Card Kingdom and Mana Pool prices and uploads both packs", async () => {
    const bulkJsonl = [
      JSON.stringify({
        id: "scry-sol-1",
        oracle_id: "ora-sol",
        name: "Sol Ring",
        set: "cmm",
        set_name: "Commander Masters",
        released_at: "2023-08-04",
        border_color: "black",
        collector_number: "410",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
        tcgplayer_id: 504123,
        digital: false,
        layout: "normal",
        artist: "Mike Bierek",
        image_uris: { jpeg: "https://cards.scryfall.io/normal/front/1/2/scry-sol-1.jpg" },
        prices: { usd: "1.99", usd_foil: "4.50", eur: "1.25" },
      }),
      JSON.stringify({
        id: "scry-fire-ice",
        oracle_id: "ora-fire-ice",
        name: "Fire // Ice",
        set: "mh2",
        set_name: "Modern Horizons 2",
        collector_number: "290",
        rarity: "rare",
        finishes: ["nonfoil"],
        tcgplayer_id: 240138,
        digital: false,
        layout: "split",
        image_uris: { jpeg: "https://cards.scryfall.io/normal/front/0/e/scry-fire-ice.jpg" },
        prices: { usd: "0.50" },
      }),
      ...[
        ["scry-nazgul", "ora-nazgul", "Nazgûl"],
        ["scry-wgp", "ora-wgp", "With Great Power . . ."],
        ["scry-hide", "ora-hide", "Hide // Seek"],
      ].map(([id, oracleId, name]) =>
        JSON.stringify({
          id,
          oracle_id: oracleId,
          name,
          set: "spm",
          collector_number: "1",
          finishes: ["nonfoil"],
          layout: "normal",
          prices: {},
        }),
      ),
      ...[
        ["scry-treasure", "Treasure", "Token Artifact — Treasure"],
        ["scry-helper", "Day // Night", "Card // Card"],
      ].map(([id, name, typeLine]) =>
        JSON.stringify({
          id,
          oracle_id: `ora-${id}`,
          name,
          type_line: typeLine,
          set: "tsnc",
          collector_number: "13",
          finishes: ["nonfoil"],
          layout: "token",
          prices: { usd: "0.26" },
        }),
      ),
      JSON.stringify({
        id: "scry-digital",
        oracle_id: "ora-dig",
        name: "Alchemy Card",
        set: "yneo",
        set_name: "Alchemy",
        collector_number: "1",
        rarity: "rare",
        digital: true,
      }),
    ].join("\n")

    const uploads = new Map<string, Uint8Array>()
    const mockFetch: typeof fetch = jest.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.endsWith("/bulk-data/default-cards")) {
        return Response.json({
          updated_at: "2026-11-24T10:00:00Z",
          jsonl_download_uri: "https://data.scryfall.io/default-cards.jsonl.gz",
        })
      }
      if (url === "https://data.scryfall.io/default-cards.jsonl.gz") {
        return new Response(gzipSync(bulkJsonl))
      }
      if (url.includes("api.cardkingdom.com")) {
        return Response.json({
          data: [
            {
              scryfall_id: "scry-sol-1",
              name: "Sol Ring",
              is_foil: "false",
              price_retail: "2.49",
              price_buy: "1.10",
              qty_retail: 2,
              condition_values: {
                nm_price: "2.49",
                nm_qty: 0,
                ex_price: "1.99",
                ex_qty: 1,
                vg_price: "1.69",
                vg_qty: 1,
                g_price: "1.29",
                g_qty: 0,
              },
            },
            {
              scryfall_id: "scry-sol-1",
              is_foil: "true",
              price_retail: "5.99",
              price_buy: "2.50",
              qty_retail: 0,
            },
            { scryfall_id: "scry-nazgul", name: "Nazgul", price_retail: "0.50", qty_retail: 8 },
            { scryfall_id: "scry-wgp", name: "With Great Power...", price_retail: "0.50" },
            { scryfall_id: "scry-hide", name: "Hide", price_retail: "0.50" },
          ],
        })
      }
      if (url.includes("manapool.com")) {
        return Response.json({
          meta: { as_of: "2026-11-24T10:00:00Z" },
          data: [
            {
              scryfall_id: "scry-sol-1",
              available_quantity: 2,
              price_cents: 120,
              price_cents_lp_plus: 189,
              price_cents_nm: 215,
              price_cents_lp_plus_foil: null,
            },
            {
              scryfall_id: "scry-sol-1",
              available_quantity: 1,
              price_cents_lp_plus: 175,
              price_cents_lp_plus_foil: 410,
            },
            {
              scryfall_id: "scry-fire-ice",
              available_quantity: 2,
              price_cents: 35,
              price_cents_lp_plus: null,
            },
            { scryfall_id: null, price_cents_lp_plus: 99 },
          ],
        })
      }
      if (init?.method === "PUT") {
        uploads.set(url, new Uint8Array(init.body as Uint8Array))
        return Response.json({ ok: true })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const result = await syncMtgPrintingsAndPrices({
      mirrorBaseUrl: "https://preview.example",
      mirrorToken: "secret-token",
      minPrintings: 1,
      minPrices: 1,
      fetch: mockFetch,
      report: () => {},
    })

    expect(result.printings).toBe(6)
    expect(result.prices).toBe(6)

    const printingsRaw = JSON.parse(
      gunzipSync(uploads.get("https://preview.example/datasets/mtg/printings.json")!).toString(),
    )
    const pricesRaw = JSON.parse(
      gunzipSync(uploads.get("https://preview.example/datasets/mtg/prices.json")!).toString(),
    )

    expect(
      decodeMtgPrintingsPack(printingsRaw)
        .printings.filter((row) => row.setCode === "tsnc")
        .map((row) => row.name),
    ).toEqual(["Treasure Token"])
    expect(decodeMtgPrintingsPack(printingsRaw).splitCardIds).toEqual(["ora-fire-ice"])
    expect(decodeMtgPrintingsPack(printingsRaw).setYears).toEqual({ cmm: 2023 })
    expect(decodeMtgPrintingsPack(printingsRaw).setBorders).toEqual({ cmm: ["black"] })
    expect(decodeMtgPricesPack(pricesRaw).ckOutOfStock).toEqual(["scry-sol-1:foil"])
    expect(decodeMtgPricesPack(pricesRaw).ckNames).toEqual({ "ora-wgp": "With Great Power..." })
    expect(printingsRaw.rows[0][8]).toBe(
      "https://cards.scryfall.io/normal/front/1/2/scry-sol-1.jpg",
    )
    expect(decodeMtgPrintingsPack(printingsRaw).printings.slice(0, 1)).toEqual([
      {
        printingId: "scry-sol-1",
        cardId: "ora-sol",
        name: "Sol Ring",
        setCode: "cmm",
        setName: "Commander Masters",
        collectorNumber: "410",
        rarity: "uncommon",
        finishes: ["nonfoil", "foil"],
        tcgplayerId: 504123,
        imageUrl: "https://cards.scryfall.io/normal/front/1/2/scry-sol-1.jpg",
        smallImageUrl: "https://cards.scryfall.io/thumb/front/1/2/scry-sol-1.webp",
        artist: "Mike Bierek",
      },
    ])
    expect(decodeMtgPricesPack(pricesRaw).prices.slice(0, 2)).toEqual([
      {
        printingId: "scry-sol-1",
        usdCents: 199,
        usdFoilCents: 450,
        usdEtchedCents: undefined,
        eurCents: 125,
        eurFoilCents: undefined,
        ckRetailCents: 249,
        ckFoilCents: 599,
        ckBuylistCents: 110,
        ckFoilBuylistCents: 250,
        mpCents: 175,
        mpFoilCents: 410,
        mpEtchedCents: undefined,
        ckQty: 2,
        ckFoilQty: undefined,
        mpQty: 3,
        mpBelowLpCents: undefined,
        ckNmCents: undefined,
        ckNmQty: undefined,
        ckLpCents: 199,
        ckLpQty: 1,
        ckAnyCents: 169,
        ckAnyQty: 2,
        mpNmCents: 215,
        mpAnyCents: 120,
      },
      {
        printingId: "scry-fire-ice",
        usdCents: 50,
        usdFoilCents: undefined,
        usdEtchedCents: undefined,
        eurCents: undefined,
        eurFoilCents: undefined,
        ckRetailCents: undefined,
        ckFoilCents: undefined,
        ckBuylistCents: undefined,
        ckFoilBuylistCents: undefined,
        mpCents: undefined,
        mpFoilCents: undefined,
        mpEtchedCents: undefined,
        ckQty: undefined,
        ckFoilQty: undefined,
        mpQty: 2,
        mpBelowLpCents: 35,
        ckNmCents: undefined,
        ckNmQty: undefined,
        ckLpCents: undefined,
        ckLpQty: undefined,
        ckAnyCents: undefined,
        ckAnyQty: undefined,
        mpNmCents: undefined,
        mpAnyCents: 35,
      },
    ])
  })

  it("rejects empty Card Kingdom pricelists before uploading either pack", async () => {
    const bulkJsonl = JSON.stringify({
      id: "scry-sol-1",
      oracle_id: "ora-sol",
      name: "Sol Ring",
      set: "cmm",
      set_name: "Commander Masters",
      collector_number: "410",
      rarity: "uncommon",
      finishes: ["nonfoil"],
      digital: false,
      layout: "normal",
      prices: { usd: "1.99" },
    })

    const uploads: string[] = []
    const mockFetch: typeof fetch = jest.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.endsWith("/bulk-data/default-cards")) {
        return Response.json({
          updated_at: "2026-11-24T10:00:00Z",
          jsonl_download_uri: "https://data.scryfall.io/default-cards.jsonl.gz",
        })
      }
      if (url === "https://data.scryfall.io/default-cards.jsonl.gz") {
        return new Response(gzipSync(bulkJsonl))
      }
      if (url.includes("api.cardkingdom.com")) {
        return Response.json({ data: [] })
      }
      if (url.includes("manapool.com")) {
        return Response.json({ data: [{ scryfall_id: "scry-sol-1", price_cents_lp_plus: 175 }] })
      }
      if (init?.method === "PUT") {
        uploads.push(url)
        return Response.json({ ok: true })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await expect(
      syncMtgPrintingsAndPrices({
        mirrorBaseUrl: "https://preview.example",
        mirrorToken: "secret-token",
        minPrintings: 1,
        minPrices: 1,
        fetch: mockFetch,
        report: () => {},
      }),
    ).rejects.toThrow("Card Kingdom pricelist")
    expect(uploads).toEqual([])
  })

  describe("Mana Pool", () => {
    const bulkJsonl = ["sol", "tower"]
      .map((card) =>
        JSON.stringify({
          id: `scry-${card}`,
          oracle_id: `ora-${card}`,
          name: card,
          set: "cmm",
          collector_number: "1",
          finishes: ["nonfoil"],
          layout: "normal",
          prices: card === "sol" ? { usd: "1.99" } : {},
        }),
      )
      .join("\n")

    function storeFetch(manaPool: () => Response) {
      const uploads: string[] = []
      const mockFetch: typeof fetch = jest.fn(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString()
        if (url.endsWith("/bulk-data/default-cards")) {
          return Response.json({
            updated_at: "2026-11-24T10:00:00Z",
            jsonl_download_uri: "https://data.scryfall.io/default-cards.jsonl.gz",
          })
        }
        if (url === "https://data.scryfall.io/default-cards.jsonl.gz") {
          return new Response(gzipSync(bulkJsonl))
        }
        if (url.includes("api.cardkingdom.com")) {
          return Response.json({ data: [{ scryfall_id: "scry-sol", price_retail: "2.49" }] })
        }
        if (url.includes("manapool.com")) return manaPool()
        if (init?.method === "PUT") {
          uploads.push(url)
          return Response.json({ ok: true })
        }
        throw new Error(`Unexpected fetch: ${url}`)
      })
      return { mockFetch, uploads }
    }

    it("uploads the packs without Mana Pool prices when its export fails", async () => {
      const { mockFetch, uploads } = storeFetch(() => new Response(null, { status: 503 }))
      const report = jest.fn()
      await syncMtgPrintingsAndPrices({
        mirrorBaseUrl: "https://preview.example",
        mirrorToken: "secret-token",
        minPrintings: 1,
        minPrices: 1,
        fetch: mockFetch,
        report,
      })
      expect(uploads).toHaveLength(2)
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ event: "mana_pool_prices_failed" }),
      )
    })

    it("counts only prices installed clients read toward the upload minimum", async () => {
      const { mockFetch, uploads } = storeFetch(() =>
        Response.json({ data: [{ scryfall_id: "scry-tower", price_cents_lp_plus: 30 }] }),
      )
      await expect(
        syncMtgPrintingsAndPrices({
          mirrorBaseUrl: "https://preview.example",
          mirrorToken: "secret-token",
          minPrintings: 1,
          minPrices: 2,
          fetch: mockFetch,
          report: () => {},
        }),
      ).rejects.toThrow("Refusing to upload 1 prices")
      expect(uploads).toEqual([])
    })
  })

  describe("fetchCardKingdomPrices duplicate (scryfall_id, is_foil) rows", () => {
    const ckFetch = (data: Record<string, unknown>[]): typeof fetch =>
      jest.fn(async () => Response.json({ data }))

    it("does not latch outOfStock when another row for the same printing and finish is in stock", async () => {
      const oosFirst = await fetchCardKingdomPrices(
        ckFetch([
          { scryfall_id: "p-1", is_foil: "false", price_retail: "2.00", qty_retail: 0 },
          { scryfall_id: "p-1", is_foil: "false", price_retail: "2.50", qty_retail: 5 },
          { scryfall_id: "p-1", is_foil: "true", price_retail: "6.00", qty_retail: 0 },
          { scryfall_id: "p-1", is_foil: "true", price_retail: "7.50", qty_retail: 2 },
        ]),
      )
      expect(oosFirst.get("p-1")).toEqual({
        retailCents: 250,
        foilRetailCents: 750,
        foilQty: 2,
      })

      const inStockFirst = await fetchCardKingdomPrices(
        ckFetch([
          { scryfall_id: "p-1", is_foil: "false", price_retail: "2.50", qty_retail: 5 },
          { scryfall_id: "p-1", is_foil: "false", price_retail: "2.00", qty_retail: 0 },
          { scryfall_id: "p-1", is_foil: "true", price_retail: "7.50", qty_retail: 2 },
          { scryfall_id: "p-1", is_foil: "true", price_retail: "6.00", qty_retail: 0 },
        ]),
      )
      expect(inStockFirst.get("p-1")).toEqual(oosFirst.get("p-1"))
    })

    it("marks outOfStock only when every retail row for that finish has zero stock, and scopes quantity to the lowest price tier", async () => {
      const prices = await fetchCardKingdomPrices(
        ckFetch([
          { scryfall_id: "p-oos", is_foil: "false", price_retail: "3.00", qty_retail: 0 },
          { scryfall_id: "p-oos", is_foil: "false", price_retail: "2.50", qty_retail: 0 },
          { scryfall_id: "p-same-tier", is_foil: "false", price_retail: "1.50", qty_retail: 2 },
          { scryfall_id: "p-same-tier", is_foil: "false", price_retail: "1.50", qty_retail: 2 },
          {
            scryfall_id: "p-mixed-lo-first",
            is_foil: "false",
            price_retail: "1.50",
            qty_retail: 2,
          },
          {
            scryfall_id: "p-mixed-lo-first",
            is_foil: "false",
            price_retail: "2.00",
            qty_retail: 2,
          },
          {
            scryfall_id: "p-mixed-hi-first",
            is_foil: "false",
            price_retail: "2.00",
            qty_retail: 5,
          },
          {
            scryfall_id: "p-mixed-hi-first",
            is_foil: "false",
            price_retail: "1.50",
            qty_retail: 2,
          },
        ]),
      )
      expect(prices.get("p-oos")).toEqual({ retailCents: 250, outOfStock: true })
      expect(prices.get("p-same-tier")).toEqual({ retailCents: 150 })
      expect(prices.get("p-mixed-lo-first")).toEqual({ retailCents: 150, qty: 2 })
      expect(prices.get("p-mixed-hi-first")).toEqual({ retailCents: 150, qty: 2 })
    })

    it("ignores $0.00 retail rows so they do not overwrite a positive price or clear outOfStock", async () => {
      const prices = await fetchCardKingdomPrices(
        ckFetch([
          { scryfall_id: "p-in", is_foil: "false", price_retail: "0.00", qty_retail: 5 },
          { scryfall_id: "p-in", is_foil: "false", price_retail: "2.50", qty_retail: 2 },
          { scryfall_id: "p-oos", is_foil: "false", price_retail: "0.00", qty_retail: 5 },
          { scryfall_id: "p-oos", is_foil: "false", price_retail: "3.00", qty_retail: 0 },
        ]),
      )
      expect(prices.get("p-in")).toEqual({ retailCents: 250, qty: 2 })
      expect(prices.get("p-oos")).toEqual({ retailCents: 300, outOfStock: true })
    })
  })

  describe("fetchManaPoolPrices zero-cent offers", () => {
    it("ignores zero-cent LP+ prices so they do not mask positive duplicates or below-LP offers", async () => {
      const mockFetch: typeof fetch = jest.fn(async () =>
        Response.json({
          data: [
            { scryfall_id: "mp-dup", price_cents_lp_plus: 0, available_quantity: 2 },
            { scryfall_id: "mp-dup", price_cents_lp_plus: 250, available_quantity: 3 },
            {
              scryfall_id: "mp-below",
              price_cents_lp_plus: 0,
              price_cents: 90,
              available_quantity: 2,
            },
          ],
        }),
      )
      const prices = await fetchManaPoolPrices(mockFetch)
      expect(prices.get("mp-dup")).toMatchObject({ cents: 250, anyCents: 250, qty: 3 })
      expect(prices.get("mp-dup")?.belowLpCents).toBeUndefined()
      expect(prices.get("mp-below")).toMatchObject({ belowLpCents: 90, anyCents: 90, qty: 2 })
      expect(prices.get("mp-below")?.cents).toBeUndefined()
    })

    it("tracks NM and Any tiers independently of LP+ across finishes", async () => {
      const mockFetch: typeof fetch = jest.fn(async () =>
        Response.json({
          data: [
            {
              scryfall_id: "mp-tiers",
              price_cents: 110,
              price_cents_lp_plus: 180,
              price_cents_nm: 240,
              price_cents_nm_foil: 220,
              available_quantity: 5,
            },
          ],
        }),
      )
      const prices = await fetchManaPoolPrices(mockFetch)
      expect(prices.get("mp-tiers")).toMatchObject({
        cents: 180,
        nmCents: 220,
        anyCents: 110,
      })
    })
  })

  describe("fetchCardKingdomPrices condition_values", () => {
    it("aggregates cumulative NM, LP+, and Any prices and low-stock counts across finishes", async () => {
      const mockFetch: typeof fetch = jest.fn(async () =>
        Response.json({
          data: [
            {
              scryfall_id: "ck-cond",
              is_foil: "false",
              price_retail: "4.00",
              qty_retail: 5,
              condition_values: {
                nm_price: "4.00",
                nm_qty: 1,
                ex_price: "3.20",
                ex_qty: 2,
                vg_price: "2.50",
                vg_qty: 2,
                g_price: "1.80",
                g_qty: 0,
              },
            },
            {
              scryfall_id: "ck-cond",
              is_foil: "true",
              price_retail: "5.00",
              qty_retail: 1,
              condition_values: {
                nm_price: "5.00",
                nm_qty: 0,
                ex_price: "3.00",
                ex_qty: 1,
                vg_price: "2.60",
                vg_qty: 0,
                g_price: "2.00",
                g_qty: 0,
              },
            },
          ],
        }),
      )
      const prices = await fetchCardKingdomPrices(mockFetch)
      expect(prices.get("ck-cond")).toMatchObject({
        nmCents: 400,
        nmQty: 1,
        lpCents: 300,
        anyCents: 250,
      })
      expect(prices.get("ck-cond")?.lpQty).toBeUndefined()
      expect(prices.get("ck-cond")?.anyQty).toBeUndefined()
    })
  })
})
