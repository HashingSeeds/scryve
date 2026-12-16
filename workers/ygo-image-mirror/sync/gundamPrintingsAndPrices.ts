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
import { GUNDAM_TCGPLAYER_CATEGORY_ID } from "../../../src/features/collection/systemCapabilities"
import { GUNDAM_ART_BAND } from "../../../src/features/decks/cardScan"

import { mirrorOrigin } from "./index"

const CONCURRENCY = 8
const MIN_PRINTINGS = 1_500
const MIN_PRICES = 1_000
const GUNDAM_PRINTINGS_PATH = printingsPackPath("gundam")
const GUNDAM_PRICES_PATH = pricesPackPath("gundam")
const PRINTING_TAG = /^(?:(?:LR|C|U|R)\+{0,2}|SP|Link Rare)$/
const PROMO_TAG =
  /\b(?:event|pack|promo|kit|challenge|championship|champion|collection|accessory set|card case set|finalist|winner|place)\b/i
const RARITY_BY_MARK: Readonly<Record<string, string>> = {
  "Legend Rare": "mythic",
  "LR": "mythic",
  "C": "common",
  "U": "uncommon",
  "R": "rare",
  "Promo": "special",
}

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

function printingName(productName: string, code: string, setName: string) {
  const tags: string[] = []
  const isToken = code.startsWith("T-")
  const name = (isToken ? productName.replace(/\s+Token(?=\s*(?:\(|$))/, "") : productName)
    .replace(/\s*\(([^)]+)\)/g, (parenthetical: string, tag: string) => {
      if (tag === code) return ""
      if (
        PRINTING_TAG.test(tag) ||
        PROMO_TAG.test(tag) ||
        /^(?:R|EX[BR])P-/.test(code) ||
        (isToken && /^(?:Left|Right) Hand$/.test(tag))
      ) {
        tags.push(tag)
        return ""
      }
      return parenthetical
    })
    .trim()
  if (setName === "Edition Beta") tags.push(setName)
  return { name, variant: tags.join(" ") }
}

export async function buildGundamPrintingsAndPrices(
  fetcher: Fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
  readArtHash?: (imageUrl: string) => Promise<string | undefined>,
): Promise<{ printingsPack: MtgPrintingsPack; pricesPack: MtgPricesPack }> {
  const category = GUNDAM_TCGPLAYER_CATEGORY_ID
  const groups = await fetchTcgcsvGroups(category, fetcher)
  const datasets = await mapConcurrent(groups, CONCURRENCY, async (group) => {
    const [products, prices] = await Promise.all([
      fetchTcgcsvGroupProducts(category, group.groupId, fetcher),
      fetchTcgcsvGroupPrices(category, group.groupId, fetcher),
    ])
    return { group, products, prices }
  })

  const sets: Record<string, string> = {}
  const rows: MtgPrintingTuple[] = []
  const prices: Record<string, MtgPriceTuple> = {}
  const byCode = new Map<string, MtgPrintingTuple[]>()
  const seen = new Set<number>()
  for (const { group, products, prices: groupPrices } of datasets) {
    const finishesByProduct = new Map<number, Set<string>>()
    const pricesByProduct = new Map<number, [normal?: number, foil?: number]>()
    for (const row of groupPrices) {
      if (row.subTypeName !== "Normal" && row.subTypeName !== "Holofoil") continue
      const finishes = finishesByProduct.get(row.productId) ?? new Set<string>()
      finishes.add(row.subTypeName === "Normal" ? "nonfoil" : "foil")
      finishesByProduct.set(row.productId, finishes)
      const cents =
        parsePriceCents(row.marketPrice) ??
        parsePriceCents(row.midPrice) ??
        parsePriceCents(row.lowPrice)
      const tuple = pricesByProduct.get(row.productId) ?? [undefined, undefined]
      if (cents && cents > 0) tuple[row.subTypeName === "Normal" ? 0 : 1] = cents
      pricesByProduct.set(row.productId, tuple)
    }
    for (const product of products) {
      const code = extendedDataValue(product, "Number")?.toUpperCase()
      const prefix = code?.match(/^([A-Z]{1,4}\d{0,2})-\d{3}$/)?.[1]
      if (!code || !prefix || seen.has(product.productId)) continue
      seen.add(product.productId)
      const setCode = prefix.toLowerCase()
      if (group.abbreviation === prefix || !sets[setCode]) sets[setCode] = group.name
      const { name, variant } = printingName(product.name, code, group.name)
      const rarity = extendedDataValue(product, "Rarity")?.replace(/\++$/, "")
      const priceTuple = pricesByProduct.get(product.productId) ?? []
      const finishes = finishesByProduct.get(product.productId)
      const printingId = `tcg:${product.productId}`
      const row: MtgPrintingTuple = [
        printingId,
        code,
        name,
        setCode,
        code,
        encodeRarity(rarity && (RARITY_BY_MARK[rarity] ?? rarity)),
        encodeFinishes(finishes ? [...finishes] : ["nonfoil"]),
        product.productId,
        product.imageUrl ?? "",
        "",
      ]
      if (variant) row.push(variant)
      rows.push(row)
      const related = byCode.get(code) ?? []
      related.push(row)
      byCode.set(code, related)
      const price = trimPriceTuple(priceTuple)
      if (price) prices[printingId] = price
    }
  }
  rows.sort((left, right) => left[0].localeCompare(right[0]))

  let hashedPrintings = 0
  if (readArtHash) {
    const siblings = [...byCode.values()].filter(
      (related) => related.length > 1 && related.every((row) => row[8]),
    )
    await mapConcurrent(siblings, CONCURRENCY, async (related) => {
      const hashes: (string | undefined)[] = []
      for (const row of related) hashes.push(await readArtHash(row[8]))
      if (hashes.some((hash) => !hash)) return
      related.forEach((row, i) => {
        row[10] ??= ""
        row[11] = hashes[i]
      })
      hashedPrintings += related.length
    })
  }

  report({
    event: "gundam_catalog_built",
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

export async function syncGundamPrintingsAndPrices(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_PRINTINGS
  const minPrices = options.minPrices ?? MIN_PRICES
  const { printingsPack, pricesPack } = await buildGundamPrintingsAndPrices(
    fetcher,
    report,
    (url) => fetchReferenceArtHash(fetcher, url, GUNDAM_ART_BAND),
  )
  const printingsGzip = gzipSync(JSON.stringify(printingsPack), { level: 9 })
  const pricesGzip = gzipSync(JSON.stringify(pricesPack), { level: 9 })
  const result = {
    version: printingsPack.version,
    printings: printingsPack.rows.length,
    prices: Object.keys(pricesPack.prices).length,
    printingsGzipBytes: printingsGzip.byteLength,
    pricesGzipBytes: pricesGzip.byteLength,
  }
  report({ event: "gundam_pricing_packs_built", ...result })
  if (result.printings < minPrintings) {
    throw new Error(
      `Refusing to upload ${result.printings} Gundam printings; expected at least ${minPrintings}`,
    )
  }
  if (result.prices < minPrices) {
    throw new Error(
      `Refusing to upload ${result.prices} Gundam prices; expected at least ${minPrices}`,
    )
  }
  if (options.dryRun) return result
  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")
  await uploadDatasetPack(
    fetcher,
    origin,
    options.mirrorToken,
    GUNDAM_PRINTINGS_PATH,
    printingsGzip,
  )
  await uploadDatasetPack(fetcher, origin, options.mirrorToken, GUNDAM_PRICES_PATH, pricesGzip)
  report({ event: "gundam_pricing_packs_uploaded", ...result })
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void syncGundamPrintingsAndPrices({
    mirrorBaseUrl: process.env.YGO_MIRROR_BASE_URL ?? "",
    mirrorToken: process.env.YGO_MIRROR_TOKEN ?? "",
    dryRun: process.argv.includes("--dry-run"),
  }).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "sync_failed",
        error: error instanceof Error ? error.message : "Unknown error",
      }),
    )
    process.exitCode = 1
  })
}
