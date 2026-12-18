import { REFERENCE_HEIGHT, REFERENCE_WIDTH, referenceGrayscale } from "./referenceArtHash"
import type { Fetch } from "./tcgcsv"
import { faceGridFromLuma } from "../../../src/features/decks/faceSignature"

export function referenceFaceGrid(image: Buffer): number[] {
  const grayscale = referenceGrayscale(image)
  return faceGridFromLuma(
    REFERENCE_WIDTH,
    REFERENCE_HEIGHT,
    (x, y) => grayscale[y * REFERENCE_WIDTH + x],
  )
}

export async function fetchReferenceFaceGrid(
  fetcher: Fetch,
  imageUrl: string,
): Promise<number[] | undefined> {
  try {
    const response = await fetcher(imageUrl, {
      headers: { "User-Agent": "Scryve/1.0 (https://scryve.app)" },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return referenceFaceGrid(Buffer.from(await response.arrayBuffer()))
  } catch {
    return undefined
  }
  return undefined
}
