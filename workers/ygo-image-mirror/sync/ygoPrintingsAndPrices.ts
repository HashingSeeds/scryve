import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import {
  extendedDataValue,
  fetchJsonWithRetry,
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
  EXTRA_FINISH_PRICE_COLUMN,
  type MtgPricesPack,
  type MtgPriceTuple,
  type MtgPrintingsPack,
  type MtgPrintingTuple,
  parsePriceCents,
  pricesPackPath,
  printingsPackPath,
  trimPriceTuple,
} from "../../../convex/lib/cardPricing"
import { objectRecord } from "../../../convex/lib/scryfall"

import { mirrorOrigin } from "./index"

const YGOPRODECK_CARD_DATA_URL = "https://db.ygoprodeck.com/api/v7/cardinfo.php"
const YGO_IMAGE_BASE_URL = "https://ygo-images.scryve.sow.care/images/yugioh/cards"
const TCGCSV_YGO_CATEGORY_ID = 2
const CONCURRENCY = 16
const MIN_PRINTINGS = 25_000
const MIN_PRICES = 20_000
const YGO_PRINTINGS_PATH = printingsPackPath("ygo")
const YGO_PRICES_PATH = pricesPackPath("ygo")

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

interface YgoSetEntry {
  setName: string
  setCode: string
  setRarity: string
  setRarityCode?: string
}

interface YgoCard {
  id: string
  name: string
  imageId: string
  cardSets: YgoSetEntry[]
  tcgplayerFallbackCents?: number
  cardmarketCents?: number
}

interface IndexedYgoProduct {
  productId: number
  number: string
  rarity?: string
  unlimitedCents?: number
  firstEdCents?: number
  finishes: string[]
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function normalizeCode(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeRarity(value: string | undefined): string {
  if (!value) return ""
  return value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function setPrefix(setCode: string): string {
  const dash = setCode.indexOf("-")
  return (dash > 0 ? setCode.slice(0, dash) : setCode).toLowerCase()
}

function ygoMirroredImageUrl(imageId: string): string {
  return `${YGO_IMAGE_BASE_URL}/${encodeURIComponent(imageId)}.jpg`
}

async function fetchYgoCards(fetcher: Fetch): Promise<YgoCard[]> {
  const payload = objectRecord(await fetchJsonWithRetry(YGOPRODECK_CARD_DATA_URL, fetcher))
  const rawCards = Array.isArray(payload?.data) ? payload.data : []
  if (rawCards.length === 0) throw new Error("YGOPRODeck returned no cards")

  const cards: YgoCard[] = []
  for (const raw of rawCards) {
    const record = objectRecord(raw)
    const idNum = finiteNumber(record?.id)
    const name = stringValue(record?.name)
    if (idNum === undefined || !name) continue
    const id = String(idNum)
    const rawImages = Array.isArray(record?.card_images) ? record.card_images : []
    const firstImageId = finiteNumber(objectRecord(rawImages[0])?.id)
    const imageId = String(firstImageId ?? idNum)

    const rawSets = Array.isArray(record?.card_sets) ? record.card_sets : []
    const cardSets: YgoSetEntry[] = []
    for (const rawSet of rawSets) {
      const set = objectRecord(rawSet)
      const setCode = stringValue(set?.set_code)
      const setName = stringValue(set?.set_name)
      const setRarity = stringValue(set?.set_rarity) ?? ""
      if (!setCode || !setName) continue
      cardSets.push({
        setName,
        setCode,
        setRarity,
        setRarityCode: stringValue(set?.set_rarity_code),
      })
    }

    const rawPrices = Array.isArray(record?.card_prices) ? record.card_prices : []
    const firstPrice = objectRecord(rawPrices[0])
    const tcgFallback = parsePriceCents(firstPrice?.tcgplayer_price)
    const eurFallback = parsePriceCents(firstPrice?.cardmarket_price)

    cards.push({
      id,
      name,
      imageId,
      cardSets,
      ...(tcgFallback && tcgFallback > 0 ? { tcgplayerFallbackCents: tcgFallback } : {}),
      ...(eurFallback && eurFallback > 0 ? { cardmarketCents: eurFallback } : {}),
    })
  }
  return cards
}

function summarizeYgoProductPrices(rows: readonly TcgcsvPrice[]): {
  unlimitedCents?: number
  firstEdCents?: number
  finishes: string[]
} {
  let unlimitedCents: number | undefined
  let firstEdCents: number | undefined
  const finishes = new Set<string>()
  const pickMin = (current: number | undefined, candidate: number | undefined) => {
    if (candidate === undefined || candidate <= 0) return current
    return current === undefined ? candidate : Math.min(current, candidate)
  }

  for (const row of rows) {
    const cents =
      parsePriceCents(row.marketPrice) ??
      parsePriceCents(row.midPrice) ??
      parsePriceCents(row.lowPrice)
    const sub = row.subTypeName.toLowerCase()
    if (sub.includes("1st")) {
      finishes.add("first_ed")
      firstEdCents = pickMin(firstEdCents, cents)
    } else {
      finishes.add("nonfoil")
      unlimitedCents = pickMin(unlimitedCents, cents)
    }
  }
  return {
    unlimitedCents,
    firstEdCents,
    finishes: finishes.size > 0 ? [...finishes] : ["nonfoil"],
  }
}

async function fetchTcgcsvYgoIndex(fetcher: Fetch): Promise<{
  byCodeAndRarity: Map<string, IndexedYgoProduct>
  byCode: Map<string, IndexedYgoProduct[]>
  groupCount: number
}> {
  const groups = await fetchTcgcsvGroups(TCGCSV_YGO_CATEGORY_ID, fetcher)
  const byCodeAndRarity = new Map<string, IndexedYgoProduct>()
  const byCode = new Map<string, IndexedYgoProduct[]>()

  await mapConcurrent(groups, CONCURRENCY, async (group) => {
    const [products, prices] = await Promise.all([
      fetchTcgcsvGroupProducts(TCGCSV_YGO_CATEGORY_ID, group.groupId, fetcher),
      fetchTcgcsvGroupPrices(TCGCSV_YGO_CATEGORY_ID, group.groupId, fetcher),
    ])
    const pricesByProduct = new Map<number, TcgcsvPrice[]>()
    for (const price of prices) {
      const list = pricesByProduct.get(price.productId) ?? []
      list.push(price)
      pricesByProduct.set(price.productId, list)
    }
    for (const product of products as readonly TcgcsvProduct[]) {
      const rawNumber = extendedDataValue(product, "Number")
      if (!rawNumber) continue
      const code = normalizeCode(rawNumber)
      const rarity = extendedDataValue(product, "Rarity")
      const rarityKey = normalizeRarity(rarity)
      const summary = summarizeYgoProductPrices(pricesByProduct.get(product.productId) ?? [])
      const indexed: IndexedYgoProduct = {
        productId: product.productId,
        number: rawNumber,
        rarity,
        ...summary,
      }
      const pairKey = `${code}\u0000${rarityKey}`
      if (!byCodeAndRarity.has(pairKey)) byCodeAndRarity.set(pairKey, indexed)
      const list = byCode.get(code) ?? []
      list.push(indexed)
      byCode.set(code, list)
    }
  })

  return { byCodeAndRarity, byCode, groupCount: groups.length }
}

function matchYgoProduct(
  index: {
    byCodeAndRarity: Map<string, IndexedYgoProduct>
    byCode: Map<string, IndexedYgoProduct[]>
  },
  setCode: string,
  setRarity: string,
): IndexedYgoProduct | undefined {
  const code = normalizeCode(setCode)
  const rarityKey = normalizeRarity(setRarity)
  const exact = index.byCodeAndRarity.get(`${code}\u0000${rarityKey}`)
  if (exact) return exact
  // why: older TCG sets omit the "EN" language infix on one side (e.g. LOB-001 vs LOB-EN001).
  const withoutEn = code.replace(/-en(?=[a-z0-9])/i, "-")
  if (withoutEn !== code) {
    const altExact = index.byCodeAndRarity.get(`${withoutEn}\u0000${rarityKey}`)
    if (altExact) return altExact
  }
  const byCode =
    index.byCode.get(code) ?? (withoutEn !== code ? index.byCode.get(withoutEn) : undefined)
  if (!byCode || byCode.length === 0) return undefined
  if (byCode.length === 1) return byCode[0]
  if (rarityKey) {
    const partial = byCode.find(
      (candidate) =>
        normalizeRarity(candidate.rarity).includes(rarityKey) ||
        rarityKey.includes(normalizeRarity(candidate.rarity)),
    )
    if (partial) return partial
  }
  return undefined
}

export async function buildYgoPrintingsAndPrices(
  fetcher: Fetch = fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
): Promise<{
  printingsPack: MtgPrintingsPack
  pricesPack: MtgPricesPack
}> {
  const [cards, tcgIndex] = await Promise.all([
    fetchYgoCards(fetcher),
    fetchTcgcsvYgoIndex(fetcher),
  ])

  const sets: Record<string, string> = {}
  const rows: MtgPrintingTuple[] = []
  const prices: Record<string, MtgPriceTuple> = {}
  const seenPrintingIds = new Set<string>()
  let matchedProducts = 0

  for (const card of cards) {
    const imagePath = ygoMirroredImageUrl(card.imageId)

    if (card.cardSets.length === 0) {
      const printingId = card.id
      if (seenPrintingIds.has(printingId)) continue
      seenPrintingIds.add(printingId)
      rows.push([
        printingId,
        card.id,
        card.name,
        "ygo",
        card.id,
        "c",
        encodeFinishes(["nonfoil"]),
        0,
        imagePath,
        "",
      ])
      if (card.tcgplayerFallbackCents || card.cardmarketCents) {
        const tuple = trimPriceTuple([
          card.tcgplayerFallbackCents,
          undefined,
          undefined,
          card.cardmarketCents,
        ])
        if (tuple) prices[printingId] = tuple
      }
      continue
    }

    for (const set of card.cardSets) {
      const prefix = setPrefix(set.setCode)
      if (!sets[prefix]) sets[prefix] = set.setName
      const matched = matchYgoProduct(tcgIndex, set.setCode, set.setRarity)
      if (matched) matchedProducts += 1

      const rarityLabel = matched?.rarity ?? (set.setRarity || undefined)
      const raritySlug = normalizeRarity(rarityLabel).replace(/\s+/g, "-") || "base"
      const printingId = matched
        ? `tcg:${matched.productId}`
        : `ygo:${card.id}:${normalizeCode(set.setCode)}:${raritySlug}`
      if (seenPrintingIds.has(printingId)) continue
      seenPrintingIds.add(printingId)

      const finishes = matched?.finishes ?? ["nonfoil"]
      rows.push([
        printingId,
        card.id,
        card.name,
        prefix,
        set.setCode,
        encodeRarity(rarityLabel),
        encodeFinishes(finishes),
        matched?.productId ?? 0,
        imagePath,
        "",
      ])

      const unlimitedCents =
        matched?.unlimitedCents ?? (!matched ? card.tcgplayerFallbackCents : undefined)
      const firstEdCents = matched?.firstEdCents
      const eurCents = card.cardmarketCents
      if (unlimitedCents !== undefined || firstEdCents !== undefined || eurCents !== undefined) {
        const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 2)
        values[0] = unlimitedCents
        values[3] = eurCents
        values[EXTRA_FINISH_PRICE_COLUMN + 1] = firstEdCents
        const tuple = trimPriceTuple(values)
        if (tuple) prices[printingId] = tuple
      }
    }
  }

  report({
    event: "ygo_catalog_joined",
    cards: cards.length,
    tcgcsvGroups: tcgIndex.groupCount,
    printings: rows.length,
    matchedProducts,
    pricedPrintings: Object.keys(prices).length,
  })

  const version = new Date().toISOString()
  return {
    printingsPack: { version, sets, rows },
    pricesPack: { version, asOf: Date.now(), prices },
  }
}

export async function syncYgoPrintingsAndPrices(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_PRINTINGS
  const minPrices = options.minPrices ?? MIN_PRICES

  const { printingsPack, pricesPack } = await buildYgoPrintingsAndPrices(fetcher, report)
  const printingsJson = JSON.stringify(printingsPack)
  const pricesJson = JSON.stringify(pricesPack)
  const printingsGzip = gzipSync(printingsJson, { level: 9 })
  const pricesGzip = gzipSync(pricesJson, { level: 9 })
  const priceCount = Object.keys(pricesPack.prices).length

  const result = {
    version: printingsPack.version,
    printings: printingsPack.rows.length,
    prices: priceCount,
    printingsRawBytes: Buffer.byteLength(printingsJson),
    printingsGzipBytes: printingsGzip.byteLength,
    pricesRawBytes: Buffer.byteLength(pricesJson),
    pricesGzipBytes: pricesGzip.byteLength,
  }
  report({ event: "ygo_pricing_packs_built", ...result })

  if (printingsPack.rows.length < minPrintings) {
    throw new Error(
      `Refusing to upload ${printingsPack.rows.length} Yu-Gi-Oh! printings; expected at least ${minPrintings}`,
    )
  }
  if (priceCount < minPrices) {
    throw new Error(
      `Refusing to upload ${priceCount} Yu-Gi-Oh! prices; expected at least ${minPrices}`,
    )
  }
  if (options.dryRun) return result

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  await uploadDatasetPack(fetcher, origin, options.mirrorToken, YGO_PRINTINGS_PATH, printingsGzip)
  await uploadDatasetPack(fetcher, origin, options.mirrorToken, YGO_PRICES_PATH, pricesGzip)
  report({ event: "ygo_pricing_packs_uploaded", ...result })
  return result
}

async function main() {
  await syncYgoPrintingsAndPrices({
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
