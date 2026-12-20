import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { fetchReferenceArtHash } from "./referenceArtHash"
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
import { ART_HASH_MATCH_DISTANCE, artHashDistance } from "../../../src/features/decks/artHash"
import { CODE_CARD_ART_BAND } from "../../../src/features/decks/cardScan"

import { mirrorOrigin } from "./index"

const TCGCSV_ONE_PIECE_CATEGORY_ID = 68
const CONCURRENCY = 8
export const ART_HASH_AMBIGUITY_DISTANCE = Math.floor(ART_HASH_MATCH_DISTANCE / 2)
export const MIN_PRINTINGS = 1_500
export const MIN_PRICES = 1_000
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

function printedName(name: string, code: string): string {
  const withoutCode = name.replace(
    new RegExp(`\\s+-\\s+${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$|\\[|\\()`, "i"),
    " ",
  )
  const stripped = withoutCode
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

export function canonicalArtHashes(
  hashes: readonly (string | undefined)[],
): (string | undefined)[] {
  const parent = hashes.map((_, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    while (parent[index] !== index) {
      const next = parent[index]
      parent[index] = root
      index = next
    }
    return root
  }
  const join = (left: number, right: number) => {
    const leftRoot = find(left)
    const rightRoot = find(right)
    if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot
  }
  for (let left = 0; left < hashes.length; left += 1) {
    for (let right = left + 1; right < hashes.length; right += 1) {
      const distance = artHashDistance(hashes[left] ?? "", hashes[right] ?? "")
      if (distance !== undefined && distance <= ART_HASH_AMBIGUITY_DISTANCE) join(left, right)
    }
  }
  const groups = new Map<number, number[]>()
  for (let index = 0; index < hashes.length; index += 1) {
    if (!hashes[index]) continue
    const root = find(index)
    groups.set(root, [...(groups.get(root) ?? []), index])
  }
  const result = [...hashes]
  for (const members of groups.values()) {
    if (members.length < 2) continue
    let representative = hashes[members[0]]
    let bestMax = Number.POSITIVE_INFINITY
    let bestTotal = Number.POSITIVE_INFINITY
    for (const candidateIndex of members) {
      const candidate = hashes[candidateIndex]
      if (!candidate) continue
      let total = 0
      let max = 0
      let valid = true
      for (const otherIndex of members) {
        const distance = artHashDistance(candidate, hashes[otherIndex] ?? "")
        if (distance === undefined) {
          valid = false
          break
        }
        total += distance
        max = Math.max(max, distance)
      }
      if (
        valid &&
        (max < bestMax ||
          (max === bestMax &&
            (total < bestTotal || (total === bestTotal && candidate < (representative ?? "")))))
      ) {
        bestMax = max
        bestTotal = total
        representative = candidate
      }
    }
    for (const index of members) result[index] = representative
  }
  return result
}

function summarizePrices(rows: readonly TcgcsvPrice[]): {
  normalCents?: number
  foilCents?: number
  finishes: string[]
} {
  let normalCents: number | undefined
  let foilCents: number | undefined
  let sawNormal = false
  let sawFoil = false
  for (const row of rows) {
    const cents = priceCents(row)
    if (row.subTypeName.toLowerCase().includes("foil")) {
      foilCents = cents
      sawFoil = true
    } else {
      normalCents = cents
      sawNormal = true
    }
  }
  const finishes = [...(sawNormal ? ["nonfoil"] : []), ...(sawFoil ? ["foil"] : [])]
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
      if (hashes.some((hash) => !hash)) return
      const canonical = canonicalArtHashes(hashes)
      related.forEach((row, i) => {
        row[10] ??= ""
        row[11] = canonical[i] || undefined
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
      name: printedName(product.name, code.collectorNumber),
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
    (url) => fetchReferenceArtHash(fetcher, url, CODE_CARD_ART_BAND),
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
