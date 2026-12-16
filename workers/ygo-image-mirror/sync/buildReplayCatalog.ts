import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { buildGundamPrintingsAndPrices } from "./gundamPrintingsAndPrices"
import {
  buildOnePiecePrintingsAndPrices,
  MIN_PRICES,
  MIN_PRINTINGS,
} from "./onePiecePrintingsAndPrices"
import { fetchReferenceArtHash } from "./referenceArtHash"
import { GUNDAM_ART_BAND, ONE_PIECE_ART_BAND } from "../../../src/features/decks/cardScan"

async function main() {
  const game = process.argv[2] ?? "onepiece"
  if (game !== "onepiece" && game !== "gundam") throw new Error(`No local builder for ${game}`)
  const dir = process.argv[3] ?? join(".replay-catalog", game)
  const build = game === "gundam" ? buildGundamPrintingsAndPrices : buildOnePiecePrintingsAndPrices
  mkdirSync(dir, { recursive: true })
  const band = game === "gundam" ? GUNDAM_ART_BAND : ONE_PIECE_ART_BAND
  const { printingsPack, pricesPack } = await build(globalThis.fetch, undefined, (url) =>
    fetchReferenceArtHash(globalThis.fetch, url, band),
  )
  if (printingsPack.rows.length < MIN_PRINTINGS) {
    throw new Error(
      `Refusing to write ${printingsPack.rows.length} ${game} printings; expected at least ${MIN_PRINTINGS}`,
    )
  }
  const priceCount = Object.keys(pricesPack.prices).length
  if (priceCount < MIN_PRICES) {
    throw new Error(`Refusing to write ${priceCount} ${game} prices; expected at least ${MIN_PRICES}`)
  }
  const counts = new Map<string, number>()
  for (const row of printingsPack.rows) counts.set(row[4], (counts.get(row[4]) ?? 0) + 1)
  const parallels = printingsPack.rows.filter((row) => (counts.get(row[4]) ?? 0) > 1)
  const hashed = parallels.filter((row) => row[11]).length
  if (parallels.length && !hashed) {
    throw new Error(
      `No art hashes for ${parallels.length} parallel printings. Check ImageMagick convert and image access.`,
    )
  }
  writeFileSync(join(dir, "printings.json"), gzipSync(JSON.stringify(printingsPack), { level: 9 }))
  writeFileSync(join(dir, "prices.json"), gzipSync(JSON.stringify(pricesPack), { level: 9 }))
  console.log(
    JSON.stringify({
      dir,
      printings: printingsPack.rows.length,
      parallelPrintings: parallels.length,
      hashedPrintings: hashed,
      prices: priceCount,
    }),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
