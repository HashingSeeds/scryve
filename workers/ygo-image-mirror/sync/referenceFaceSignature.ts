import { execFileSync } from "node:child_process"

import type { Fetch } from "./tcgcsv"
import {
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
  faceGridFromLuma,
} from "../../../src/features/decks/faceSignature"

const WIDTH = 252
const HEIGHT = 352

export function referenceFaceGrid(
  image: Buffer,
  cols = FACE_SIGNATURE_COLS,
  rows = FACE_SIGNATURE_ROWS,
): number[] {
  const grayscale = execFileSync(
    "convert",
    ["-", "-resize", `${WIDTH}x${HEIGHT}!`, "-colorspace", "gray", "-depth", "8", "gray:-"],
    { input: image, stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 },
  )
  if (grayscale.length !== WIDTH * HEIGHT) throw new Error("Expected one reference card image")
  return faceGridFromLuma(WIDTH, HEIGHT, (x, y) => grayscale[y * WIDTH + x], cols, rows)
}

export async function fetchReferenceFaceGrid(
  fetcher: Fetch,
  imageUrl: string,
): Promise<number[] | undefined> {
  try {
    // why: the 24x32 sampler needs card geometry, not print resolution, so TCGdex's smaller low.webp is enough.
    const fetchUrl = imageUrl.replace(
      /^(https:\/\/assets\.tcgdex\.net\/.+\/)high\.webp$/i,
      "$1low.webp",
    )
    const response = await fetcher(fetchUrl, {
      headers: { "User-Agent": "Scryve/1.0 (https://scryve.app)" },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return referenceFaceGrid(Buffer.from(await response.arrayBuffer()))
  } catch {
    return undefined
  }
  return undefined
}
