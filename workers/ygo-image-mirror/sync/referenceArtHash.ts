import { execFileSync } from "node:child_process"

import type { MtgPrintingTuple } from "../../../convex/lib/cardPricing"
import { artHashFromLuma } from "../../../src/features/decks/artHash"
import type { CardScanOcrBand } from "../../../src/features/decks/cardScan"

export const REFERENCE_WIDTH = 252
export const REFERENCE_HEIGHT = 352
const WIDTH = REFERENCE_WIDTH
const HEIGHT = REFERENCE_HEIGHT
// why: standard TCG thumbnails are ~0.72 aspect (200x279); wider square thumbnails (200x200) carry white pillarbox bars that otherwise skew every row of the art hash.
const MAX_UNPADDED_ASPECT = 0.82

function imageDimensions(image: Buffer): { width: number; height: number } | undefined {
  try {
    const out = execFileSync("identify", ["-ping", "-format", "%w %h\n", "-[0]"], {
      input: image,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 5_000,
    })
      .toString("utf8")
      .trim()
      .split(/\s+/)
    const width = Number(out[0])
    const height = Number(out[1])
    if (width > 0 && height > 0) return { width, height }
  } catch {
    return undefined
  }
  return undefined
}

export function referenceGrayscale(image: Buffer): Buffer {
  const dims = imageDimensions(image)
  const trimArgs =
    dims && dims.height > 0 && dims.width / dims.height > MAX_UNPADDED_ASPECT
      ? ["-fuzz", "5%", "-trim", "+repage"]
      : []
  const grayscale = execFileSync(
    "convert",
    [
      "-",
      ...trimArgs,
      "-resize",
      `${WIDTH}x${HEIGHT}!`,
      "-colorspace",
      "gray",
      "-depth",
      "8",
      "gray:-",
    ],
    { input: image, stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 },
  )
  if (grayscale.length !== WIDTH * HEIGHT) throw new Error("Expected one reference card image")
  return grayscale
}

export function referenceArtHash(image: Buffer, band: CardScanOcrBand) {
  const grayscale = referenceGrayscale(image)
  const top = Math.round(band.top * HEIGHT)
  const bottom = Math.round(band.bottom * HEIGHT)
  return artHashFromLuma(WIDTH, bottom - top, (x, y) => grayscale[(top + y) * WIDTH + x])
}

export async function fetchReferenceArtHash(
  fetcher: typeof fetch,
  imageUrl: string,
  band: CardScanOcrBand,
) {
  try {
    const response = await fetcher(imageUrl, { signal: AbortSignal.timeout(15_000) })
    if (response.ok) return referenceArtHash(Buffer.from(await response.arrayBuffer()), band)
  } catch {
    return undefined
  }
  return undefined
}

export function parallelArtCoverage(rows: readonly MtgPrintingTuple[]) {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row[4], (counts.get(row[4]) ?? 0) + 1)
  const parallels = rows.filter((row) => (counts.get(row[4]) ?? 0) > 1)
  const hashed = parallels.filter((row) => row[11]).length
  if (parallels.length && !hashed) {
    throw new Error(
      `No art hashes for ${parallels.length} parallel printings. Check ImageMagick convert and image access.`,
    )
  }
  return { parallelPrintings: parallels.length, hashedPrintings: hashed }
}
