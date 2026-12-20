import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { attachPokemonFaceSignatures } from "./pokemonPrintingsAndPrices"
import {
  createReferenceFaceGridCache,
  faceGridCodec,
  fetchReferenceFaceGrid,
  flushDefaultReferenceFaceGridCache,
  isUsableFaceGrid,
  REFERENCE_FACE_GRID_REVISION,
  resetDefaultReferenceFaceGridCache,
} from "./referenceFaceSignature"
import type { Fetch } from "./tcgcsv"
import type { MtgPrintingTuple } from "../../../convex/lib/cardPricing"
import { FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS } from "../../../src/features/decks/faceSignature"

const GRID_CELLS = FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS

function makeGrid(seed: number): number[] {
  return Array.from({ length: GRID_CELLS }, (_, index) => (index * 17 + seed * 31) % 256)
}

function makeImageBuffer(seed: number): Buffer {
  return Buffer.from(makeGrid(seed))
}

function extractFromFakeBuffer(buffer: Buffer): number[] {
  return Array.from(buffer)
}

function mockResponse(
  status: number,
  body: Buffer = Buffer.alloc(0),
  headers: Record<string, string> = {},
) {
  const normalized = new Map<string, string>(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  )
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => normalized.get(name.toLowerCase()) ?? null,
    },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    json: async () => ({}),
  }
}

function makePokemonRow(
  id: string,
  name: string,
  number: string,
  imageUrl: string,
  variant: string,
): MtgPrintingTuple {
  return [id, "sv01", name, "sv01", number, "", "", "", imageUrl, "", variant, ""]
}

describe("referenceFaceSignature persistent cache", () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "scryve-face-cache-"))
    resetDefaultReferenceFaceGridCache()
    delete process.env.REFERENCE_FACE_GRID_CACHE_PATH
    delete process.env.REFERENCE_FACE_GRID_CACHE_TTL_MS
  })

  afterEach(() => {
    resetDefaultReferenceFaceGridCache()
    delete process.env.REFERENCE_FACE_GRID_CACHE_PATH
    delete process.env.REFERENCE_FACE_GRID_CACHE_TTL_MS
    rmSync(tempDir, { recursive: true, force: true })
  })

  it("round-trips face grids losslessly through the compact codec and rejects blank grids", () => {
    const grid = makeGrid(7)
    const encoded = faceGridCodec.encode(grid)
    expect(faceGridCodec.decode(encoded)).toEqual(grid)
    expect(isUsableFaceGrid(new Array<number>(GRID_CELLS).fill(128))).toBe(false)
    expect(isUsableFaceGrid([1, 2, 3])).toBe(false)
  })

  it("eliminates fetches and extraction on warm runs with deterministic results", async () => {
    const cachePath = join(tempDir, "face-grids.json.gz")
    const urls = [
      "https://tcgplayer-cdn.tcgplayer.com/product/1001_in_400x400.jpg",
      "https://tcgplayer-cdn.tcgplayer.com/product/1002_in_400x400.jpg",
    ]
    let fetchCount = 0
    let extractCount = 0
    const fetcher: Fetch = async (url) => {
      fetchCount += 1
      const seed = url.includes("1001") ? 1 : 2
      return mockResponse(200, makeImageBuffer(seed), {
        "etag": `"etag-${seed}"`,
        "last-modified": "Mon, 01 Jan 2026 00:00:00 GMT",
      })
    }
    const extract = (image: Buffer) => {
      extractCount += 1
      return extractFromFakeBuffer(image)
    }

    const coldCache = createReferenceFaceGridCache({ filePath: cachePath, now: () => 1_000 })
    const coldResults = await Promise.all(
      urls.map((url) => fetchReferenceFaceGrid(fetcher, url, { cache: coldCache, extract })),
    )
    expect(coldCache.flush()).toBe(true)
    expect(fetchCount).toBe(2)
    expect(extractCount).toBe(2)
    expect(statSync(cachePath).size).toBeGreaterThan(0)

    const warmCache = createReferenceFaceGridCache({ filePath: cachePath, now: () => 2_000 })
    const warmResults = await Promise.all(
      urls.map((url) => fetchReferenceFaceGrid(fetcher, url, { cache: warmCache, extract })),
    )
    expect(fetchCount).toBe(2)
    expect(extractCount).toBe(2)
    expect(warmCache.getStats().cacheHits).toBe(2)
    expect(warmResults).toEqual(coldResults)
  })

  it("handles 304 revalidation, unchanged-body dedup, and upstream image updates", async () => {
    const cachePath = join(tempDir, "face-grids.json.gz")
    const url = "https://tcgplayer-cdn.tcgplayer.com/product/2001_in_400x400.jpg"
    let now = 1_000
    let mode: "initial" | "not-modified" | "same-body" | "updated" = "initial"
    let lastHeaders: Record<string, string> | undefined
    let extractCount = 0

    const fetcher: Fetch = async (_url, init) => {
      lastHeaders = init?.headers
      if (mode === "initial") {
        return mockResponse(200, makeImageBuffer(10), {
          "etag": '"v1"',
          "last-modified": "Mon, 01 Jan 2026 00:00:00 GMT",
        })
      }
      if (mode === "not-modified") {
        return mockResponse(304, Buffer.alloc(0), { etag: '"v1"' })
      }
      if (mode === "same-body") {
        return mockResponse(200, makeImageBuffer(10), { etag: '"v1-retagged"' })
      }
      return mockResponse(200, makeImageBuffer(20), { etag: '"v2"' })
    }
    const extract = (image: Buffer) => {
      extractCount += 1
      return extractFromFakeBuffer(image)
    }

    const cache = createReferenceFaceGridCache({
      filePath: cachePath,
      ttlMs: 1_000,
      now: () => now,
    })

    const initial = await fetchReferenceFaceGrid(fetcher, url, { cache, extract })
    expect(initial).toEqual(makeGrid(10))
    expect(extractCount).toBe(1)

    now += 2_000
    mode = "not-modified"
    const revalidated = await fetchReferenceFaceGrid(fetcher, url, { cache, extract })
    expect(lastHeaders?.["If-None-Match"]).toBe('"v1"')
    expect(lastHeaders?.["If-Modified-Since"]).toBe("Mon, 01 Jan 2026 00:00:00 GMT")
    expect(revalidated).toEqual(makeGrid(10))
    expect(extractCount).toBe(1)

    now += 2_000
    mode = "same-body"
    const deduped = await fetchReferenceFaceGrid(fetcher, url, { cache, extract })
    expect(deduped).toEqual(makeGrid(10))
    expect(extractCount).toBe(1)

    now += 2_000
    mode = "updated"
    const updated = await fetchReferenceFaceGrid(fetcher, url, { cache, extract })
    expect(updated).toEqual(makeGrid(20))
    expect(extractCount).toBe(2)

    now += 2_000
    mode = "not-modified"
    await fetchReferenceFaceGrid(fetcher, url, { cache, extract })
    expect(lastHeaders?.["If-None-Match"]).toBe('"v2"')
    expect(lastHeaders?.["If-Modified-Since"]).toBeUndefined()
  })

  it("never caches missing or blank images and reuses last good reference on transient failure", async () => {
    const cachePath = join(tempDir, "face-grids.json.gz")
    const missingUrl = "https://tcgplayer-cdn.tcgplayer.com/product/3001_in_400x400.jpg"
    const blankUrl = "https://tcgplayer-cdn.tcgplayer.com/product/3002_in_400x400.jpg"
    const flakyUrl = "https://tcgplayer-cdn.tcgplayer.com/product/3003_in_400x400.jpg"
    let now = 1_000
    let flakyMode: "ok" | "503" | "throw" | "404" = "ok"

    const fetcher: Fetch = async (url) => {
      if (url === missingUrl) return mockResponse(404)
      if (url === blankUrl) return mockResponse(200, Buffer.alloc(GRID_CELLS, 255))
      if (flakyMode === "ok") return mockResponse(200, makeImageBuffer(5), { etag: '"ok"' })
      if (flakyMode === "503") return mockResponse(503)
      if (flakyMode === "404") return mockResponse(404)
      throw new Error("network timeout")
    }

    const cache = createReferenceFaceGridCache({
      filePath: cachePath,
      ttlMs: 1_000,
      now: () => now,
    })

    expect(
      await fetchReferenceFaceGrid(fetcher, missingUrl, { cache, extract: extractFromFakeBuffer }),
    ).toBeUndefined()
    expect(
      await fetchReferenceFaceGrid(fetcher, blankUrl, { cache, extract: extractFromFakeBuffer }),
    ).toBeUndefined()
    expect(cache.size).toBe(0)

    const good = await fetchReferenceFaceGrid(fetcher, flakyUrl, {
      cache,
      extract: extractFromFakeBuffer,
    })
    expect(good).toEqual(makeGrid(5))
    expect(cache.size).toBe(1)

    now += 2_000
    flakyMode = "503"
    expect(
      await fetchReferenceFaceGrid(fetcher, flakyUrl, { cache, extract: extractFromFakeBuffer }),
    ).toEqual(makeGrid(5))

    now += 2_000
    flakyMode = "throw"
    expect(
      await fetchReferenceFaceGrid(fetcher, flakyUrl, { cache, extract: extractFromFakeBuffer }),
    ).toEqual(makeGrid(5))
    expect(cache.getStats().staleReused).toBe(2)

    now += 2_000
    flakyMode = "404"
    expect(
      await fetchReferenceFaceGrid(fetcher, flakyUrl, { cache, extract: extractFromFakeBuffer }),
    ).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  it("invalidates cache on extraction revision mismatch or corrupt cache file", async () => {
    const cachePath = join(tempDir, "face-grids.json.gz")
    const url = "https://tcgplayer-cdn.tcgplayer.com/product/4001_in_400x400.jpg"
    let fetches = 0
    const fetcher: Fetch = async () => {
      fetches += 1
      return mockResponse(200, makeImageBuffer(3))
    }

    const oldCache = createReferenceFaceGridCache({
      filePath: cachePath,
      revision: `${REFERENCE_FACE_GRID_REVISION}-old`,
    })
    await fetchReferenceFaceGrid(fetcher, url, { cache: oldCache, extract: extractFromFakeBuffer })
    oldCache.flush()
    expect(fetches).toBe(1)

    const newCache = createReferenceFaceGridCache({ filePath: cachePath })
    expect(newCache.size).toBe(0)
    await fetchReferenceFaceGrid(fetcher, url, { cache: newCache, extract: extractFromFakeBuffer })
    expect(fetches).toBe(2)

    writeFileSync(cachePath, Buffer.from("not-valid-gzip-or-json"))
    const recoveredCache = createReferenceFaceGridCache({ filePath: cachePath })
    expect(recoveredCache.size).toBe(0)
  })

  it("recomputes group descriptors when group membership changes while reusing cached grids", async () => {
    const cachePath = join(tempDir, "face-grids.json.gz")
    const urlA = "https://tcgplayer-cdn.tcgplayer.com/product/5001_in_400x400.jpg"
    const urlB = "https://tcgplayer-cdn.tcgplayer.com/product/5002_in_400x400.jpg"
    const urlC = "https://tcgplayer-cdn.tcgplayer.com/product/5003_in_400x400.jpg"
    const fetchedUrls: string[] = []
    const fetcher: Fetch = async (url) => {
      fetchedUrls.push(url)
      const seed = url === urlA ? 1 : url === urlB ? 2 : 9
      return mockResponse(200, makeImageBuffer(seed))
    }

    const cache = createReferenceFaceGridCache({ filePath: cachePath })
    const readFaceGrid = (url: string) =>
      fetchReferenceFaceGrid(fetcher, url, { cache, extract: extractFromFakeBuffer })

    const twoCardRows = [
      makePokemonRow("sv01-1", "Pikachu", "1", urlA, ""),
      makePokemonRow("sv01-1-holo", "Pikachu", "1", urlB, "Poke Ball Pattern"),
    ]
    await attachPokemonFaceSignatures(twoCardRows, fetcher, { readFaceGrid })
    expect(fetchedUrls).toEqual([urlA, urlB])
    expect(twoCardRows[0]?.[12]).toBeTruthy()
    expect(twoCardRows[1]?.[12]).toBeTruthy()

    const threeCardWarm = [
      makePokemonRow("sv01-1", "Pikachu", "1", urlA, ""),
      makePokemonRow("sv01-1-holo", "Pikachu", "1", urlB, "Poke Ball Pattern"),
      makePokemonRow("sv01-1-master", "Pikachu", "1", urlC, "Master Ball Pattern"),
    ]
    await attachPokemonFaceSignatures(threeCardWarm, fetcher, { readFaceGrid })
    expect(fetchedUrls).toEqual([urlA, urlB, urlC])

    const threeCardCold = [
      makePokemonRow("sv01-1", "Pikachu", "1", urlA, ""),
      makePokemonRow("sv01-1-holo", "Pikachu", "1", urlB, "Poke Ball Pattern"),
      makePokemonRow("sv01-1-master", "Pikachu", "1", urlC, "Master Ball Pattern"),
    ]
    const coldCache = createReferenceFaceGridCache()
    await attachPokemonFaceSignatures(threeCardCold, fetcher, {
      readFaceGrid: (url) =>
        fetchReferenceFaceGrid(fetcher, url, { cache: coldCache, extract: extractFromFakeBuffer }),
    })

    expect(threeCardWarm.map((row) => row[12])).toEqual(threeCardCold.map((row) => row[12]))
  })

  it("uses REFERENCE_FACE_GRID_CACHE_PATH automatically when configured via env", async () => {
    const cachePath = join(tempDir, "env-face-grids.json.gz")
    process.env.REFERENCE_FACE_GRID_CACHE_PATH = cachePath
    const url = "https://tcgplayer-cdn.tcgplayer.com/product/6001_in_400x400.jpg"
    let fetches = 0
    const fetcher: Fetch = async () => {
      fetches += 1
      return mockResponse(200, makeImageBuffer(11))
    }

    const first = await fetchReferenceFaceGrid(fetcher, url, { extract: extractFromFakeBuffer })
    expect(first).toEqual(makeGrid(11))
    expect(flushDefaultReferenceFaceGridCache()).toBe(true)
    expect(fetches).toBe(1)

    resetDefaultReferenceFaceGridCache()
    const second = await fetchReferenceFaceGrid(fetcher, url, { extract: extractFromFakeBuffer })
    expect(second).toEqual(makeGrid(11))
    expect(fetches).toBe(1)
  })
})
