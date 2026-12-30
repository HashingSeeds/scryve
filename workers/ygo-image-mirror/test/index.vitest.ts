// eslint-disable-next-line import/no-unresolved
import { env } from "cloudflare:workers"
import { afterEach, describe, expect, it } from "vitest"

import worker from "../src/index"

const PRINTING_ID = "46986414"
const KEY = `yugioh/cards/${PRINTING_ID}.jpg`
const URL = `https://images.example/images/${encodeURIComponent(KEY)}`
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])

afterEach(async () => {
  await env.YGO_IMAGES.delete(KEY)
})

describe("Yu-Gi-Oh image mirror Worker runtime", () => {
  it("serves an R2 image with cache and conditional-request metadata", async () => {
    await env.YGO_IMAGES.put(KEY, JPEG, {
      httpMetadata: { contentType: "image/jpeg" },
    })

    const response = await worker.fetch(new Request(URL), env)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/jpeg")
    expect(response.headers.get("content-length")).toBe(String(JPEG.byteLength))
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600")
    expect(response.headers.get("cloudflare-cdn-cache-control")).toBe("public, max-age=86400")
    expect(response.headers.get("cache-tag")).toBe(`scryve-ygo-image-${PRINTING_ID}`)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG)

    const etag = response.headers.get("etag")!
    const notModified = await worker.fetch(
      new Request(URL, { headers: { "if-none-match": etag } }),
      env,
    )
    expect(notModified.status).toBe(304)

    const head = await worker.fetch(new Request(URL, { method: "HEAD" }), env)
    expect(head.status).toBe(200)
    expect(head.headers.get("etag")).toBe(etag)
    expect(await head.text()).toBe("")
  })

  it("never caches a missing image or an authorization failure", async () => {
    const missing = await worker.fetch(new Request(URL), env)
    expect(missing.status).toBe(404)
    expect(missing.headers.get("cache-control")).toBe("no-store")
    expect(missing.headers.get("access-control-allow-origin")).toBe("*")

    const unauthorized = await worker.fetch(
      new Request("https://images.example/mirror", {
        method: "POST",
        body: JSON.stringify({ printingIds: [PRINTING_ID] }),
      }),
      env,
    )
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get("cache-control")).toBe("no-store")
  })

  it("recognizes an existing image through the authenticated batch endpoint", async () => {
    await env.YGO_IMAGES.put(KEY, JPEG, {
      httpMetadata: { contentType: "image/jpeg" },
    })

    const response = await worker.fetch(
      new Request("https://images.example/mirror", {
        method: "POST",
        headers: {
          "authorization": "Bearer test-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ printingIds: [PRINTING_ID] }),
      }),
      env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      requested: 1,
      created: 0,
      existing: 1,
      failed: 0,
    })
  })

  it("deletes an image only through the authenticated endpoint", async () => {
    await env.YGO_IMAGES.put(KEY, JPEG, {
      httpMetadata: { contentType: "image/jpeg" },
    })

    const response = await worker.fetch(
      new Request(URL, {
        method: "DELETE",
        headers: { authorization: "Bearer test-token" },
      }),
      env,
    )
    expect(response.status).toBe(204)
    expect(response.headers.get("cache-control")).toBe("no-store")
    await expect(env.YGO_IMAGES.head(KEY)).resolves.toBeNull()
  })
})

describe("Magic dataset", () => {
  const DATASET_URL = "https://images.example/datasets/mtg/cards.json"
  const DATASET = Uint8Array.from([0x1f, 0x8b, 0x08, 0x00])

  function put(body: BodyInit, token = "test-token") {
    return worker.fetch(
      new Request(DATASET_URL, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}` },
        body,
      }),
      env,
    )
  }

  afterEach(async () => {
    await env.YGO_IMAGES.delete("datasets/mtg/cards.json")
    await env.YGO_IMAGES.delete("datasets/mtg/printings.json")
    await env.YGO_IMAGES.delete("datasets/mtg/prices.json")
    await env.YGO_IMAGES.delete("datasets/mtg/rulings.jsonl")
  })

  it("serves an uploaded dataset gzip-encoded with CORS and a daily cache", async () => {
    expect((await put(DATASET)).status).toBe(200)

    const response = await worker.fetch(new Request(DATASET_URL), env)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/json")
    expect(response.headers.get("content-encoding")).toBe("gzip")
    expect(response.headers.get("content-length")).toBe(String(DATASET.byteLength))
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400")
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(DATASET)
  })

  it("accepts uploads only with the mirror token and a gzip body", async () => {
    expect((await put(DATASET, "wrong")).status).toBe(401)
    expect((await put("{}")).status).toBe(415)
    await expect(env.YGO_IMAGES.head("datasets/mtg/cards.json")).resolves.toBeNull()

    const missing = await worker.fetch(new Request(DATASET_URL), env)
    expect(missing.status).toBe(404)
    expect(missing.headers.get("cache-control")).toBe("no-store")
  })

  it("serves printings, prices, and rulings datasets under the allowlisted paths", async () => {
    for (const [path, expectedCache] of [
      ["/datasets/mtg/printings.json", "public, max-age=86400"],
      ["/datasets/mtg/prices.json", "public, max-age=1800"],
      ["/datasets/mtg/rulings.jsonl", "public, max-age=86400"],
    ] as const) {
      const url = `https://images.example${path}`
      const upload = await worker.fetch(
        new Request(url, {
          method: "PUT",
          headers: { authorization: "Bearer test-token" },
          body: DATASET,
        }),
        env,
      )
      expect(upload.status).toBe(200)
      const fetched = await worker.fetch(new Request(url), env)
      expect(fetched.status).toBe(200)
      expect(fetched.headers.get("content-encoding")).toBe("gzip")
      expect(fetched.headers.get("cache-control")).toBe(expectedCache)
    }
  })

  it("serves no other dataset key", async () => {
    const other = await worker.fetch(
      new Request("https://images.example/datasets/mtg/other.json", {
        method: "PUT",
        headers: { authorization: "Bearer test-token" },
        body: DATASET,
      }),
      env,
    )
    expect(other.status).toBe(404)
  })
})

describe("Pokémon catalog manifest", () => {
  const ORIGIN = "https://images.example"
  const PRINTINGS_ID = "a".repeat(32)
  const PRICES_ID = "b".repeat(32)
  const printingsPath = `/datasets/pokemon/packs/printings-${PRINTINGS_ID}.json`
  const pricesPath = `/datasets/pokemon/packs/prices-${PRICES_ID}.json`
  const manifestPath = "/datasets/pokemon/manifest.json"

  async function gzip(value: unknown) {
    const stream = new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip"))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }

  async function put(path: string, body: Uint8Array) {
    return await worker.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: "PUT",
        headers: { authorization: "Bearer test-token" },
        body,
      }),
      env,
    )
  }

  afterEach(async () => {
    const listed = await env.YGO_IMAGES.list({ prefix: "datasets/" })
    await Promise.all(listed.objects.map((object) => env.YGO_IMAGES.delete(object.key)))
  })

  it("keeps the first upload of a pack id and serves it as immutable", async () => {
    const first = await gzip({ version: "v1", rows: [1] })
    expect((await put(printingsPath, first)).status).toBe(200)
    expect((await put(printingsPath, await gzip({ version: "v2", rows: [1] }))).status).toBe(200)

    const response = await worker.fetch(new Request(`${ORIGIN}${printingsPath}`), env)
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(first)
  })

  it("switches the manifest only to packs that are stored and keeps older pack URLs", async () => {
    const manifest = { printings: PRINTINGS_ID, prices: PRICES_ID, pricesAsOf: 1 }
    expect((await put(manifestPath, await gzip({ printings: "x" }))).status).toBe(400)
    expect((await put(manifestPath, await gzip({ printings: "x".repeat(10_000) }))).status).toBe(
      400,
    )
    expect((await put(printingsPath, await gzip({ rows: [1] }))).status).toBe(200)
    expect((await put(manifestPath, await gzip(manifest))).status).toBe(409)
    expect((await worker.fetch(new Request(`${ORIGIN}${manifestPath}`), env)).status).toBe(404)

    expect((await put(pricesPath, await gzip({ prices: {} }))).status).toBe(200)
    expect((await put(manifestPath, await gzip(manifest))).status).toBe(200)
    const nextPrices = "c".repeat(32)
    expect(
      (await put(`/datasets/pokemon/packs/prices-${nextPrices}.json`, await gzip({ prices: {} })))
        .status,
    ).toBe(200)
    expect(
      (await put(manifestPath, await gzip({ ...manifest, prices: nextPrices, pricesAsOf: 2 })))
        .status,
    ).toBe(200)

    const served = await worker.fetch(new Request(`${ORIGIN}${manifestPath}`), env)
    expect(served.headers.get("cache-control")).toBe("public, max-age=300")
    const body = served.body!.pipeThrough(new DecompressionStream("gzip"))
    await expect(new Response(body).json()).resolves.toMatchObject({
      prices: nextPrices,
      pricesAsOf: 2,
    })
    expect((await worker.fetch(new Request(`${ORIGIN}${pricesPath}`), env)).status).toBe(200)
  })

  it("publishes rules search only once its model and rules are stored", async () => {
    const [model, rules] = ["d", "e"].map((letter) => letter.repeat(32))
    const folder = "/datasets/rules-search/v1"
    const manifest = { model: { id: model, bytes: 9 }, games: { mtg: { id: rules, bytes: 7 } } }
    expect((await put(`${folder}/../${model}.bin`, await gzip([]))).status).not.toBe(200)
    expect((await put(`${folder}/${model}.bin`, await gzip("model"))).status).toBe(200)
    expect((await put(`${folder}/manifest.json`, await gzip(manifest))).status).toBe(409)
    expect((await put(`${folder}/${rules}.bin`, await gzip("rules"))).status).toBe(200)
    expect((await put(`${folder}/manifest.json`, await gzip(manifest))).status).toBe(200)
    expect((await put(`${folder}/${model}.bin`, await gzip("another"))).status).toBe(200)

    const file = await worker.fetch(new Request(`${ORIGIN}${folder}/${model}.bin`), env)
    expect(file.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(file.headers.get("content-type")).toBe("application/octet-stream")
    const unpacked = file.body!.pipeThrough(new DecompressionStream("gzip"))
    await expect(new Response(unpacked).json()).resolves.toBe("model")
    const listed = await worker.fetch(new Request(`${ORIGIN}${folder}/manifest.json`), env)
    expect(listed.headers.get("cache-control")).toBe("public, max-age=300")
    await listed.body?.cancel()
  })

  it("serves Japanese Pokémon manifest and immutable packs isolated from English", async () => {
    const jaPrintingsPath = `/datasets/pokemon-ja/packs/printings-${PRINTINGS_ID}.json`
    const jaPricesPath = `/datasets/pokemon-ja/packs/prices-${PRICES_ID}.json`
    const jaManifestPath = "/datasets/pokemon-ja/manifest.json"
    const jaManifest = { printings: PRINTINGS_ID, prices: PRICES_ID, pricesAsOf: 42 }

    expect((await put(jaManifestPath, await gzip(jaManifest))).status).toBe(409)
    expect((await put(jaPrintingsPath, await gzip({ rows: ["ja"] }))).status).toBe(200)
    expect((await put(jaPricesPath, await gzip({ prices: { "ja:SV2a-001": [20] } }))).status).toBe(
      200,
    )
    expect((await put(jaManifestPath, await gzip(jaManifest))).status).toBe(200)

    const servedManifest = await worker.fetch(new Request(`${ORIGIN}${jaManifestPath}`), env)
    expect(servedManifest.status).toBe(200)
    expect(servedManifest.headers.get("cache-control")).toBe("public, max-age=300")
    const decodedManifest = servedManifest.body!.pipeThrough(new DecompressionStream("gzip"))
    await expect(new Response(decodedManifest).json()).resolves.toEqual(jaManifest)

    const servedPrintings = await worker.fetch(new Request(`${ORIGIN}${jaPrintingsPath}`), env)
    expect(servedPrintings.status).toBe(200)
    expect(servedPrintings.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")

    expect((await worker.fetch(new Request(`${ORIGIN}${manifestPath}`), env)).status).toBe(404)
    expect(
      (await worker.fetch(new Request(`${ORIGIN}/datasets/pokemon/printings.json`), env)).status,
    ).toBe(404)
  })

  it("serves no manifest or packs for a game outside the pilot", async () => {
    expect((await put("/datasets/mtg/manifest.json", await gzip({}))).status).toBe(404)
    expect(
      (await put(`/datasets/mtg/packs/printings-${PRINTINGS_ID}.json`, await gzip({}))).status,
    ).toBe(404)
    expect((await put("/datasets/pokemon-fr/manifest.json", await gzip({}))).status).toBe(404)
  })
})
