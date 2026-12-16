import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { buildOnePiecePrintingsAndPrices } from "./onePiecePrintingsAndPrices"
import { fetchReferenceArtHash } from "./referenceArtHash"
import { ONE_PIECE_ART_BAND } from "../../../src/features/decks/cardScan"

async function main() {
  const game = process.argv[2] ?? "onepiece"
  if (game !== "onepiece") throw new Error(`No local builder for ${game}`)
  const dir = process.argv[3] ?? ".replay-catalog/onepiece"
  mkdirSync(dir, { recursive: true })
  const { printingsPack, pricesPack } = await buildOnePiecePrintingsAndPrices(
    globalThis.fetch,
    undefined,
    (url) => fetchReferenceArtHash(globalThis.fetch, url, ONE_PIECE_ART_BAND),
  )
  writeFileSync(join(dir, "printings.json"), gzipSync(JSON.stringify(printingsPack), { level: 9 }))
  writeFileSync(join(dir, "prices.json"), gzipSync(JSON.stringify(pricesPack), { level: 9 }))
  console.log(
    JSON.stringify({
      dir,
      printings: printingsPack.rows.length,
      prices: Object.keys(pricesPack.prices).length,
    }),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
