import { useEffect, useSyncExternalStore } from "react"

import { prereleaseBuild } from "@/features/updates/appUpdate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  CONDITION_MULTIPLIERS,
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  MTG_PRICES_PATH,
  MTG_PRINTINGS_PATH,
  type CardCondition,
  type CardFinish,
  type PriceSource,
} from "../../../convex/lib/cardPricing"
import { systemDefinition } from "../../../convex/lib/systems"
import { collectorHintFromCardBottom, type CollectorHint } from "../decks/cardScan"

const PROD_DATASET_ORIGIN = "https://ygo-images.scryve.sow.care"
const PREVIEW_DATASET_ORIGIN =
  "https://scryve-ygo-image-mirror-multigame-preview.mchisolm0.workers.dev"

const PRINTINGS_MAX_AGE_MS = 7 * 86_400_000
const PRICES_MAX_AGE_MS = 12 * 3_600_000
export const CHECKOUT_PRICES_MAX_AGE_MS = 2 * 3_600_000
export const STALE_PRICES_AGE_MS = 24 * 3_600_000

// why: bumping this downloads the pack again once on every install, past the CDN's day-long copy, for the artist column added in schema 6.
const PRINTINGS_PACK_REVISION = "artist2"
const PRINTINGS_PACK_PATH = `${MTG_PRINTINGS_PATH}?v=${PRINTINGS_PACK_REVISION}`
const META_PRINTINGS_ETAG = `printings_${PRINTINGS_PACK_REVISION}_etag`
const META_PRINTINGS_CHECKED_AT = `printings_${PRINTINGS_PACK_REVISION}_checked_at`
// why: bumping this ignores ETags saved before schema 7's stock columns and Mana Pool below-LP rows so upgraded installs re-parse the pack once.
const PRICES_PACK_REVISION = "stock1"
const META_PRICES_ETAG = `prices_${PRICES_PACK_REVISION}_etag`
const META_PRICES_CHECKED_AT = `prices_${PRICES_PACK_REVISION}_checked_at`
const META_SPLIT_CARD_IDS = "split_card_ids"
const META_CK_OUT_OF_STOCK = "ck_out_of_stock"
const META_PRICES_AS_OF = "prices_as_of"
const META_CK_NAMES = "ck_names"
const META_MANA_POOL_PRICED = "mana_pool_priced"

export interface PrintingPriceSummary {
  retailCents?: number
  buylistCents?: number
  ckRetailCents?: number
  eurCents?: number
  updatedAt?: string
}

export interface ResolvedScanPrinting {
  printing?: CatalogPrinting
  alternates: CatalogPrinting[]
  finish: CardFinish
  price: PrintingPriceSummary
}

export function pricingDatasetOrigins(): string[] {
  const override = process.env.EXPO_PUBLIC_PRICING_DATASET_BASE_URL?.trim()
  if (override) return [override.replace(/\/+$/, "")]
  return prereleaseBuild() ? [PROD_DATASET_ORIGIN, PREVIEW_DATASET_ORIGIN] : [PROD_DATASET_ORIGIN]
}

export function pricingDatasetOrigin(): string {
  return pricingDatasetOrigins()[0]
}

export function normalizePrintingName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function isScryfallSystem(game: string): boolean {
  return systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
}

// why: a check stamps *_checked_at only after rows exist (empty packs are rejected below), so a fresh stamp means no row queries.
function checkIsStale(key: string, maxAgeMs: number, now: number): boolean {
  const checkedAt = Number(catalogDb.getMeta(key))
  return !Number.isFinite(checkedAt) || checkedAt === 0 || now - checkedAt >= maxAgeMs
}

function metaKey(game: string, suffix: string): string {
  return `${game}:${suffix}`
}

async function fetchJsonFromOrigins(
  origins: readonly string[],
  path: string,
  etag: string | undefined,
  fetcher: typeof fetch,
  forceBust?: number,
): Promise<{ status: "not_modified" } | { status: "ok"; data: unknown; etag?: string }> {
  let lastStatus = 0
  const forcedPath =
    forceBust !== undefined ? `${path}${path.includes("?") ? "&" : "?"}t=${forceBust}` : path
  for (let index = 0; index < origins.length; index += 1) {
    const url = `${origins[index]}${forcedPath}`
    const init: RequestInit | undefined =
      etag || forceBust !== undefined
        ? {
            ...(etag ? { headers: { "If-None-Match": etag } } : {}),
            ...(forceBust !== undefined ? { cache: "reload" } : {}),
          }
        : undefined
    const response = await fetcher(url, init)
    if (response.status === 304) return { status: "not_modified" }
    if (response.ok) {
      return {
        status: "ok",
        data: await response.json(),
        etag: response.headers.get("etag") ?? undefined,
      }
    }
    lastStatus = response.status
    if (response.status !== 404 || index === origins.length - 1) {
      throw new Error(`Catalog fetch failed (${lastStatus})`)
    }
  }
  throw new Error(`Catalog fetch failed (${lastStatus})`)
}

// why: memos key on `version`, bumped per committed replace, since a row count misses a price change that keeps the count.
interface CatalogSnapshot {
  syncing: boolean
  printingsSyncing: boolean
  version: number
}

const IDLE_SNAPSHOT: CatalogSnapshot = { syncing: false, printingsSyncing: false, version: 0 }
const catalogSnapshots = new Map<string, CatalogSnapshot>()
const catalogListeners = new Set<() => void>()

function catalogSnapshot(game: string): CatalogSnapshot {
  return catalogSnapshots.get(game) ?? IDLE_SNAPSHOT
}

function updateCatalogSnapshot(game: string, patch: Partial<CatalogSnapshot>) {
  catalogSnapshots.set(game, { ...catalogSnapshot(game), ...patch })
  for (const listener of catalogListeners) listener()
}

function subscribeCatalog(listener: () => void) {
  catalogListeners.add(listener)
  return () => {
    catalogListeners.delete(listener)
  }
}

function metaList(game: string, suffix: string): Set<string> {
  const raw = catalogDb.getMeta(metaKey(game, suffix))
  return new Set(raw ? (JSON.parse(raw) as string[]) : [])
}

// why: oracle ids of split and aftermath cards, which stores list by full name.
export function catalogSplitCardIds(game: string): Set<string> {
  return metaList(game, META_SPLIT_CARD_IDS)
}

// why: printing ids Card Kingdom prices but has none of, with ":foil" for the foil finish.
export function catalogCardKingdomOutOfStock(game: string): Set<string> {
  return metaList(game, META_CK_OUT_OF_STOCK)
}

// why: oracle id to Card Kingdom's title, for the few cards it lists under another spelling.
export function catalogCardKingdomNames(game: string): Map<string, string> {
  const raw = catalogDb.getMeta(metaKey(game, META_CK_NAMES))
  return new Map(Object.entries(raw ? (JSON.parse(raw) as Record<string, string>) : {}))
}

export function catalogHasManaPoolPrices(game: string) {
  return catalogDb.getMeta(metaKey(game, META_MANA_POOL_PRICED)) === "1"
}

export function catalogPricesAsOf(game: string): number | undefined {
  const asOf = Number(catalogDb.getMeta(metaKey(game, META_PRICES_AS_OF)))
  return Number.isFinite(asOf) && asOf > 0 ? asOf : undefined
}

export function catalogVersion(game: string): number {
  return catalogSnapshot(game).version
}

export async function syncCatalogPrintingsAndPrices(
  game: string,
  options: {
    fetcher?: typeof fetch
    force?: boolean
    now?: number
    pricesOnly?: boolean
    pricesMaxAgeMs?: number
  } = {},
): Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }> {
  if (!isScryfallSystem(game)) return { printingsUpdated: false, pricesUpdated: false }
  const fetcher = options.fetcher ?? fetch
  const now = options.now ?? Date.now()
  const pricesMaxAgeMs = options.pricesMaxAgeMs ?? PRICES_MAX_AGE_MS

  const printingsStale =
    !options.pricesOnly &&
    (options.force ||
      checkIsStale(metaKey(game, META_PRINTINGS_CHECKED_AT), PRINTINGS_MAX_AGE_MS, now))
  const pricesStale =
    options.force || checkIsStale(metaKey(game, META_PRICES_CHECKED_AT), pricesMaxAgeMs, now)
  if (!printingsStale && !pricesStale) return { printingsUpdated: false, pricesUpdated: false }

  updateCatalogSnapshot(game, { syncing: true, printingsSyncing: printingsStale })
  try {
    return await fetchStaleCatalog(game, {
      printingsStale,
      pricesStale,
      force: Boolean(options.force),
      fetcher,
      now,
    })
  } finally {
    updateCatalogSnapshot(game, { syncing: false, printingsSyncing: false })
  }
}

async function fetchStaleCatalog(
  game: string,
  options: {
    printingsStale: boolean
    pricesStale: boolean
    force: boolean
    fetcher: typeof fetch
    now: number
  },
): Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }> {
  const { fetcher, now } = options
  const origins = pricingDatasetOrigins()
  let printingsUpdated = false
  let pricesUpdated = false

  if (options.printingsStale) {
    try {
      const prevEtag =
        !options.force && catalogDb.hasPrintings(game)
          ? catalogDb.getMeta(metaKey(game, META_PRINTINGS_ETAG))
          : undefined
      const response = await fetchJsonFromOrigins(
        origins,
        PRINTINGS_PACK_PATH,
        prevEtag,
        fetcher,
        options.force ? now : undefined,
      )
      if (response.status === "ok") {
        const pack = decodeMtgPrintingsPack(response.data)
        const rows: CatalogPrinting[] = pack.printings.map((item) => ({
          game,
          printingId: item.printingId,
          cardId: item.cardId,
          name: item.name,
          nameNormalized: normalizePrintingName(item.name),
          setCode: item.setCode,
          setName: item.setName,
          collectorNumber: item.collectorNumber,
          rarity: item.rarity,
          finishes: item.finishes,
          tcgplayerId: item.tcgplayerId,
          imageUrl: item.imageUrl,
          smallImageUrl: item.smallImageUrl,
          artist: item.artist,
        }))
        if (rows.length === 0) throw new Error("Catalog printings pack is empty")
        await catalogDb.replacePrintingsAsync(game, rows, pack.version)
        catalogDb.setMeta(metaKey(game, META_SPLIT_CARD_IDS), JSON.stringify(pack.splitCardIds))
        if (response.etag) catalogDb.setMeta(metaKey(game, META_PRINTINGS_ETAG), response.etag)
        printingsUpdated = true
        updateCatalogSnapshot(game, { version: catalogVersion(game) + 1 })
      }
      catalogDb.setMeta(metaKey(game, META_PRINTINGS_CHECKED_AT), String(now))
    } finally {
      updateCatalogSnapshot(game, { printingsSyncing: false })
    }
  }

  if (options.pricesStale) {
    const prevEtag =
      !options.force && catalogDb.hasPrices(game)
        ? catalogDb.getMeta(metaKey(game, META_PRICES_ETAG))
        : undefined
    const response = await fetchJsonFromOrigins(
      origins,
      MTG_PRICES_PATH,
      prevEtag,
      fetcher,
      options.force ? now : undefined,
    )
    if (response.status === "ok") {
      const pack = decodeMtgPricesPack(response.data)
      const updatedAt = new Date(pack.asOf).toISOString()
      const rows: CatalogPrice[] = []
      for (const entry of pack.prices) {
        if (entry.usdCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "nonfoil",
            source: "tcgplayer",
            currency: "USD",
            retailCents: entry.usdCents,
            updatedAt,
          })
        }
        if (entry.usdFoilCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "foil",
            source: "tcgplayer",
            currency: "USD",
            retailCents: entry.usdFoilCents,
            updatedAt,
          })
        }
        if (entry.usdEtchedCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "etched",
            source: "tcgplayer",
            currency: "USD",
            retailCents: entry.usdEtchedCents,
            updatedAt,
          })
        }
        if (entry.ckRetailCents !== undefined || entry.ckBuylistCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "nonfoil",
            source: "cardkingdom",
            currency: "USD",
            retailCents: entry.ckRetailCents,
            buylistCents: entry.ckBuylistCents,
            ...(entry.ckQty !== undefined ? { stockQty: entry.ckQty } : {}),
            updatedAt,
          })
        }
        if (entry.ckFoilCents !== undefined || entry.ckFoilBuylistCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "foil",
            source: "cardkingdom",
            currency: "USD",
            retailCents: entry.ckFoilCents,
            buylistCents: entry.ckFoilBuylistCents,
            ...(entry.ckFoilQty !== undefined ? { stockQty: entry.ckFoilQty } : {}),
            updatedAt,
          })
        }
        if (entry.eurCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "nonfoil",
            source: "cardmarket",
            currency: "EUR",
            retailCents: entry.eurCents,
            updatedAt,
          })
        }
        if (entry.eurFoilCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "foil",
            source: "cardmarket",
            currency: "EUR",
            retailCents: entry.eurFoilCents,
            updatedAt,
          })
        }
        let hasManaPoolLpPlus = false
        for (const [finish, retailCents] of [
          ["nonfoil", entry.mpCents],
          ["foil", entry.mpFoilCents],
          ["etched", entry.mpEtchedCents],
        ] as const) {
          if (retailCents === undefined) continue
          hasManaPoolLpPlus = true
          rows.push({
            game,
            printingId: entry.printingId,
            finish,
            source: "manapool",
            currency: "USD",
            retailCents,
            ...(entry.mpQty !== undefined ? { stockQty: entry.mpQty } : {}),
            updatedAt,
          })
        }
        if (!hasManaPoolLpPlus && entry.mpBelowLpCents !== undefined) {
          rows.push({
            game,
            printingId: entry.printingId,
            finish: "nonfoil",
            source: "manapool_below_lp",
            currency: "USD",
            retailCents: entry.mpBelowLpCents,
            ...(entry.mpQty !== undefined ? { stockQty: entry.mpQty } : {}),
            updatedAt,
          })
        }
      }
      if (rows.length === 0) throw new Error("Catalog prices pack is empty")
      await catalogDb.replacePricesAsync(game, rows)
      catalogDb.setMeta(metaKey(game, META_CK_OUT_OF_STOCK), JSON.stringify(pack.ckOutOfStock))
      catalogDb.setMeta(metaKey(game, META_CK_NAMES), JSON.stringify(pack.ckNames))
      catalogDb.setMeta(
        metaKey(game, META_MANA_POOL_PRICED),
        rows.some((row) => row.source === "manapool" || row.source === "manapool_below_lp")
          ? "1"
          : "0",
      )
      catalogDb.setMeta(metaKey(game, META_PRICES_AS_OF), String(pack.asOf))
      if (response.etag) catalogDb.setMeta(metaKey(game, META_PRICES_ETAG), response.etag)
      pricesUpdated = true
      updateCatalogSnapshot(game, { version: catalogVersion(game) + 1 })
    }
    catalogDb.setMeta(metaKey(game, META_PRICES_CHECKED_AT), String(now))
  }

  return { printingsUpdated, pricesUpdated }
}

function normalizeFinish(finish: string): "nonfoil" | "foil" | "etched" {
  if (finish === "foil") return "foil"
  if (finish === "etched") return "etched"
  return "nonfoil"
}

const RETAIL_FINISH_ORDER: readonly CardFinish[] = ["nonfoil", "foil", "etched"]

function pickPriceCents(
  rows: readonly CatalogPrice[],
  source: PriceSource,
  finish: "nonfoil" | "foil" | "etched",
  field: "retailCents" | "buylistCents",
): number | undefined {
  const sourceKey = source === "cardkingdom_buylist" ? "cardkingdom" : source
  return rows.find(
    (row) =>
      row.source === sourceKey &&
      row.finish === finish &&
      row[field] !== undefined &&
      row[field] > 0,
  )?.[field]
}

export function summarizePrintingPrices(
  rows: readonly CatalogPrice[],
  finish = "nonfoil",
  condition = "NM",
): PrintingPriceSummary {
  if (rows.length === 0) return {}
  const normalizedFinish = normalizeFinish(finish)
  const multiplier = CONDITION_MULTIPLIERS[condition as CardCondition] ?? 1
  const scale = (cents: number | undefined) =>
    cents !== undefined && cents > 0 ? Math.round(cents * multiplier) : undefined

  const tcg = pickPriceCents(rows, "tcgplayer", normalizedFinish, "retailCents")
  const ckRetail = pickPriceCents(rows, "cardkingdom", normalizedFinish, "retailCents")
  const ckBuylist = pickPriceCents(rows, "cardkingdom_buylist", normalizedFinish, "buylistCents")
  const eur = pickPriceCents(rows, "cardmarket", normalizedFinish, "retailCents")
  return {
    retailCents: scale(tcg ?? ckRetail),
    buylistCents: scale(ckBuylist),
    ckRetailCents: scale(ckRetail),
    eurCents: scale(eur),
    updatedAt: rows[0]?.updatedAt,
  }
}

export function bestRetailPriceCents(
  rows: readonly CatalogPrice[] | undefined,
  condition: CardCondition = "NM",
): number | undefined {
  if (!rows || rows.length === 0) return undefined
  for (const finish of RETAIL_FINISH_ORDER) {
    const cents = summarizePrintingPrices(rows, finish, condition).retailCents
    if (cents !== undefined && cents > 0) return cents
  }
  return undefined
}

export function lookupPrintingPrice(
  game: string,
  printingId: string,
  finish = "nonfoil",
  condition = "NM",
): PrintingPriceSummary {
  const rows = catalogDb.getPricesForPrinting(game, printingId)
  return summarizePrintingPrices(rows, finish, condition)
}

function supportsFinish(printing: CatalogPrinting, finish: CardFinish): boolean {
  return printing.finishes.length === 0 || printing.finishes.includes(finish)
}

function resolvePrintingFinish(
  printing: CatalogPrinting | undefined,
  requested: CardFinish,
): CardFinish {
  if (!printing || supportsFinish(printing, requested)) return requested
  if (printing.finishes.includes("nonfoil")) return "nonfoil"
  const first = printing.finishes[0]
  return first === "foil" || first === "etched" ? first : "nonfoil"
}

export interface ValuedCollectionEntry<
  T extends { printingId: string; finish: string; condition: string; quantity: number },
> {
  entry: T
  retailCents: number
  buylistCents: number
}

export function valueCollectionEntries<
  T extends { printingId: string; finish: string; condition: string; quantity: number },
>(
  game: string,
  entries: readonly T[],
): {
  items: ValuedCollectionEntry<T>[]
  totals: { cards: number; retailCents: number; buylistCents: number }
} {
  if (entries.length === 0) {
    return { items: [], totals: { cards: 0, retailCents: 0, buylistCents: 0 } }
  }
  const pricesByPrinting = catalogDb.getPricesBatch(
    game,
    entries.map((entry) => entry.printingId),
  )
  const summaryCache = new Map<string, PrintingPriceSummary>()
  const items: ValuedCollectionEntry<T>[] = new Array(entries.length)
  let cards = 0
  let retailCents = 0
  let buylistCents = 0
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    const cacheKey = `${entry.printingId}\u0000${entry.finish}\u0000${entry.condition}`
    let summary = summaryCache.get(cacheKey)
    if (!summary) {
      const rows = pricesByPrinting.get(entry.printingId)
      summary = rows ? summarizePrintingPrices(rows, entry.finish, entry.condition) : {}
      summaryCache.set(cacheKey, summary)
    }
    const unitRetail = summary.retailCents ?? 0
    const unitBuylist = summary.buylistCents ?? 0
    items[i] = { entry, retailCents: unitRetail, buylistCents: unitBuylist }
    cards += entry.quantity
    retailCents += unitRetail * entry.quantity
    buylistCents += unitBuylist * entry.quantity
  }
  return { items, totals: { cards, retailCents, buylistCents } }
}

function isSingleEditAway(a: string, b: string): boolean {
  if (a === b) return false
  const lenDiff = Math.abs(a.length - b.length)
  if (lenDiff > 1) return false
  if (a.length === b.length) {
    let diffs = 0
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        diffs += 1
        if (diffs > 1) return false
      }
    }
    return diffs === 1
  }
  const shorter = a.length < b.length ? a : b
  const longer = a.length < b.length ? b : a
  let i = 0
  let j = 0
  let skipped = false
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1
      j += 1
    } else if (skipped) {
      return false
    } else {
      skipped = true
      j += 1
    }
  }
  return true
}

function uniqueFuzzySetMatch(
  code: string | undefined,
  candidates: readonly CatalogPrinting[],
): string | undefined {
  if (!code || code.length < 3) return undefined
  const lower = code.toLowerCase()
  const uniqueSets = new Set(candidates.map((candidate) => candidate.setCode))
  if (uniqueSets.has(lower)) return lower
  let matched: string | undefined
  for (const setCode of uniqueSets) {
    if (setCode.length < 3 || !isSingleEditAway(lower, setCode)) continue
    if (matched) return undefined
    matched = setCode
  }
  return matched
}

// why: OCR clips and splits the artist line ("Lars | Grant-Wes"), so a run of 6 letters from the name counts as a read.
const ARTIST_READ_LETTERS = 6

const lettersOnly = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")

function longestSharedRun(a: string, b: string) {
  let longest = 0
  let previous = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array<number>(b.length + 1).fill(0)
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] !== b[j - 1]) continue
      current[j] = previous[j - 1] + 1
      longest = Math.max(longest, current[j])
    }
    previous = current
  }
  return longest
}

export function artistOnCardBottom(
  printings: readonly CatalogPrinting[],
  lines: readonly string[],
): string | undefined {
  const read = lettersOnly(lines.join(""))
  let best: string | undefined
  let bestScore = 0
  let tied = false
  for (const artist of new Set(printings.flatMap((printing) => printing.artist ?? []))) {
    const letters = lettersOnly(artist)
    const run = longestSharedRun(letters, read)
    if (!letters || run < Math.min(ARTIST_READ_LETTERS, letters.length)) continue
    // why: a whole credit read ("Ron Spears") must beat the shared credit it starts ("Ron Spears & Post Malone").
    const score = run * 2 + (run === letters.length ? 1 : 0)
    if (score < bestScore) continue
    tied = score === bestScore
    best = artist
    bestScore = score
  }
  return tied ? undefined : best
}

export function scanHintForCard(game: string, name: string, lines: readonly string[]) {
  const hint = collectorHintFromCardBottom(lines)
  if (hint.setCode) return hint
  const artist = artistOnCardBottom(
    catalogDb.findPrintingsByName(game, normalizePrintingName(name)),
    lines,
  )
  return artist ? { ...hint, artist } : hint
}

export function resolveScannedPrinting(
  game: string,
  name: string,
  hint: CollectorHint = {},
  options: { setLock?: string; finish?: string; condition?: string } = {},
): ResolvedScanPrinting {
  const normalized = normalizePrintingName(name)
  const allCandidates = catalogDb.findPrintingsByName(game, normalized)
  const lockedSet = options.setLock?.trim().toLowerCase()
  const candidates = lockedSet
    ? allCandidates.filter((candidate) => candidate.setCode === lockedSet)
    : allCandidates
  const requestedFinish = normalizeFinish(options.finish ?? (hint.isFoilStar ? "foil" : "nonfoil"))
  const matchedCandidateSet =
    !lockedSet && !hint.setCode && hint.candidateSetCodes?.length
      ? hint.candidateSetCodes.find((code) =>
          candidates.some((candidate) => candidate.setCode === code.toLowerCase()),
        )
      : undefined
  const rawSet = lockedSet ?? hint.setCode?.toLowerCase() ?? matchedCandidateSet?.toLowerCase()
  const preferredSet =
    lockedSet ??
    (rawSet && candidates.some((candidate) => candidate.setCode === rawSet)
      ? rawSet
      : uniqueFuzzySetMatch(rawSet, candidates))
  const numberKey = (number: string) =>
    number.toLowerCase().replace("★", "").replace(/^0+/, "") || "0"
  const collector = hint.collectorNumber && numberKey(hint.collectorNumber)
  // why: Scryfall lists some foils as "64★" while the card prints 64, so the finish picks between them.
  const sameNumber = (candidate: CatalogPrinting) =>
    numberKey(candidate.collectorNumber) === collector

  // why: what the card reads (set, number, then artist) outranks the finish setting, which only breaks ties.
  const tieOrder = (candidate: CatalogPrinting) =>
    (hint.artist && candidate.artist === hint.artist ? 0 : 2) +
    (supportsFinish(candidate, requestedFinish) ? 0 : 1)
  const pickFrom = (pool: readonly CatalogPrinting[]) => {
    let found: CatalogPrinting | undefined
    if (preferredSet && collector) {
      found = pool.find((candidate) => candidate.setCode === preferredSet && sameNumber(candidate))
    }
    if (!found && preferredSet) {
      found = pool.find((candidate) => candidate.setCode === preferredSet)
    }
    if (!found && collector) {
      found = pool.find(sameNumber)
    }
    if (!found && !lockedSet) {
      found = pool[0]
    }
    return found
  }

  const printing = pickFrom([...candidates].sort((a, b) => tieOrder(a) - tieOrder(b)))

  const finish = resolvePrintingFinish(printing, requestedFinish)
  const price = printing
    ? lookupPrintingPrice(game, printing.printingId, finish, options.condition ?? "NM")
    : {}
  return { printing, alternates: allCandidates, finish, price }
}

const inFlightGeneralSyncs = new Map<
  string,
  Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }>
>()
const inFlightCheckoutPriceSyncs = new Map<
  string,
  Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }>
>()
const syncChains = new Map<string, Promise<unknown>>()

function queueCatalogSync(
  game: string,
  run: () => Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }>,
) {
  const previous = syncChains.get(game)
  const task = (previous ? previous.catch(() => undefined).then(run) : run()).finally(() => {
    if (syncChains.get(game) === task) syncChains.delete(game)
  })
  syncChains.set(game, task)
  return task
}

export function ensureCatalogSynced(game: string) {
  let pending = inFlightGeneralSyncs.get(game)
  if (!pending) {
    pending = queueCatalogSync(game, () => syncCatalogPrintingsAndPrices(game)).finally(() => {
      if (inFlightGeneralSyncs.get(game) === pending) inFlightGeneralSyncs.delete(game)
    })
    inFlightGeneralSyncs.set(game, pending)
  }
  return pending
}

// why: Buy missing checks prices on a 2-hour cadence (or on demand) without forcing 3.4 MB refreshes during casual deck or collection browsing; both sync entry points serialize per game so neither overlaps or clears syncing early.
export function ensureCheckoutPricesFresh(
  game: string,
  options: boolean | { force?: boolean; fetcher?: typeof fetch; now?: number } = false,
) {
  const resolved = typeof options === "boolean" ? { force: options } : options
  const existingCheckout = inFlightCheckoutPriceSyncs.get(game)
  if (existingCheckout && !resolved.force) return existingCheckout

  const pending = queueCatalogSync(game, () =>
    syncCatalogPrintingsAndPrices(game, {
      pricesOnly: true,
      pricesMaxAgeMs: CHECKOUT_PRICES_MAX_AGE_MS,
      force: resolved.force,
      fetcher: resolved.fetcher,
      now: resolved.now,
    }),
  ).finally(() => {
    if (inFlightCheckoutPriceSyncs.get(game) === pending) {
      inFlightCheckoutPriceSyncs.delete(game)
    }
  })
  inFlightCheckoutPriceSyncs.set(game, pending)
  return pending
}

export function hasUncommonPrinting(
  game: string,
  card: {
    name: string
    oracleId?: string
    cardId?: string
  },
): boolean {
  if (!isScryfallSystem(game)) return false
  try {
    const id = card.oracleId ?? card.cardId
    const byId = id ? catalogDb.findPrintingsByCardId(game, id) : []
    const printings =
      byId.length > 0 ? byId : catalogDb.findPrintingsByName(game, normalizePrintingName(card.name))
    return printings.some((printing) => printing.rarity === "uncommon")
  } catch {
    return false
  }
}

export function useCatalogSync(game: string, enabled = true) {
  const supported = isScryfallSystem(game)
  // why: passive callers (StoreCheckoutSheet) still observe refreshes; `enabled` only skips starting the general sync.
  const snapshot = useSyncExternalStore(
    subscribeCatalog,
    () => catalogSnapshot(game),
    () => catalogSnapshot(game),
  )

  useEffect(() => {
    if (!enabled || !supported) return
    ensureCatalogSynced(game).catch(() => {})
  }, [enabled, game, supported])

  return {
    supported,
    syncing: supported && snapshot.syncing,
    printingsSyncing: supported && snapshot.printingsSyncing,
    version: snapshot.version,
  }
}
