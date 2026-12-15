import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { referenceArtHash } from "./referenceArtHash"
import {
  extendedDataValue,
  fetchTcgcsvGroupPrices,
  fetchTcgcsvGroupProducts,
  fetchTcgcsvGroups,
  mapConcurrent,
  uploadDatasetPack,
  type Fetch,
  type TcgcsvPrice,
  type TcgcsvProduct,
} from "./tcgcsv"
import {
  encodeFinishes,
  encodeRarity,
  type MtgPricesPack,
  type MtgPriceTuple,
  type MtgPrintingsPack,
  type MtgPrintingTuple,
  parsePriceCents,
  pricesPackPath,
  printingsPackPath,
  trimPriceTuple,
} from "../../../convex/lib/cardPricing"
import { ONE_PIECE_ART_BAND } from "../../../src/features/decks/cardScan"

import { mirrorOrigin } from "./index"

const TCGCSV_ONE_PIECE_CATEGORY_ID = 68
const CONCURRENCY = 8
const MIN_PRINTINGS = 1_500
const MIN_PRICES = 1_000
const ONE_PIECE_PRINTINGS_PATH = printingsPackPath("onepiece")
const ONE_PIECE_PRICES_PATH = pricesPackPath("onepiece")

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

interface OnePieceCard {
  productId: number
  name: string
  variant?: string
  setCode: string
  collectorNumber: string
  setName: string
  rarity?: string
  imageUrl?: string
  normalCents?: number
  foilCents?: number
  finishes: string[]
}

function printedName(name: string): string {
  const stripped = name
    .replace(/\s*\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return stripped || name.trim()
}

function variantLabel(name: string): string | undefined {
  const tags = [...name.matchAll(/\(([^)]+)\)/g)]
    .map((match) => match[1]?.trim() ?? "")
    .filter((tag) => tag && !/^\d+$/.test(tag))
  return tags.length > 0 ? tags.join(" ") : undefined
}

function printingVariant(productName: string, groupName: string): string | undefined {
  const reprint = /revision|reprint/i.test(groupName) ? "Revision" : undefined
  const tags = [variantLabel(productName), reprint].filter((tag): tag is string => Boolean(tag))
  return tags.length > 0 ? tags.join(" ") : undefined
}

function cardCode(number: string): { setCode: string; collectorNumber: string } | undefined {
  const match = number
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{1,4}\d{0,2})-(\d{3})$/)
  if (!match) return undefined
  return { setCode: match[1].toLowerCase(), collectorNumber: `${match[1]}-${match[2]}` }
}

function priceCents(row: TcgcsvPrice | undefined): number | undefined {
  if (!row) return undefined
  return (
    parsePriceCents(row.marketPrice) ??
    parsePriceCents(row.midPrice) ??
    parsePriceCents(row.lowPrice)
  )
}

function summarizePrices(rows: readonly TcgcsvPrice[]): {
  normalCents?: number
  foilCents?: number
  finishes: string[]
} {
  let normalCents: number | undefined
  let foilCents: number | undefined
  for (const row of rows) {
    const cents = priceCents(row)
    if (row.subTypeName.toLowerCase().includes("foil")) foilCents = cents
    else normalCents = cents
  }
  const finishes = [
    ...(normalCents !== undefined && normalCents > 0 ? ["nonfoil"] : []),
    ...(foilCents !== undefined && foilCents > 0 ? ["foil"] : []),
  ]
  return {
    normalCents: normalCents && normalCents > 0 ? normalCents : undefined,
    foilCents: foilCents && foilCents > 0 ? foilCents : undefined,
    finishes: finishes.length > 0 ? finishes : ["nonfoil"],
  }
}

export async function buildOnePiecePrintingsAndPrices(
  fetcher: Fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
  readArtHash?: (imageUrl: string) => Promise<string | undefined>,
): Promise<{ printingsPack: MtgPrintingsPack; pricesPack: MtgPricesPack }> {
  const groups = await fetchTcgcsvGroups(TCGCSV_ONE_PIECE_CATEGORY_ID, fetcher)
  const cards = (
    await mapConcurrent(groups, CONCURRENCY, async (group) => {
      const [products, prices] = await Promise.all([
        fetchTcgcsvGroupProducts(TCGCSV_ONE_PIECE_CATEGORY_ID, group.groupId, fetcher),
        fetchTcgcsvGroupPrices(TCGCSV_ONE_PIECE_CATEGORY_ID, group.groupId, fetcher),
      ])
      const pricesByProduct = new Map<number, TcgcsvPrice[]>()
      for (const row of prices) {
        const list = pricesByProduct.get(row.productId) ?? []
        list.push(row)
        pricesByProduct.set(row.productId, list)
      }
      return products.flatMap((product) => cardsFromProduct(product, group.name, pricesByProduct))
    })
  ).flat()

  const sets: Record<string, string> = {}
  const rows: MtgPrintingTuple[] = []
  const prices: Record<string, MtgPriceTuple> = {}
  const seen = new Set<number>()
  for (const card of cards) {
    if (seen.has(card.productId)) continue
    seen.add(card.productId)
    // why: a reprint group shares the set code, and the original group's name is the one players know.
    if (
      !sets[card.setCode] ||
      (/revision|reprint/i.test(sets[card.setCode] ?? "") &&
        !/revision|reprint/i.test(card.setName))
    )
      sets[card.setCode] = card.setName
    const printingId = `tcg:${card.productId}`
    const row: MtgPrintingTuple = [
      printingId,
      card.collectorNumber,
      card.name,
      card.setCode,
      card.collectorNumber,
      encodeRarity(card.rarity),
      encodeFinishes(card.finishes),
      card.productId,
      card.imageUrl ?? "",
      "",
    ]
    if (card.variant) row.push(card.variant)
    rows.push(row)
    if (card.normalCents !== undefined || card.foilCents !== undefined) {
      const tuple = trimPriceTuple([card.normalCents, card.foilCents])
      if (tuple) prices[printingId] = tuple
    }
  }
  rows.sort((left, right) => left[0].localeCompare(right[0]))

  let hashedPrintings = 0
  if (readArtHash) {
    const byCode = new Map<string, MtgPrintingTuple[]>()
    for (const row of rows) {
      const related = byCode.get(row[4]) ?? []
      related.push(row)
      byCode.set(row[4], related)
    }
    const groupsWithParallels = [...byCode.values()].filter((related) => related.length > 1)
    await mapConcurrent(groupsWithParallels, CONCURRENCY, async (related) => {
      const hashes: (string | undefined)[] = []
      for (const row of related) hashes.push(row[8] ? await readArtHash(row[8]) : undefined)
      // why: a missing parallel image would let the closest available hash select the wrong printing.
      if (hashes.some((hash) => !hash)) return
      related.forEach((row, i) => {
        row[10] ??= ""
        row[11] = hashes[i] || undefined
      })
      hashedPrintings += related.length
    })
  }

  report({
    event: "onepiece_catalog_built",
    groups: groups.length,
    printings: rows.length,
    pricedPrintings: Object.keys(prices).length,
    hashedPrintings,
  })

  const version = new Date().toISOString()
  return {
    printingsPack: { version, sets, rows },
    pricesPack: { version, asOf: Date.now(), prices },
  }
}

function cardsFromProduct(
  product: TcgcsvProduct,
  setName: string,
  pricesByProduct: Map<number, TcgcsvPrice[]>,
): OnePieceCard[] {
  const number = extendedDataValue(product, "Number")
  const code = number ? cardCode(number) : undefined
  if (!code) return []
  const priced = summarizePrices(pricesByProduct.get(product.productId) ?? [])
  return [
    {
      productId: product.productId,
      name: printedName(product.name),
      variant: printingVariant(product.name, setName),
      setCode: code.setCode,
      collectorNumber: code.collectorNumber,
      setName,
      rarity: extendedDataValue(product, "Rarity"),
      imageUrl: product.imageUrl,
      normalCents: priced.normalCents,
      foilCents: priced.foilCents,
      finishes: priced.finishes,
    },
  ]
}

export async function syncOnePiecePrintingsAndPrices(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_PRINTINGS
  const minPrices = options.minPrices ?? MIN_PRICES
  const { printingsPack, pricesPack } = await buildOnePiecePrintingsAndPrices(
    fetcher,
    report,
    async (imageUrl) => {
      try {
        const response = await fetcher(imageUrl, { signal: AbortSignal.timeout(15_000) })
        if (response.ok) {
          return referenceArtHash(Buffer.from(await response.arrayBuffer()), ONE_PIECE_ART_BAND)
        }
      } catch {
        return undefined
      }
      return undefined
    },
  )
  const printingsJson = JSON.stringify(printingsPack)
  const pricesJson = JSON.stringify(pricesPack)
  const printingsGzip = gzipSync(printingsJson, { level: 9 })
  const pricesGzip = gzipSync(pricesJson, { level: 9 })
  const priceCount = Object.keys(pricesPack.prices).length
  const result = {
    version: printingsPack.version,
    printings: printingsPack.rows.length,
    prices: priceCount,
    printingsGzipBytes: printingsGzip.byteLength,
    pricesGzipBytes: pricesGzip.byteLength,
  }
  report({ event: "onepiece_pricing_packs_built", ...result })
  if (printingsPack.rows.length < minPrintings) {
    throw new Error(
      `Refusing to upload ${printingsPack.rows.length} One Piece printings; expected at least ${minPrintings}`,
    )
  }
  if (priceCount < minPrices) {
    throw new Error(
      `Refusing to upload ${priceCount} One Piece prices; expected at least ${minPrices}`,
    )
  }
  if (options.dryRun) return result
  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")
  await uploadDatasetPack(
    fetcher,
    origin,
    options.mirrorToken,
    ONE_PIECE_PRINTINGS_PATH,
    printingsGzip,
  )
  await uploadDatasetPack(fetcher, origin, options.mirrorToken, ONE_PIECE_PRICES_PATH, pricesGzip)
  report({ event: "onepiece_pricing_packs_uploaded", ...result })
  return result
}

async function main() {
  await syncOnePiecePrintingsAndPrices({
    mirrorBaseUrl: process.env.YGO_MIRROR_BASE_URL ?? "",
    mirrorToken: process.env.YGO_MIRROR_TOKEN ?? "",
    dryRun: process.argv.includes("--dry-run"),
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "sync_failed",
        error: error instanceof Error ? error.message : "Unknown error",
      }),
    )
    process.exitCode = 1
  })
}
