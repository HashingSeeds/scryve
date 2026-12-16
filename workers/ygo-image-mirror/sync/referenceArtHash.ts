import { execFileSync } from "node:child_process"

import { artHashFromLuma } from "../../../src/features/decks/artHash"
import type { CardScanOcrBand } from "../../../src/features/decks/cardScan"

const WIDTH = 252
const HEIGHT = 352

export function referenceArtHash(image: Buffer, band: CardScanOcrBand) {
  const grayscale = execFileSync(
    "convert",
    ["-", "-resize", `${WIDTH}x${HEIGHT}!`, "-colorspace", "gray", "-depth", "8", "gray:-"],
    { input: image, stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 },
  )
  if (grayscale.length !== WIDTH * HEIGHT) throw new Error("Expected one reference card image")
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
