import { createHash } from "node:crypto"
import { gzipSync } from "node:zlib"

import {
  type MtgPricesPack,
  type MtgPrintingsPack,
  pricesPackPath,
  printingsPackPath,
} from "../../../convex/lib/cardPricing"
import {
  type CatalogManifest,
  catalogManifestPath,
  type CatalogPackKind,
  catalogPackPath,
} from "../../../convex/lib/catalogManifest"
import { objectRecord } from "../../../convex/lib/scryfall"

export const TCGCSV_BASE_URL = "https://tcgcsv.com/tcgplayer"
export const SCRYVE_USER_AGENT = "Scryve/1.0 (https://scryve.app)"

export interface TcgcsvGroup {
  groupId: number
  name: string
  abbreviation?: string
}

export interface TcgcsvExtendedData {
  name: string
  value: string
}

export interface TcgcsvProduct {
  productId: number
  name: string
  cleanName?: string
  imageUrl?: string
  groupId: number
  extendedData: TcgcsvExtendedData[]
}

export interface TcgcsvPrice {
  productId: number
  subTypeName: string
  lowPrice?: number
  midPrice?: number
  highPrice?: number
  marketPrice?: number
  directLowPrice?: number
}

export type Fetch = typeof fetch

const DEFAULT_RETRIES = 3

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function fetchJsonWithRetry(
  url: string,
  fetcher: Fetch = fetch,
  retries = DEFAULT_RETRIES,
): Promise<unknown> {
  let attempt = 0
  while (true) {
    attempt += 1
    try {
      const response = await fetcher(url, {
        headers: { "User-Agent": SCRYVE_USER_AGENT, "Accept": "application/json" },
        signal: AbortSignal.timeout(45_000),
      })
      if (response.status === 404) return undefined
      if (!response.ok) {
        const message = `Request to ${url} failed with status ${response.status}`
        if ((response.status === 429 || response.status >= 500) && attempt <= retries) {
          await sleep(400 * 2 ** (attempt - 1))
          continue
        }
        throw new Error(message)
      }
      return (await response.json()) as unknown
    } catch (error) {
      if (attempt > retries) throw error
      await sleep(400 * 2 ** (attempt - 1))
    }
  }
}

export async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex
        nextIndex += 1
        if (index >= items.length) return
        results[index] = await fn(items[index], index)
      }
    }),
  )
  return results
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

export function extendedDataValue(product: TcgcsvProduct, key: string): string | undefined {
  const lower = key.toLowerCase()
  return product.extendedData.find((entry) => entry.name.toLowerCase() === lower)?.value
}

export async function fetchTcgcsvGroups(
  categoryId: number,
  fetcher: Fetch = fetch,
): Promise<TcgcsvGroup[]> {
  const payload = objectRecord(
    await fetchJsonWithRetry(`${TCGCSV_BASE_URL}/${categoryId}/groups`, fetcher),
  )
  const results = Array.isArray(payload?.results) ? payload.results : []
  const groups: TcgcsvGroup[] = []
  for (const raw of results) {
    const record = objectRecord(raw)
    const groupId = finiteNumber(record?.groupId)
    const name = stringValue(record?.name)
    if (groupId === undefined || !name) continue
    const abbreviation = stringValue(record?.abbreviation)
    groups.push({ groupId, name, ...(abbreviation ? { abbreviation } : {}) })
  }
  return groups
}

export async function fetchTcgcsvGroupProducts(
  categoryId: number,
  groupId: number,
  fetcher: Fetch = fetch,
): Promise<TcgcsvProduct[]> {
  const payload = objectRecord(
    await fetchJsonWithRetry(`${TCGCSV_BASE_URL}/${categoryId}/${groupId}/products`, fetcher),
  )
  const results = Array.isArray(payload?.results) ? payload.results : []
  const products: TcgcsvProduct[] = []
  for (const raw of results) {
    const record = objectRecord(raw)
    const productId = finiteNumber(record?.productId)
    const name = stringValue(record?.name)
    if (productId === undefined || !name) continue
    const rawExt = Array.isArray(record?.extendedData) ? record.extendedData : []
    const extendedData: TcgcsvExtendedData[] = []
    for (const item of rawExt) {
      const entry = objectRecord(item)
      const extName = stringValue(entry?.name)
      const extValue = stringValue(entry?.value)
      if (extName && extValue) extendedData.push({ name: extName, value: extValue })
    }
    products.push({
      productId,
      name,
      cleanName: stringValue(record?.cleanName),
      imageUrl: stringValue(record?.imageUrl),
      groupId,
      extendedData,
    })
  }
  return products
}

export async function fetchTcgcsvGroupPrices(
  categoryId: number,
  groupId: number,
  fetcher: Fetch = fetch,
): Promise<TcgcsvPrice[]> {
  const payload = objectRecord(
    await fetchJsonWithRetry(`${TCGCSV_BASE_URL}/${categoryId}/${groupId}/prices`, fetcher),
  )
  const results = Array.isArray(payload?.results) ? payload.results : []
  const prices: TcgcsvPrice[] = []
  for (const raw of results) {
    const record = objectRecord(raw)
    const productId = finiteNumber(record?.productId)
    const subTypeName = stringValue(record?.subTypeName)
    if (productId === undefined || !subTypeName) continue
    prices.push({
      productId,
      subTypeName,
      lowPrice: finiteNumber(record?.lowPrice),
      midPrice: finiteNumber(record?.midPrice),
      highPrice: finiteNumber(record?.highPrice),
      marketPrice: finiteNumber(record?.marketPrice),
      directLowPrice: finiteNumber(record?.directLowPrice),
    })
  }
  return prices
}

async function putDatasetPack(
  fetcher: Fetch,
  origin: string,
  token: string,
  path: string,
  gzip: Uint8Array,
) {
  return await fetcher(`${origin}${path}`, {
    method: "PUT",
    headers: {
      "authorization": `Bearer ${token}`,
      "content-type": "application/gzip",
      "user-agent": "Scryve pricing sync/1.0",
    },
    body: gzip,
    signal: AbortSignal.timeout(120_000),
  })
}

export async function uploadDatasetPack(
  fetcher: Fetch,
  origin: string,
  token: string,
  path: string,
  gzip: Uint8Array,
) {
  const response = await putDatasetPack(fetcher, origin, token, path, gzip)
  if (!response.ok) throw new Error(`Mirror returned status ${response.status} for ${path}`)
}

export function catalogPackId(pack: object, timestampKeys: readonly string[]): string {
  const content = Object.fromEntries(
    Object.entries(pack).filter(([key]) => !timestampKeys.includes(key)),
  )
  return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 32)
}

type BuiltPacks = {
  printings: { pack: MtgPrintingsPack; gzip: Uint8Array }
  prices: { pack: MtgPricesPack; gzip: Uint8Array }
}

export async function publishCatalogPacks(
  fetcher: Fetch,
  origin: string,
  token: string,
  game: string,
  packs: BuiltPacks,
  options?: { legacy?: boolean },
): Promise<
  | { status: "unsupported" }
  | { status: "published"; manifest: CatalogManifest; uploaded: CatalogPackKind[] }
> {
  if (options?.legacy !== false) {
    await uploadDatasetPack(fetcher, origin, token, printingsPackPath(game), packs.printings.gzip)
    await uploadDatasetPack(fetcher, origin, token, pricesPackPath(game), packs.prices.gzip)
  }

  const manifest: CatalogManifest = {
    printings: catalogPackId(packs.printings.pack, ["version"]),
    prices: catalogPackId(packs.prices.pack, ["version", "asOf"]),
    pricesAsOf: packs.prices.pack.asOf,
  }
  const uploaded: CatalogPackKind[] = []
  for (const kind of ["printings", "prices"] as const) {
    const path = catalogPackPath(game, kind, manifest[kind])
    const stored = await fetcher(`${origin}${path}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(30_000),
    })
    if (stored.ok) continue
    if (stored.status !== 404)
      throw new Error(`Mirror returned status ${stored.status} for ${path}`)
    const response = await putDatasetPack(fetcher, origin, token, path, packs[kind].gzip)
    if (response.status === 404) return { status: "unsupported" }
    if (!response.ok) throw new Error(`Mirror returned status ${response.status} for ${path}`)
    uploaded.push(kind)
  }
  const manifestGzip = gzipSync(JSON.stringify(manifest))
  await uploadDatasetPack(fetcher, origin, token, catalogManifestPath(game), manifestGzip)
  return { status: "published", manifest, uploaded }
}
