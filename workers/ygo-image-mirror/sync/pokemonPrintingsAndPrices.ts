import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import {
  type CatalogQualityThresholds,
  loadBaselineCatalogQuality,
  measureCatalogQuality,
  type SiblingGroupPolicy,
  validateCatalogQuality,
} from "./catalogQuality"
import { fetchReferenceFaceGrid } from "./referenceFaceSignature"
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
  pricesPackPath,
  printingsPackPath,
  trimPriceTuple,
} from "../../../convex/lib/cardPricing"
import { objectRecord } from "../../../convex/lib/scryfall"
import {
  buildFaceSignatureDescriptors,
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
} from "../../../src/features/decks/faceSignature"

import { mirrorOrigin } from "./index"

const TCGDEX_BASE_URL = "https://api.tcgdex.net/v2/en"
const TCGCSV_POKEMON_CATEGORY_ID = 3
const CONCURRENCY = 12
const MIN_PRINTINGS = 12_000
const MIN_PRICES = 8_000
const POKEMON_PRINTINGS_PATH = printingsPackPath("pokemon")
const POKEMON_PRICES_PATH = pricesPackPath("pokemon")

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  qualityThresholds?: Omit<CatalogQualityThresholds, "minPrintings" | "minPrices">
  baselinePrintingsPack?: MtgPrintingsPack
  baselinePricesPack?: MtgPricesPack
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

interface TcgdexSetCard {
  id: string
  localId: string
  name: string
  image?: string
}

interface TcgdexSetDetail {
  id: string
  name: string
  officialCode?: string
  tcgOnline?: string
  officialCount?: number
  releaseYear?: number
  cards: TcgdexSetCard[]
}

interface MatchedProduct {
  productId: number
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

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function normalizeSetTitle(name: string): string {
  // why: TCGCSV prefixes Pokémon groups with era codes ("SV03: Obsidian Flames", "SWSH12: Silver Tempest") that TCGdex omits.
  const stripped = name
    .replace(/^(?:sv|swsh|sm|xy|bw|me|m|ex|dp|pl|hgss|ecard|pop)[a-z0-9.-]*\s*[:\-–]\s*/i, "")
    .replace(/^(?:scarlet\s*&\s*violet|sword\s*&\s*shield|sun\s*&\s*moon)\s*[:\-–]\s*/i, "")
  return normalizeName(stripped)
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

async function fetchTcgdexSets(fetcher: Fetch): Promise<TcgdexSetDetail[]> {
  const rawList = await fetchJsonWithRetry(`${TCGDEX_BASE_URL}/sets`, fetcher)
  if (!Array.isArray(rawList)) throw new Error("TCGdex sets list is not an array")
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
      await fetchJsonWithRetry(`${TCGDEX_BASE_URL}/sets/${encodeURIComponent(id)}`, fetcher),
    )
    if (!payload) return undefined
    const name = stringValue(payload.name)
    const rawCards = Array.isArray(payload.cards) ? payload.cards : []
    if (!name || rawCards.length === 0) return undefined
    const abbrev = objectRecord(payload.abbreviation)
    const cardCount = objectRecord(payload.cardCount)
    const cards: TcgdexSetCard[] = []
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
    return {
      id,
      name,
      officialCode: stringValue(abbrev?.official),
      tcgOnline: stringValue(payload.tcgOnline),
      officialCount: finiteNumber(cardCount?.official),
      ...(releaseYear ? { releaseYear } : {}),
      cards,
    } satisfies TcgdexSetDetail
  })

  return details.filter((set): set is TcgdexSetDetail => set !== undefined)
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

  for (const row of rows) {
    const cents =
      parsePriceCents(row.marketPrice) ??
      parsePriceCents(row.midPrice) ??
      parsePriceCents(row.lowPrice)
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

function buildGroupMatcher(groups: readonly TcgcsvGroup[]) {
  const byAbbrev = new Map<string, TcgcsvGroup[]>()
  const byTitle = new Map<string, TcgcsvGroup[]>()
  for (const group of groups) {
    if (group.abbreviation) {
      const key = group.abbreviation.toLowerCase()
      byAbbrev.set(key, [...(byAbbrev.get(key) ?? []), group])
    }
    const title = normalizeSetTitle(group.name)
    if (title) byTitle.set(title, [...(byTitle.get(title) ?? []), group])
  }

  return (set: TcgdexSetDetail): TcgcsvGroup | undefined => {
    const title = normalizeSetTitle(set.name)
    const titleHits = byTitle.get(title)
    if (titleHits?.length === 1) return titleHits[0]
    for (const code of [set.officialCode, set.tcgOnline, set.id]) {
      if (!code) continue
      const primary = code.split(":")[0]?.toLowerCase()
      if (!primary) continue
      const abbrevHits = byAbbrev.get(primary)
      if (abbrevHits?.length === 1) return abbrevHits[0]
      if (abbrevHits && titleHits) {
        const both = abbrevHits.find((group) => titleHits.some((t) => t.groupId === group.groupId))
        if (both) return both
      }
    }
    return titleHits?.[0]
  }
}

const SUPPLEMENTAL_GROUP_RULES: readonly {
  match: RegExp
  setCode?: string
  defaultVariant?: string
  prefixVariant?: string
  stripDeckSuffix?: boolean
}[] = [
  { match: /^battle academy(?:\s+\d{4})?$/i, stripDeckSuffix: true },
  { match: /^blister exclusives$/i, setCode: "ble" },
  { match: /^miscellaneous cards & products$/i, setCode: "mcap" },
  {
    match: /^prize pack series cards$/i,
    setCode: "prz",
    defaultVariant: "Prize Pack",
    prefixVariant: "Prize Pack",
  },
  { match: /^deck exclusives$/i, setCode: "dke", defaultVariant: "Deck Exclusive" },
  { match: /^world championship decks$/i, setCode: "wcd", defaultVariant: "World Championship" },
  {
    match: /^league & championship cards$/i,
    setCode: "lgc",
    defaultVariant: "League Promo",
  },
  { match: /^alternate art promos$/i, setCode: "aap", defaultVariant: "Alternate Art Promo" },
  {
    match: /^trick or trade booster bundle 2024$/i,
    setCode: "ttbb24",
    defaultVariant: "Trick or Trade 2024",
    prefixVariant: "Trick or Trade 2024",
  },
  {
    match: /^trick or trade booster bundle 2023$/i,
    setCode: "ttbb23",
    defaultVariant: "Trick or Trade 2023",
    prefixVariant: "Trick or Trade 2023",
  },
  {
    match: /^trick or trade booster bundle$/i,
    setCode: "ttbb",
    defaultVariant: "Trick or Trade",
    prefixVariant: "Trick or Trade",
  },
]

function normalizeVariantTag(tag: string): string {
  const trimmed = tag.trim()
  if (/^cosmos\s+holo(?:foil)?$/i.test(trimmed)) return "Cosmos Holo"
  if (/^cracked\s+ice\s+holo(?:foil)?$/i.test(trimmed)) return "Cracked Ice Holo"
  if (/^water\s+web\s+holo(?:foil)?$/i.test(trimmed)) return "Water Web Holo"
  if (/^confetti\s+holo(?:foil)?$/i.test(trimmed)) return "Confetti Holo"
  if (/^reverse\s+holo(?:foil)?$/i.test(trimmed)) return "Reverse Holo"
  if (/^poke ball pattern$/i.test(trimmed)) return "Poké Ball Pattern"
  if (/^master ball pattern$/i.test(trimmed)) return "Master Ball Pattern"
  return trimmed
}

export function parseSupplementalPokemonProduct(
  rawName: string,
  rule: { defaultVariant?: string; prefixVariant?: string; stripDeckSuffix?: boolean },
): { baseName: string; variant?: string } {
  let working = rawName.trim()
  const tags: string[] = []
  let previous = ""
  while (working !== previous) {
    previous = working
    const bracket = /\s+\[(Staff|Prerelease|Promo|Stamped)\]\s*$/i.exec(working)
    if (bracket) {
      tags.unshift(bracket[1].trim())
      working = working.slice(0, bracket.index).trim()
      continue
    }
    const paren = /\s+\(([^()]+)\)\s*$/.exec(working)
    if (paren) {
      tags.unshift(normalizeVariantTag(paren[1]))
      working = working.slice(0, paren.index).trim()
      continue
    }
  }
  const yearDash = /\s+-\s+((?:19|20)\d{2})\s*$/.exec(working)
  if (yearDash) {
    tags.unshift(yearDash[1])
    working = working.slice(0, yearDash.index).trim()
  }
  if (rule.stripDeckSuffix) {
    const deckSuffix = /\s+-\s+([a-z][a-z\s]*?(?:\s+deck|\s+\d+))\s*$/i.exec(working)
    if (deckSuffix) {
      tags.unshift(deckSuffix[1].trim())
      working = working.slice(0, deckSuffix.index).trim()
    }
  }
  // why: TCGplayer appends " - 050/088" or " 094/165" to promo/variant titles; stripping it groups the variant under the base Pokémon name.
  working = working
    .replace(/\s+-\s+[a-z]{0,4}\d{1,4}[a-z]?(?:\/[a-z]{0,4}\d{1,4})?\s*$/i, "")
    .replace(/\s+\d{1,4}[a-z]?\/\d{2,4}\s*$/i, "")
    .trim()
  if (rule.prefixVariant && tags.length > 0 && !tags[0].toLowerCase().includes("prize pack")) {
    tags.unshift(rule.prefixVariant)
  }
  const variant = tags.length > 0 ? tags.join(" · ") : rule.defaultVariant
  return { baseName: working || rawName.trim(), ...(variant ? { variant } : {}) }
}

function collectorIdentityKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .split("/")
    .map((segment) => (/^\d+$/.test(segment) ? segment.replace(/^0+/, "") || "0" : segment))
    .join("/")
}

function isMisprintVariant(variant: string | undefined) {
  return Boolean(variant && variant.split("·").some((part) => /^\s*misprint\s*$/i.test(part)))
}

function pokemonSetCode(set: TcgdexSetDetail) {
  return (set.officialCode?.split(":")[0] ?? set.tcgOnline ?? set.id).toLowerCase()
}

function pokemonCollectorNumber(set: TcgdexSetDetail, card: TcgdexSetCard) {
  return set.officialCount && set.officialCount > 0 && /^\d+[a-z]?$/i.test(card.localId)
    ? `${card.localId}/${set.officialCount}`
    : card.localId
}

const PATTERN_PRODUCT_TAG = /\((?:pok[eé]|master) ball pattern\)/i

function indexGroupProducts(
  products: readonly TcgcsvProduct[],
  prices: readonly TcgcsvPrice[],
): {
  byNumberAndName: Map<string, MatchedProduct>
  byNumber: Map<string, MatchedProduct[]>
  byName: Map<string, MatchedProduct[]>
} {
  const pricesByProduct = new Map<number, TcgcsvPrice[]>()
  for (const price of prices) {
    const list = pricesByProduct.get(price.productId) ?? []
    list.push(price)
    pricesByProduct.set(price.productId, list)
  }

  const byNumberAndName = new Map<string, MatchedProduct>()
  const byNumber = new Map<string, MatchedProduct[]>()
  const byName = new Map<string, MatchedProduct[]>()

  for (const product of products) {
    if (PATTERN_PRODUCT_TAG.test(product.name)) continue
    const number = extendedDataValue(product, "Number")
    if (!number) continue
    const summary = summarizeProductPrices(pricesByProduct.get(product.productId) ?? [])
    const matched: MatchedProduct = {
      productId: product.productId,
      rarity: extendedDataValue(product, "Rarity"),
      imageUrl: product.imageUrl,
      ...summary,
    }
    const numKey = collectorNumerator(number)
    const nameKey = normalizeName(product.cleanName ?? product.name)
    const pairKey = `${numKey}\u0000${nameKey}`
    if (!byNumberAndName.has(pairKey)) byNumberAndName.set(pairKey, matched)
    const numList = byNumber.get(numKey) ?? []
    numList.push(matched)
    byNumber.set(numKey, numList)
    const nameList = byName.get(nameKey) ?? []
    nameList.push(matched)
    byName.set(nameKey, nameList)
  }

  return { byNumberAndName, byNumber, byName }
}

function pickProductForCard(
  index: ReturnType<typeof indexGroupProducts>,
  localId: string,
  name: string,
): MatchedProduct | undefined {
  const numKey = collectorNumerator(localId)
  const nameKey = normalizeName(name)
  const exact = index.byNumberAndName.get(`${numKey}\u0000${nameKey}`)
  if (exact) return exact
  const sameNumber = index.byNumber.get(numKey)
  if (sameNumber?.length === 1) return sameNumber[0]
  if (sameNumber && sameNumber.length > 1) {
    // why: TCGplayer sometimes appends card numbers or art labels ("Charizard ex - 125/197") to the product name.
    const prefixMatch = sameNumber.find((candidate) => candidate.productId > 0)
    if (prefixMatch) return prefixMatch
  }
  const sameName = index.byName.get(nameKey)
  return sameName?.length === 1 ? sameName[0] : undefined
}

const POKEMON_FACE_GRID_CELLS = FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS

function pokemonFaceGridUrl(tcgplayerId: number) {
  return `https://tcgplayer-cdn.tcgplayer.com/product/${tcgplayerId}_200w.jpg`
}

function pokemonFaceReferenceUrls(row: MtgPrintingTuple): string[] {
  const urls: string[] = []
  if (row[7] > 0) urls.push(pokemonFaceGridUrl(row[7]))
  if (row[8] && !urls.includes(row[8])) urls.push(row[8])
  return urls
}

function pokemonSiblingGroupKey(row: MtgPrintingTuple): string {
  return `${row[3].toLowerCase()}\u0000${normalizeName(row[2])}\u0000${collectorIdentityKey(row[4])}`
}

function isEligiblePokemonSiblingGroup(group: readonly MtgPrintingTuple[]): boolean {
  if (group.length <= 1 || !group.some((row) => Boolean(row[10]))) return false
  const references = group.map(pokemonFaceReferenceUrls)
  return (
    references.every((urls) => urls.length > 0) &&
    new Set(references.map((urls) => urls.join("\u0000"))).size > 1
  )
}

export const POKEMON_SIBLING_GROUP_POLICY: SiblingGroupPolicy = {
  groupKey: pokemonSiblingGroupKey,
  isEligible: isEligiblePokemonSiblingGroup,
}

export async function attachPokemonFaceSignatures(
  rows: MtgPrintingTuple[],
  fetcher: Fetch,
  options: {
    readFaceGrid?: (imageUrl: string) => Promise<number[] | undefined>
    concurrency?: number
    report?: (entry: Record<string, unknown>) => void
  } = {},
) {
  const groups = new Map<string, MtgPrintingTuple[]>()
  for (const row of rows) {
    const key = pokemonSiblingGroupKey(row)
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const selectedGroups = [...groups.values()].filter(isEligiblePokemonSiblingGroup)
  const readFaceGrid =
    options.readFaceGrid ?? ((url: string) => fetchReferenceFaceGrid(fetcher, url))
  const grids = new Map<string, number[] | undefined>()
  const pendingGrids = new Map<string, Promise<number[] | undefined>>()
  const loadGrid = (url: string) => {
    const existing = pendingGrids.get(url)
    if (existing) return existing
    const pending = Promise.resolve()
      .then(() => readFaceGrid(url))
      .catch(() => undefined)
      .then((grid) => {
        const usable =
          grid && grid.length === POKEMON_FACE_GRID_CELLS && grid.some((value) => value !== grid[0])
            ? grid
            : undefined
        grids.set(url, usable)
        return usable
      })
    pendingGrids.set(url, pending)
    return pending
  }
  const rowGrids = await mapConcurrent(
    selectedGroups.flatMap((group) => group.map(pokemonFaceReferenceUrls)),
    options.concurrency ?? 16,
    async (urls) => {
      for (const url of urls) {
        const grid = await loadGrid(url)
        if (grid) return grid
      }
      return undefined
    },
  )
  const gridCount = [...grids.values()].filter(Boolean).length
  if (grids.size > 0 && gridCount === 0) {
    throw new Error(
      `No face grids for ${selectedGroups.length} Pokemon sibling groups. Check ImageMagick convert and image access.`,
    )
  }
  let signatureRows = 0
  let rowOffset = 0
  for (const group of selectedGroups) {
    const groupGrids = rowGrids.slice(rowOffset, rowOffset + group.length)
    rowOffset += group.length
    const descriptors = buildFaceSignatureDescriptors(groupGrids)
    if (descriptors.some((descriptor) => !descriptor)) continue
    descriptors.forEach((descriptor, index) => {
      if (!descriptor) return
      const row = group[index]
      if (!row) return
      row[10] ??= ""
      row[11] ??= ""
      row[12] = descriptor
      signatureRows += 1
    })
  }
  options.report?.({
    event: "pokemon_face_signatures",
    groups: selectedGroups.length,
    images: grids.size,
    grids: gridCount,
    signatureRows,
  })
  return signatureRows
}

export async function buildPokemonPrintingsAndPrices(
  fetcher: Fetch = fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
  options: { readFaceGrid?: (imageUrl: string) => Promise<number[] | undefined> } = {},
): Promise<{
  printingsPack: MtgPrintingsPack
  pricesPack: MtgPricesPack
}> {
  const [tcgdexSets, tcgcsvGroups] = await Promise.all([
    fetchTcgdexSets(fetcher),
    fetchTcgcsvGroups(TCGCSV_POKEMON_CATEGORY_ID, fetcher),
  ])

  const matchGroup = buildGroupMatcher(tcgcsvGroups)
  const matchedGroupIds = new Set<number>()
  const setToGroup = new Map<string, TcgcsvGroup>()
  const groupSetCodeByGroup = new Map<number, string>()
  for (const set of tcgdexSets) {
    const group = matchGroup(set)
    if (group) {
      setToGroup.set(set.id, group)
      matchedGroupIds.add(group.groupId)
      groupSetCodeByGroup.set(
        group.groupId,
        (set.officialCode?.split(":")[0] ?? set.tcgOnline ?? set.id).toLowerCase(),
      )
    }
  }

  const groupIndexes = new Map<number, ReturnType<typeof indexGroupProducts>>()
  const groupPayloads = new Map<number, { products: TcgcsvProduct[]; prices: TcgcsvPrice[] }>()
  const unmatchedGroups = tcgcsvGroups.filter((group) => !matchedGroupIds.has(group.groupId))
  const supplementalPayloads = new Map<
    number,
    { products: TcgcsvProduct[]; prices: TcgcsvPrice[] }
  >()

  await mapConcurrent(
    [...matchedGroupIds, ...unmatchedGroups.map((group) => group.groupId)],
    CONCURRENCY,
    async (groupId) => {
      const [products, prices] = await Promise.all([
        fetchTcgcsvGroupProducts(TCGCSV_POKEMON_CATEGORY_ID, groupId, fetcher),
        fetchTcgcsvGroupPrices(TCGCSV_POKEMON_CATEGORY_ID, groupId, fetcher),
      ])
      if (matchedGroupIds.has(groupId)) {
        const setCode = groupSetCodeByGroup.get(groupId)
        if (setCode) groupPayloads.set(groupId, { products, prices })
        groupIndexes.set(groupId, indexGroupProducts(products, prices))
      } else {
        supplementalPayloads.set(groupId, { products, prices })
      }
    },
  )

  const baseCardsByKey = new Map<
    string,
    { printingId: string; setCode: string; name: string; collectorNumber: string }[]
  >()
  const baseCardsByNumeratorKey = new Map<
    string,
    { printingId: string; setCode: string; name: string; collectorNumber: string }[]
  >()
  for (const set of tcgdexSets) {
    const setCode = pokemonSetCode(set)
    for (const card of set.cards) {
      const collectorNumber = pokemonCollectorNumber(set, card)
      const entry = { printingId: card.id, setCode, name: card.name, collectorNumber }
      const key = `${normalizeName(card.name)}\u0000${collectorIdentityKey(collectorNumber)}`
      const list = baseCardsByKey.get(key) ?? []
      list.push(entry)
      baseCardsByKey.set(key, list)
      const numKey = `${normalizeName(card.name)}\u0000${collectorNumerator(collectorNumber)}`
      const numList = baseCardsByNumeratorKey.get(numKey) ?? []
      numList.push(entry)
      baseCardsByNumeratorKey.set(numKey, numList)
    }
  }
  const findBaseCard = (
    baseName: string,
    collectorNumber: string,
    preferredSetCode?: string,
    requirePreferredSet = false,
  ) => {
    const normalizedBaseName = normalizeName(baseName)
    const hits =
      baseCardsByKey.get(`${normalizedBaseName}\u0000${collectorIdentityKey(collectorNumber)}`) ??
      []
    if (hits.length > 0) {
      if (preferredSetCode) {
        const sameSet = hits.find((hit) => hit.setCode === preferredSetCode)
        if (sameSet) return sameSet
        if (requirePreferredSet) return undefined
      }
      return hits.length === 1 ? hits[0] : undefined
    }
    if (!collectorNumber.includes("/")) {
      const numHits =
        baseCardsByNumeratorKey.get(
          `${normalizedBaseName}\u0000${collectorNumerator(collectorNumber)}`,
        ) ?? []
      if (preferredSetCode) {
        const sameSet = numHits.filter((hit) => hit.setCode === preferredSetCode)
        if (sameSet.length === 1) return sameSet[0]
        if (requirePreferredSet) return undefined
      }
      if (numHits.length === 1 && numHits[0]?.setCode === "svp") return numHits[0]
    }
    return undefined
  }

  const sets: Record<string, string> = {}
  const setYears: Record<string, number> = {}
  const setCardCounts = new Map<string, number>()
  const rows: MtgPrintingTuple[] = []
  const baseRowIndexByPrintingId = new Map<string, number>()
  const prices: Record<string, MtgPriceTuple> = {}
  const emittedProductIds = new Set<number>()
  const fallbackSetCodes = new Map<number, string>()
  let matchedCount = 0
  let supplementalCount = 0
  let mainSetVariantCount = 0

  const groupFallbackSetCode = (
    group: TcgcsvGroup,
    rule?: (typeof SUPPLEMENTAL_GROUP_RULES)[number],
  ) => {
    const existing = fallbackSetCodes.get(group.groupId)
    if (existing) return existing
    let code = rule?.setCode
    if (!code) {
      const abbreviation = group.abbreviation
        ?.trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "")
      code = abbreviation || `g${group.groupId}`
      if (sets[code] && sets[code] !== group.name) code = `${code}${group.groupId}`
    }
    if (!sets[code]) sets[code] = group.name
    fallbackSetCodes.set(group.groupId, code)
    return code
  }

  for (const set of tcgdexSets) {
    const setCode = pokemonSetCode(set)
    const prevCount = setCardCounts.get(setCode) ?? -1
    // why: sub-sets like Trainer Gallery share the parent set's official code (e.g. "sit"); keeping the larger set preserves the main set name and release year.
    if (set.cards.length > prevCount) {
      sets[setCode] = set.name
      setCardCounts.set(setCode, set.cards.length)
      if (set.releaseYear) setYears[setCode] = set.releaseYear
    } else if (set.releaseYear && !setYears[setCode]) {
      setYears[setCode] = set.releaseYear
    }
    const group = setToGroup.get(set.id)
    const groupIndex = group ? groupIndexes.get(group.groupId) : undefined

    for (const card of set.cards) {
      const matched = groupIndex
        ? pickProductForCard(groupIndex, card.localId, card.name)
        : undefined
      if (matched) {
        matchedCount += 1
        emittedProductIds.add(matched.productId)
      }
      const collectorNumber = pokemonCollectorNumber(set, card)
      const imagePath = card.image ? `${card.image}/high.webp` : (matched?.imageUrl ?? "")
      const finishes = matched?.finishes ?? ["nonfoil"]
      baseRowIndexByPrintingId.set(card.id, rows.length)
      rows.push([
        card.id,
        card.id,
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
        if (tuple) prices[card.id] = tuple
      }
    }
  }

  for (const [groupId, payload] of groupPayloads) {
    const setCode = groupSetCodeByGroup.get(groupId)
    if (!setCode) continue
    const pricesByProduct = new Map<number, TcgcsvPrice[]>()
    for (const price of payload.prices) {
      const list = pricesByProduct.get(price.productId) ?? []
      list.push(price)
      pricesByProduct.set(price.productId, list)
    }
    for (const product of payload.products) {
      if (emittedProductIds.has(product.productId)) continue
      const collectorNumber = extendedDataValue(product, "Number")
      if (!collectorNumber) continue
      const { baseName, variant } = parseSupplementalPokemonProduct(product.name, {})
      if (!baseName || !variant || isMisprintVariant(variant)) continue
      const base = findBaseCard(baseName, collectorNumber, setCode, true)
      const summary = summarizeProductPrices(pricesByProduct.get(product.productId) ?? [])
      const printingId = `tcg:${product.productId}`
      emittedProductIds.add(product.productId)
      mainSetVariantCount += 1
      const row: MtgPrintingTuple = [
        printingId,
        printingId,
        base?.name ?? baseName,
        base?.setCode ?? setCode,
        base?.collectorNumber ?? collectorNumber,
        encodeRarity(extendedDataValue(product, "Rarity")),
        encodeFinishes(summary.finishes),
        product.productId,
        product.imageUrl ?? "",
        "",
      ]
      row.push(variant)
      rows.push(row)
      const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 1)
      values[0] = summary.normalCents
      values[1] = summary.foilCents
      values[EXTRA_FINISH_PRICE_COLUMN] = summary.reverseHoloCents
      const tuple = trimPriceTuple(values)
      if (tuple) prices[printingId] = tuple
    }
  }

  for (const group of unmatchedGroups) {
    const payload = supplementalPayloads.get(group.groupId)
    if (!payload) continue
    const pricesByProduct = new Map<number, TcgcsvPrice[]>()
    for (const price of payload.prices) {
      const list = pricesByProduct.get(price.productId) ?? []
      list.push(price)
      pricesByProduct.set(price.productId, list)
    }
    const rule = SUPPLEMENTAL_GROUP_RULES.find((candidate) => candidate.match.test(group.name))
    const parserRule = rule
      ? {
          ...rule,
          defaultVariant: rule.defaultVariant ?? group.name,
          prefixVariant: rule.prefixVariant ?? (rule.stripDeckSuffix ? group.name : undefined),
        }
      : { defaultVariant: group.name, prefixVariant: group.name }
    for (const product of payload.products) {
      if (emittedProductIds.has(product.productId)) continue
      const collectorNumber = extendedDataValue(product, "Number")
      if (!collectorNumber) continue
      const { baseName, variant } = parseSupplementalPokemonProduct(product.name, parserRule)
      if (!baseName || isMisprintVariant(variant)) continue
      const ownTags = parseSupplementalPokemonProduct(product.name, {}).variant
      const base = findBaseCard(baseName, collectorNumber)
      const summary = summarizeProductPrices(pricesByProduct.get(product.productId) ?? [])
      const baseRowIndex = base ? baseRowIndexByPrintingId.get(base.printingId) : undefined
      const baseRow = baseRowIndex !== undefined ? rows[baseRowIndex] : undefined
      if (base && baseRow && !rule && !ownTags && baseRow[7] === 0) {
        baseRow[5] = encodeRarity(extendedDataValue(product, "Rarity"))
        baseRow[6] = encodeFinishes(summary.finishes)
        baseRow[7] = product.productId
        if (!baseRow[8] && product.imageUrl) baseRow[8] = product.imageUrl
        emittedProductIds.add(product.productId)
        const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 1)
        values[0] = summary.normalCents
        values[1] = summary.foilCents
        values[EXTRA_FINISH_PRICE_COLUMN] = summary.reverseHoloCents
        const tuple = trimPriceTuple(values)
        if (tuple) prices[base.printingId] = tuple
        continue
      }
      const setCode = base?.setCode ?? groupFallbackSetCode(group, rule)
      const printingId = `tcg:${product.productId}`
      emittedProductIds.add(product.productId)
      supplementalCount += 1
      const row: MtgPrintingTuple = [
        printingId,
        printingId,
        base?.name ?? baseName,
        setCode,
        base?.collectorNumber ?? collectorNumber,
        encodeRarity(extendedDataValue(product, "Rarity")),
        encodeFinishes(summary.finishes),
        product.productId,
        product.imageUrl ?? "",
        "",
      ]
      if (variant) row.push(variant)
      rows.push(row)
      const values = new Array<number | undefined>(EXTRA_FINISH_PRICE_COLUMN + 1)
      values[0] = summary.normalCents
      values[1] = summary.foilCents
      values[EXTRA_FINISH_PRICE_COLUMN] = summary.reverseHoloCents
      const tuple = trimPriceTuple(values)
      if (tuple) prices[printingId] = tuple
    }
  }

  await attachPokemonFaceSignatures(rows, fetcher, {
    readFaceGrid: options.readFaceGrid,
    report,
  })

  report({
    event: "pokemon_catalog_joined",
    tcgdexSets: tcgdexSets.length,
    matchedSets: setToGroup.size,
    supplementalGroups: unmatchedGroups.length,
    supplementalCards: supplementalCount,
    mainSetVariants: mainSetVariantCount,
    totalCards: rows.length,
    matchedProducts: matchedCount,
    pricedCards: Object.keys(prices).length,
  })

  const version = new Date().toISOString()
  return {
    printingsPack: {
      version,
      sets,
      ...(Object.keys(setYears).length > 0 ? { setYears } : {}),
      rows,
    },
    pricesPack: { version, asOf: Date.now(), prices },
  }
}

export async function syncPokemonPrintingsAndPrices(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_PRINTINGS
  const minPrices = options.minPrices ?? MIN_PRICES

  const { printingsPack, pricesPack } = await buildPokemonPrintingsAndPrices(fetcher, report)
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
  report({ event: "pokemon_pricing_packs_built", ...result })

  const currentQuality = measureCatalogQuality(
    printingsPack,
    pricesPack,
    POKEMON_SIBLING_GROUP_POLICY,
  )
  const baseline = options.baselinePrintingsPack
    ? {
        status: "loaded" as const,
        version: options.baselinePrintingsPack.version,
        metrics: measureCatalogQuality(
          options.baselinePrintingsPack,
          options.baselinePricesPack,
          POKEMON_SIBLING_GROUP_POLICY,
        ),
      }
    : options.mirrorBaseUrl.trim()
      ? await loadBaselineCatalogQuality(
          fetcher,
          mirrorOrigin(options.mirrorBaseUrl),
          POKEMON_PRINTINGS_PATH,
          POKEMON_PRICES_PATH,
          POKEMON_SIBLING_GROUP_POLICY,
        )
      : { status: "unavailable" as const, reason: "No mirrorBaseUrl configured" }

  const quality = validateCatalogQuality(currentQuality, baseline, {
    minPrintings,
    minPrices,
    ...options.qualityThresholds,
  })
  report({ event: "pokemon_catalog_quality", ...quality })

  if (!quality.ok) {
    throw new Error(
      `Refusing to upload Pokémon catalog packs (${quality.failures.length} quality check(s) failed): ${quality.failures.join("; ")}`,
    )
  }
  if (options.dryRun) return { ...result, quality }

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  const publication = await publishCatalogPacks(fetcher, origin, options.mirrorToken, "pokemon", {
    printings: { pack: printingsPack, gzip: printingsGzip },
    prices: { pack: pricesPack, gzip: pricesGzip },
  })
  report({ event: "pokemon_pricing_packs_uploaded", ...result, publication })
  return { ...result, quality }
}

async function main() {
  await syncPokemonPrintingsAndPrices({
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
