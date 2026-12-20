import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import {
  extendedDataValue,
  fetchJsonWithRetry,
  fetchTcgcsvGroupPrices,
  fetchTcgcsvGroupProducts,
  fetchTcgcsvGroups,
  mapConcurrent,
  publishCatalogPacks,
  type Fetch,
  type TcgcsvGroup,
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
  trimPriceTuple,
} from "../../../convex/lib/cardPricing"
import { objectRecord } from "../../../convex/lib/scryfall"

import { mirrorOrigin } from "./index"

export const TCGDEX_JA_BASE_URL = "https://api.tcgdex.net/v2/ja"
export const TCGCSV_POKEMON_JA_CATEGORY_ID = 85
const CONCURRENCY = 12
const MIN_JA_PRINTINGS = 4_000
const MIN_JA_PRICES = 1_000

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

interface TcgdexJaSetCard {
  id: string
  localId: string
  name: string
  image?: string
}

interface TcgdexJaSetDetail {
  id: string
  name: string
  officialCode?: string
  officialCount?: number
  releaseYear?: number
  cards: TcgdexJaSetCard[]
}

interface MatchedJaProduct {
  productId: number
  denominator?: string
  rarity?: string
  imageUrl?: string
  normalCents?: number
  foilCents?: number
  reverseHoloCents?: number
  finishes: string[]
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function collectorNumerator(value: string): string {
  const part = value.trim().split("/")[0] ?? ""
  return part.toLowerCase().replace(/^0+/, "") || "0"
}

function isPocketSet(setId: string, name: string): boolean {
  const lowerId = setId.toLowerCase()
  const lowerName = name.toLowerCase()
  return (
    lowerId.startsWith("tcgp") ||
    lowerId === "a1" ||
    /^a\d[a-z]?$/.test(lowerId) ||
    lowerName.includes("tcg pocket")
  )
}

export function pokemonJaSetCode(set: Pick<TcgdexJaSetDetail, "id" | "officialCode">): string {
  return (set.officialCode?.split(":")[0] ?? set.id).trim().toLowerCase()
}

export function pokemonJaCollectorNumber(
  set: Pick<TcgdexJaSetDetail, "officialCount">,
  card: Pick<TcgdexJaSetCard, "localId">,
): string {
  return set.officialCount && set.officialCount > 0 && /^\d+[a-z]?$/i.test(card.localId)
    ? `${card.localId}/${set.officialCount}`
    : card.localId
}

export function pokemonJaPrintingId(cardId: string): string {
  return `ja:${cardId}`
}

async function fetchTcgdexJaSets(fetcher: Fetch): Promise<TcgdexJaSetDetail[]> {
  const rawList = await fetchJsonWithRetry(`${TCGDEX_JA_BASE_URL}/sets`, fetcher)
  if (!Array.isArray(rawList)) throw new Error("TCGdex Japanese sets list is not an array")
  const setIds: string[] = []
  for (const item of rawList) {
    const record = objectRecord(item)
    const id = stringValue(record?.id)
    const name = stringValue(record?.name) ?? ""
    if (!id || isPocketSet(id, name)) continue
    setIds.push(id)
  }

  const details = await mapConcurrent(setIds, CONCURRENCY, async (id) => {
    const payload = objectRecord(
      await fetchJsonWithRetry(`${TCGDEX_JA_BASE_URL}/sets/${encodeURIComponent(id)}`, fetcher),
    )
    if (!payload) throw new Error(`TCGdex Japanese set detail missing for ${id}`)
    const name = stringValue(payload.name)
    if (!name || !Array.isArray(payload.cards)) {
      throw new Error(`TCGdex Japanese set detail malformed for ${id}`)
    }
    const rawCards = payload.cards
    if (rawCards.length === 0) return undefined
    const abbrev = objectRecord(payload.abbreviation)
    const cardCount = objectRecord(payload.cardCount)
    const cards: TcgdexJaSetCard[] = []
    for (const rawCard of rawCards) {
      const card = objectRecord(rawCard)
      const cardId = stringValue(card?.id)
      const localId = stringValue(card?.localId)
      const cardName = stringValue(card?.name)
      const image = stringValue(card?.image)
      if (!cardId || !localId || !cardName) continue
      if (image?.includes("/tcgp/")) continue
      cards.push({ id: cardId, localId, name: cardName, ...(image ? { image } : {}) })
    }
    if (cards.length === 0) return undefined
    const releaseDate = stringValue(payload.releaseDate)
    const yearMatch = releaseDate ? /^((?:19|20)\d{2})\b/.exec(releaseDate) : null
    const releaseYear = yearMatch ? Number(yearMatch[1]) : undefined
    const officialCode = stringValue(abbrev?.official)
    const officialCount = finiteNumber(cardCount?.official)
    return {
      id,
      name,
      ...(officialCode ? { officialCode } : {}),
      ...(officialCount !== undefined ? { officialCount } : {}),
      ...(releaseYear ? { releaseYear } : {}),
      cards,
    } satisfies TcgdexJaSetDetail
  })

  return details.filter((set): set is TcgdexJaSetDetail => set !== undefined)
}

function summarizeProductPrices(rows: readonly TcgcsvPrice[]): {
  normalCents?: number
  foilCents?: number
  reverseHoloCents?: number
  finishes: string[]
} {
  let normalCents: number | undefined
  let foilCents: number | undefined
  let reverseHoloCents: number | undefined
  const finishes = new Set<string>()
  const pickMin = (current: number | undefined, candidate: number | undefined) => {
    if (candidate === undefined || candidate <= 0) return current
    return current === undefined ? candidate : Math.min(current, candidate)
  }

  const positiveCents = (value: number | undefined) => {
    const parsed = parsePriceCents(value)
    return parsed !== undefined && parsed > 0 ? parsed : undefined
  }

  for (const row of rows) {
    const cents =
      positiveCents(row.marketPrice) ?? positiveCents(row.midPrice) ?? positiveCents(row.lowPrice)
    const sub = row.subTypeName.toLowerCase()
    if (sub.includes("reverse")) {
      finishes.add("reverse_holo")
      reverseHoloCents = pickMin(reverseHoloCents, cents)
    } else if (sub.includes("holo") || sub.includes("foil")) {
      finishes.add("foil")
      foilCents = pickMin(foilCents, cents)
    } else {
      finishes.add("nonfoil")
      normalCents = pickMin(normalCents, cents)
    }
  }
  return {
    normalCents,
    foilCents,
    reverseHoloCents,
    finishes: finishes.size > 0 ? [...finishes] : ["nonfoil"],
  }
}

const PATTERN_PRODUCT_TAG = /\((?:pok[eé]|master) ball pattern\)/i

function extractVariantTag(productName: string): string | undefined {
  if (/master ball pattern/i.test(productName)) return "Master Ball Pattern"
  if (/pok[eé] ball pattern/i.test(productName)) return "Poké Ball Pattern"
  return undefined
}

function collectorDenominator(value: string): string | undefined {
  const parts = value.trim().split("/")
  if (parts.length < 2) return undefined
  const denom = parts[1]?.trim().toLowerCase() ?? ""
  if (!denom) return undefined
  return /^\d+$/.test(denom) ? denom.replace(/^0+/, "") || "0" : denom
}

function denominatorsCompatible(
  cardDenominator: string | undefined,
  productDenominator: string | undefined,
): boolean {
  return !cardDenominator || !productDenominator || cardDenominator === productDenominator
}

function collectorIdentityKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .split("/")
    .map((segment) => (/^\d+$/.test(segment) ? segment.replace(/^0+/, "") || "0" : segment))
    .join("/")
}

function indexJaGroupProducts(
  products: readonly TcgcsvProduct[],
  prices: readonly TcgcsvPrice[],
): {
  baseByCollector: Map<string, MatchedJaProduct | null>
  baseByNumber: Map<string, MatchedJaProduct | null>
  variantsByNumber: Map<string, (MatchedJaProduct & { variant: string })[]>
} {
  const pricesByProduct = new Map<number, TcgcsvPrice[]>()
  for (const price of prices) {
    const list = pricesByProduct.get(price.productId) ?? []
    list.push(price)
    pricesByProduct.set(price.productId, list)
  }

  const baseByCollector = new Map<string, MatchedJaProduct | null>()
  const baseByNumber = new Map<string, MatchedJaProduct | null>()
  const variantsByNumber = new Map<string, (MatchedJaProduct & { variant: string })[]>()

  for (const product of products) {
    const number = extendedDataValue(product, "Number")
    if (!number) continue
    const summary = summarizeProductPrices(pricesByProduct.get(product.productId) ?? [])
    const denominator = collectorDenominator(number)
    const matched: MatchedJaProduct = {
      productId: product.productId,
      ...(denominator ? { denominator } : {}),
      rarity: extendedDataValue(product, "Rarity"),
      imageUrl: product.imageUrl,
      ...summary,
    }
    const numKey = collectorNumerator(number)
    if (PATTERN_PRODUCT_TAG.test(product.name)) {
      const variant = extractVariantTag(product.name)
      if (!variant) continue
      const list = variantsByNumber.get(numKey) ?? []
      list.push({ ...matched, variant })
      variantsByNumber.set(numKey, list)
      continue
    }
    const fullKey = collectorIdentityKey(number)
    baseByCollector.set(fullKey, baseByCollector.has(fullKey) ? null : matched)
    baseByNumber.set(numKey, baseByNumber.has(numKey) ? null : matched)
  }

  return { baseByCollector, baseByNumber, variantsByNumber }
}

export async function buildPokemonJaPrintingsAndPrices(
  fetcher: Fetch = fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
): Promise<{
  printingsPack: MtgPrintingsPack
  pricesPack: MtgPricesPack
}> {
  const [tcgdexSets, tcgcsvGroups] = await Promise.all([
    fetchTcgdexJaSets(fetcher),
    fetchTcgcsvGroups(TCGCSV_POKEMON_JA_CATEGORY_ID, fetcher),
  ])

  const groupByAbbrev = new Map<string, TcgcsvGroup>()
  for (const group of tcgcsvGroups) {
    if (!group.abbreviation) continue
    const key = group.abbreviation.trim().toLowerCase()
    if (!groupByAbbrev.has(key)) groupByAbbrev.set(key, group)
  }

  const setToGroup = new Map<string, TcgcsvGroup>()
  const matchedGroupIds = new Set<number>()
  for (const set of tcgdexSets) {
    const code = pokemonJaSetCode(set)
    const group = groupByAbbrev.get(code) ?? groupByAbbrev.get(set.id.toLowerCase())
    if (group) {
      setToGroup.set(set.id, group)
      matchedGroupIds.add(group.groupId)
    }
  }

  const groupIndexes = new Map<number, ReturnType<typeof indexJaGroupProducts>>()
  await mapConcurrent([...matchedGroupIds], CONCURRENCY, async (groupId) => {
    const [products, prices] = await Promise.all([
      fetchTcgcsvGroupProducts(TCGCSV_POKEMON_JA_CATEGORY_ID, groupId, fetcher),
      fetchTcgcsvGroupPrices(TCGCSV_POKEMON_JA_CATEGORY_ID, groupId, fetcher),
    ])
    groupIndexes.set(groupId, indexJaGroupProducts(products, prices))
  })

  const sets: Record<string, string> = {}
  const setYears: Record<string, number> = {}
  const rows: MtgPrintingTuple[] = []
  const prices: Record<string, MtgPriceTuple> = {}
  let matchedCount = 0
  let variantCount = 0

  for (const set of tcgdexSets) {
    const setCode = pokemonJaSetCode(set)
    if (!sets[setCode]) sets[setCode] = set.name
    if (set.releaseYear && !setYears[setCode]) setYears[setCode] = set.releaseYear
    const group = setToGroup.get(set.id)
    const groupIndex = group ? groupIndexes.get(group.groupId) : undefined

    for (const card of set.cards) {
      const collectorNumber = pokemonJaCollectorNumber(set, card)
      const cardDenominator = collectorDenominator(collectorNumber)
      const fullKey = collectorIdentityKey(collectorNumber)
      const numKey = collectorNumerator(card.localId)
      const exactMatched = groupIndex?.baseByCollector.get(fullKey)
      const fallbackCandidate = groupIndex?.baseByNumber.get(numKey) ?? undefined
      const matched =
        exactMatched !== undefined
          ? (exactMatched ?? undefined)
          : fallbackCandidate &&
              denominatorsCompatible(cardDenominator, fallbackCandidate.denominator)
            ? fallbackCandidate
            : undefined
      if (matched) matchedCount += 1

      const stableCardId = pokemonJaPrintingId(card.id)
      const imagePath = card.image ? `${card.image}/high.webp` : (matched?.imageUrl ?? "")
      const finishes = matched?.finishes ?? ["nonfoil"]

      rows.push([
        stableCardId,
        stableCardId,
        card.name,
        setCode,
        collectorNumber,
        encodeRarity(matched?.rarity),
        encodeFinishes(finishes),
        matched?.productId ?? 0,
        imagePath,
        "",
      ])

      if (matched) {
        const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 1)
        values[0] = matched.normalCents
        values[1] = matched.foilCents
        values[EXTRA_FINISH_PRICE_COLUMN] = matched.reverseHoloCents
        const tuple = trimPriceTuple(values)
        if (tuple) prices[stableCardId] = tuple
      }

      const variants = (groupIndex?.variantsByNumber.get(numKey) ?? []).filter((variantProduct) =>
        denominatorsCompatible(cardDenominator, variantProduct.denominator),
      )
      for (const variantProduct of variants) {
        const variantPrintingId = `ja:tcg:${variantProduct.productId}`
        variantCount += 1
        rows.push([
          variantPrintingId,
          stableCardId,
          card.name,
          setCode,
          collectorNumber,
          encodeRarity(variantProduct.rarity),
          encodeFinishes(variantProduct.finishes),
          variantProduct.productId,
          variantProduct.imageUrl ?? imagePath,
          "",
          variantProduct.variant,
        ])
        const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 1)
        values[0] = variantProduct.normalCents
        values[1] = variantProduct.foilCents
        values[EXTRA_FINISH_PRICE_COLUMN] = variantProduct.reverseHoloCents
        const tuple = trimPriceTuple(values)
        if (tuple) prices[variantPrintingId] = tuple
      }
    }
  }

  const version = new Date().toISOString().slice(0, 10)
  report({
    event: "pokemon_ja_catalog_built",
    sets: Object.keys(sets).length,
    tcgdexSets: tcgdexSets.length,
    matchedGroups: setToGroup.size,
    printings: rows.length,
    matchedProducts: matchedCount,
    variants: variantCount,
    pricedPrintings: Object.keys(prices).length,
  })

  return {
    printingsPack: { version, sets, setYears, rows },
    pricesPack: { version, asOf: Date.now(), prices },
  }
}

export async function runPokemonJaPrintingsAndPricesSync(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_JA_PRINTINGS
  const minPrices = options.minPrices ?? MIN_JA_PRICES

  const { printingsPack, pricesPack } = await buildPokemonJaPrintingsAndPrices(fetcher, report)
  if (printingsPack.rows.length < minPrintings) {
    throw new Error(
      `Refusing to publish Japanese Pokémon printings pack with only ${printingsPack.rows.length} rows (min ${minPrintings})`,
    )
  }
  const pricedCount = Object.keys(pricesPack.prices).length
  if (pricedCount < minPrices) {
    throw new Error(
      `Refusing to publish Japanese Pokémon prices pack with only ${pricedCount} entries (min ${minPrices})`,
    )
  }

  const printingsGzip = gzipSync(JSON.stringify(printingsPack), { level: 9 })
  const pricesGzip = gzipSync(JSON.stringify(pricesPack), { level: 9 })

  if (options.dryRun) {
    report({
      event: "pokemon_ja_catalog_dry_run",
      printings: printingsPack.rows.length,
      prices: pricedCount,
      printingsGzipBytes: printingsGzip.byteLength,
      pricesGzipBytes: pricesGzip.byteLength,
    })
    return {
      printings: printingsPack.rows.length,
      prices: pricedCount,
      printingsGzipBytes: printingsGzip.byteLength,
      pricesGzipBytes: pricesGzip.byteLength,
    }
  }

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  const publishResult = await publishCatalogPacks(
    fetcher,
    origin,
    options.mirrorToken,
    "pokemon-ja",
    {
      printings: { pack: printingsPack, gzip: printingsGzip },
      prices: { pack: pricesPack, gzip: pricesGzip },
    },
    { legacy: false },
  )
  if (publishResult.status !== "published") {
    report({
      event: "pokemon_ja_catalog_publish_unsupported",
      printings: printingsPack.rows.length,
      prices: pricedCount,
    })
    throw new Error("Mirror does not support pokemon-ja catalog manifest packs")
  }

  report({
    event: "pokemon_ja_catalog_published",
    printings: printingsPack.rows.length,
    prices: pricedCount,
    printingsGzipBytes: printingsGzip.byteLength,
    pricesGzipBytes: pricesGzip.byteLength,
  })
  return {
    printings: printingsPack.rows.length,
    prices: pricedCount,
    printingsGzipBytes: printingsGzip.byteLength,
    pricesGzipBytes: pricesGzip.byteLength,
  }
}

async function main() {
  const mirrorBaseUrl = process.env.YGO_MIRROR_BASE_URL ?? ""
  const mirrorToken = process.env.YGO_MIRROR_TOKEN ?? process.env.YGO_MIRROR_UPLOAD_TOKEN ?? ""
  const dryRun =
    process.argv.includes("--dry-run") ||
    process.env.DRY_RUN === "1" ||
    process.env.DRY_RUN === "true"
  if (!dryRun && !mirrorBaseUrl) throw new Error("YGO_MIRROR_BASE_URL is required")
  if (!dryRun && !mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")
  await runPokemonJaPrintingsAndPricesSync({ mirrorBaseUrl, mirrorToken, dryRun })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
