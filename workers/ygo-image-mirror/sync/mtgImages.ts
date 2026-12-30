import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"

import { decodeMtgPrintingsPack, MTG_PRINTINGS_URL } from "../../../convex/lib/cardPricing"
import { SCRYFALL_HEADERS } from "../../../convex/lib/scryfall"
import { copiedScryfallImage } from "../../../convex/lib/scryfallImages"

type SyncOptions = {
  outDir: string
  copied: readonly string[]
  limit?: number
  fetch?: typeof fetch
}

const DOWNLOADS_AT_ONCE = 12

export async function downloadMtgImages(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const response = await fetcher(MTG_PRINTINGS_URL)
  if (!response.ok) throw new Error(`Printings pack returned status ${response.status}`)
  const { printings } = decodeMtgPrintingsPack(await response.json())

  const copied = new Set(options.copied)
  const missing = new Map<string, string>()
  for (const { imageUrl, smallImageUrl } of printings) {
    for (const url of [smallImageUrl, imageUrl]) {
      const image = url ? copiedScryfallImage(url) : undefined
      if (image && !copied.has(image.key)) missing.set(image.key, image.sourceUrl)
    }
  }

  const queue = [...missing].slice(0, options.limit)
  const selected = queue.length
  let failed = 0
  await Promise.all(
    Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        const [key, url] = next
        const path = join(options.outDir, key)
        try {
          const image = await fetcher(url, {
            headers: SCRYFALL_HEADERS,
            signal: AbortSignal.timeout(30_000),
          })
          if (!image.ok || image.headers.get("content-type") !== "image/webp")
            throw new Error(`Image returned status ${image.status}`)
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, new Uint8Array(await image.arrayBuffer()))
        } catch {
          await rm(path, { force: true })
          failed += 1
        }
      }
    }),
  )
  return { missing: missing.size, downloaded: selected - failed, failed }
}

async function main() {
  const [outDir, copiedPath, limit] = process.argv.slice(2)
  if (!outDir || !copiedPath) throw new Error("Usage: mtgImages.ts <out dir> <copied.json> [limit]")
  const totals = await downloadMtgImages({
    outDir,
    copied: JSON.parse(await readFile(copiedPath, "utf8")) as string[],
    ...(limit ? { limit: Number(limit) } : {}),
  })
  console.log(JSON.stringify(totals))
  if (totals.failed > totals.downloaded) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main()
