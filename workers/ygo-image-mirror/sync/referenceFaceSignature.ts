import { REFERENCE_HEIGHT, REFERENCE_WIDTH, referenceGrayscale } from "./referenceArtHash"
import {
  ReferenceImageCache,
  type ReferenceCacheCodec,
  type ReferenceImageCacheOptions,
} from "./referenceImageCache"
import type { Fetch } from "./tcgcsv"
import {
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
  faceGridFromLuma,
} from "../../../src/features/decks/faceSignature"

const REFERENCE_FACE_GRID_CELLS = FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS

export const REFERENCE_FACE_GRID_REVISION = `face-grid-v1:${REFERENCE_WIDTH}x${REFERENCE_HEIGHT}:${FACE_SIGNATURE_COLS}x${FACE_SIGNATURE_ROWS}`

export function isUsableFaceGrid(grid: readonly number[] | undefined): grid is number[] {
  if (!grid || grid.length !== REFERENCE_FACE_GRID_CELLS) return false
  const first = grid[0]
  if (first === undefined) return false
  let varies = false
  for (let i = 0; i < grid.length; i += 1) {
    const value = grid[i]
    if (value === undefined || !Number.isInteger(value) || value < 0 || value > 255) return false
    if (value !== first) varies = true
  }
  return varies
}

export const faceGridCodec: ReferenceCacheCodec<number[]> = {
  encode(grid: number[]): string {
    return Buffer.from(Uint8Array.from(grid)).toString("base64")
  },
  decode(encoded: string): number[] | undefined {
    const bytes = Buffer.from(encoded, "base64")
    if (bytes.length !== REFERENCE_FACE_GRID_CELLS) return undefined
    const grid = Array.from(bytes)
    return isUsableFaceGrid(grid) ? grid : undefined
  },
}

export function referenceFaceGrid(image: Buffer): number[] {
  const grayscale = referenceGrayscale(image)
  return faceGridFromLuma(
    REFERENCE_WIDTH,
    REFERENCE_HEIGHT,
    (x, y) => grayscale[y * REFERENCE_WIDTH + x],
  )
}

export function createReferenceFaceGridCache(
  options: Omit<ReferenceImageCacheOptions<number[]>, "revision" | "codec"> & {
    revision?: string
  } = {},
): ReferenceImageCache<number[]> {
  return new ReferenceImageCache<number[]>({
    ...options,
    revision: options.revision ?? REFERENCE_FACE_GRID_REVISION,
    codec: faceGridCodec,
  })
}

let defaultCache: { key: string; cache: ReferenceImageCache<number[]> } | undefined
let exitHookRegistered = false

function parseCacheTtlMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function getDefaultReferenceFaceGridCache(): ReferenceImageCache<number[]> | undefined {
  const filePath = process.env.REFERENCE_FACE_GRID_CACHE_PATH?.trim()
  if (!filePath) return undefined
  const ttlMs = parseCacheTtlMs(process.env.REFERENCE_FACE_GRID_CACHE_TTL_MS)
  const key = `${filePath}\u0000${ttlMs ?? ""}`
  if (defaultCache && defaultCache.key === key) return defaultCache.cache
  if (defaultCache) defaultCache.cache.flush()
  const cache = createReferenceFaceGridCache({ filePath, ttlMs })
  defaultCache = { key, cache }
  if (!exitHookRegistered) {
    exitHookRegistered = true
    const flushOnExit = () => {
      try {
        defaultCache?.cache.flush()
      } catch {
        return
      }
    }
    process.on("beforeExit", flushOnExit)
    process.on("exit", flushOnExit)
  }
  return cache
}

export function flushDefaultReferenceFaceGridCache(): boolean {
  return defaultCache?.cache.flush() ?? false
}

export function resetDefaultReferenceFaceGridCache(): void {
  defaultCache = undefined
}

export type FetchReferenceFaceGridOptions = {
  cache?: ReferenceImageCache<number[]>
  extract?: (image: Buffer) => number[] | undefined
}

export async function fetchReferenceFaceGrid(
  fetcher: Fetch,
  imageUrl: string,
  options?: FetchReferenceFaceGridOptions,
): Promise<number[] | undefined> {
  const extractRaw = options?.extract ?? referenceFaceGrid
  const extractUsable = (image: Buffer): number[] | undefined => {
    const grid = extractRaw(image)
    return isUsableFaceGrid(grid) ? grid : undefined
  }
  const cache = options?.cache ?? getDefaultReferenceFaceGridCache()
  if (cache) {
    return cache.getOrFetch(imageUrl, fetcher, extractUsable)
  }
  try {
    const response = await fetcher(imageUrl, {
      headers: { "User-Agent": "Scryve/1.0 (https://scryve.app)" },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return extractRaw(Buffer.from(await response.arrayBuffer()))
  } catch {
    return undefined
  }
  return undefined
}
