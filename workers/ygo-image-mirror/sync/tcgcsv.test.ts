import { gunzipSync, gzipSync } from "node:zlib"

import { publishCatalogPacks } from "./tcgcsv"
import type { MtgPricesPack, MtgPrintingsPack } from "../../../convex/lib/cardPricing"

const ORIGIN = "https://mirror.example"

function packs(runAt: number, price = 199) {
  const printings: MtgPrintingsPack = {
    version: new Date(runAt).toISOString(),
    sets: { svp: "Promos" },
    rows: [["svp-105", "svp-105", "Armarouge ex", "svp", "105/225", "c", 1, 0, ""]],
  }
  const prices: MtgPricesPack = {
    version: new Date(runAt).toISOString(),
    asOf: runAt,
    prices: { "svp-105": [price] },
  }
  return {
    printings: { pack: printings, gzip: gzipSync(JSON.stringify(printings)) },
    prices: { pack: prices, gzip: gzipSync(JSON.stringify(prices)) },
  }
}

function mirror(options: { manifestRoutes?: boolean; failPath?: RegExp } = {}) {
  const stored = new Map<string, Uint8Array>()
  const requests: string[] = []
  const fetcher = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    const method = init?.method ?? "GET"
    requests.push(`${method} ${path}`)
    const routed = options.manifestRoutes !== false || !/manifest|packs/.test(path)
    if (!routed) return new Response(null, { status: 404 })
    if (options.failPath?.test(path) && method === "PUT") return new Response(null, { status: 500 })
    if (method === "HEAD") return new Response(null, { status: stored.has(path) ? 200 : 404 })
    stored.set(path, init?.body as Uint8Array)
    return new Response("{}", { status: 200 })
  }) as unknown as typeof fetch
  const manifest = () => {
    const body = stored.get("/datasets/pokemon/manifest.json")
    return body ? (JSON.parse(gunzipSync(body).toString()) as Record<string, unknown>) : undefined
  }
  return { fetcher, stored, requests, manifest }
}

describe("publishCatalogPacks", () => {
  it("uploads legacy paths, then packs, then the manifest that names them", async () => {
    const { fetcher, requests, manifest } = mirror()
    const result = await publishCatalogPacks(fetcher, ORIGIN, "token", "pokemon", packs(1000))

    expect(result).toMatchObject({ status: "published", uploaded: ["printings", "prices"] })
    expect(requests.filter((request) => request.startsWith("PUT"))).toEqual([
      "PUT /datasets/pokemon/printings.json",
      "PUT /datasets/pokemon/prices.json",
      expect.stringMatching(/^PUT \/datasets\/pokemon\/packs\/printings-[0-9a-f]{32}\.json$/),
      expect.stringMatching(/^PUT \/datasets\/pokemon\/packs\/prices-[0-9a-f]{32}\.json$/),
      "PUT /datasets/pokemon/manifest.json",
    ])
    expect(manifest()).toEqual({ ...(result.status === "published" && result.manifest) })
    expect(manifest()?.pricesAsOf).toBe(1000)
  })

  it("keeps pack ids across runs that change only timestamps and uploads only the changed pack", async () => {
    const { fetcher, requests, manifest } = mirror()
    await publishCatalogPacks(fetcher, ORIGIN, "token", "pokemon", packs(1000))
    const first = manifest()
    requests.length = 0

    const unchanged = await publishCatalogPacks(fetcher, ORIGIN, "token", "pokemon", packs(2000))
    expect(unchanged).toMatchObject({ status: "published", uploaded: [] })
    expect(manifest()).toEqual({ ...first, pricesAsOf: 2000 })
    expect(requests.filter((request) => request.includes("/packs/"))).toEqual([
      expect.stringMatching(/^HEAD .*printings-/),
      expect.stringMatching(/^HEAD .*prices-/),
    ])

    const repriced = await publishCatalogPacks(
      fetcher,
      ORIGIN,
      "token",
      "pokemon",
      packs(3000, 250),
    )
    expect(repriced).toMatchObject({ status: "published", uploaded: ["prices"] })
    expect(manifest()?.printings).toBe(first?.printings)
    expect(manifest()?.prices).not.toBe(first?.prices)
  })

  it("leaves the legacy paths as the publication when the mirror has no manifest routes", async () => {
    const { fetcher, stored } = mirror({ manifestRoutes: false })
    const result = await publishCatalogPacks(fetcher, ORIGIN, "token", "pokemon", packs(1000))

    expect(result).toEqual({ status: "unsupported" })
    expect([...stored.keys()]).toEqual([
      "/datasets/pokemon/printings.json",
      "/datasets/pokemon/prices.json",
    ])
  })

  it("keeps the previous manifest when a pack upload fails", async () => {
    const failing = mirror({ failPath: /packs\/prices-/ })
    const previous = { printings: "a".repeat(32), prices: "b".repeat(32), pricesAsOf: 1 }
    failing.stored.set("/datasets/pokemon/manifest.json", gzipSync(JSON.stringify(previous)))
    await expect(
      publishCatalogPacks(failing.fetcher, ORIGIN, "token", "pokemon", packs(2000, 250)),
    ).rejects.toThrow("status 500")
    expect(failing.manifest()).toEqual(previous)
  })
})
