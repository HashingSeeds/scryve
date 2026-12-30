import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useNetworkState } from "expo-network"

import { useDevNetworkOffline } from "@/devtools/devNetwork"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting, CatalogStoreCondition } from "@/storage/catalogDbTypes"
import { analyticsConsentRevision, captureAnalytics } from "@/utils/analytics"

import {
  CHECKOUT_PRICES_MAX_AGE_MS,
  lookupPrintingPrice,
  normalizeCardFinish,
  normalizePrintingName,
  preferredFinish,
  PRICES_MAX_AGE_MS,
  type PrintingPriceSummary,
} from "./cardPricing"
import { matchPicture, printsSameCode, type CardPicture } from "./pictureMatch"
import { supportsCardPricing, systemCommerceCapabilities } from "./systemCapabilities"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  pricesPackPath,
  printingsPackPath,
  tokenPrintedName,
  type CardFinish,
} from "../../../convex/lib/cardPricing"
import {
  CATALOG_MANIFEST_GAMES,
  catalogManifestPath,
  type CatalogPackKind,
  catalogPackPath,
  decodeCatalogManifest,
} from "../../../convex/lib/catalogManifest"
import { pickClosestArtHash } from "../decks/artHash"
import {
  collectorDenominatorKey,
  collectorHintFromCardBottom,
  collectorKey,
  landWordingRead,
  matchesVariantHint,
  type CollectorHint,
} from "../decks/cardScan"
import { pickClosestFaceSignature } from "../decks/faceSignature"

const PROD_DATASET_ORIGIN = "https://ygo-images.scryve.sow.care"
const PREVIEW_DATASET_ORIGIN =
  "https://scryve-ygo-image-mirror-multigame-preview.mchisolm0.workers.dev"

const PRINTINGS_MAX_AGE_MS = 7 * 86_400_000

// why: bumping this downloads the pack again once on every install, past the CDN's day-long copy, for the artist column added in schema 6.
const PRINTINGS_PACK_REVISION = "artist2"
// why: bumping this ignores ETags saved before schema 8's per-store condition columns so upgraded installs re-parse the pack once.
const PRICES_PACK_REVISION = "cond1"
const META_PRICES_ETAG = `prices_${PRICES_PACK_REVISION}_etag`
const META_PRICES_CHECKED_AT = `prices_${PRICES_PACK_REVISION}_checked_at`
const META_SPLIT_CARD_IDS = "split_card_ids"
const META_SET_YEARS = "set_years"
const META_SET_BORDERS = "set_borders"
const META_CK_OUT_OF_STOCK = "ck_out_of_stock"
const META_PRICES_AS_OF = "prices_as_of"
const META_CK_NAMES = "ck_names"
const META_MANA_POOL_PRICED = "mana_pool_priced"
const META_MANIFEST_CHECKED_AT = "manifest_checked_at"
const META_MANIFEST_FAILED_AT = "manifest_failed_at"
const META_PACK_ID: Record<CatalogPackKind, string> = {
  printings: "printings_pack_id",
  prices: "prices_pack_id",
}
const MANIFEST_CHECK_MS = 15 * 60_000

function printingsMetaSuffix(game: string, field: "etag" | "checked_at"): string {
  const revision = systemCommerceCapabilities(game).printingsPackRevision ?? PRINTINGS_PACK_REVISION
  return `printings_${revision}_${field}`
}

export interface ResolvedScanPrinting {
  printing?: CatalogPrinting
  alternates: CatalogPrinting[]
  finish: CardFinish
  price: PrintingPriceSummary
  artHashSelected: boolean
  signatureSelected: boolean
  pictureSelected?: boolean
  closestPrintings?: string[]
  setYears?: Map<string, number>
}

export interface ScanCatalogLookup {
  findPrintingsByName(game: string, nameNormalized: string): CatalogPrinting[]
}

export function createScanCatalogLookup(): ScanCatalogLookup {
  const byName = new Map<string, CatalogPrinting[]>()
  return {
    findPrintingsByName(game, nameNormalized) {
      const key = `${game}\u0000${nameNormalized}`
      const cached = byName.get(key)
      if (cached) return cached
      const rows = catalogDb.findPrintingsByName(game, nameNormalized)
      byName.set(key, rows)
      return rows
    },
  }
}

export function pricingDatasetOrigins(): string[] {
  const override = process.env.EXPO_PUBLIC_PRICING_DATASET_BASE_URL?.trim()
  if (override) return [override.replace(/\/+$/, "")]
  return prereleaseBuild() ? [PROD_DATASET_ORIGIN, PREVIEW_DATASET_ORIGIN] : [PROD_DATASET_ORIGIN]
}

export function pricingDatasetOrigin(): string {
  return pricingDatasetOrigins()[0]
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
): Promise<
  { status: "not_modified" } | { status: "ok"; data: unknown; etag?: string; origin: string }
> {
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
        origin: origins[index],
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
  failed: boolean
}

const IDLE_SNAPSHOT: CatalogSnapshot = {
  syncing: false,
  printingsSyncing: false,
  version: 0,
  failed: false,
}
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

const setMetaCache = new Map<string, { raw: string | undefined; map: Map<string, unknown> }>()

function setMeta<T>(
  game: string,
  suffix: string,
  isValue: (value: unknown) => value is T,
): Map<string, T> {
  const key = metaKey(game, suffix)
  const raw = catalogDb.getMeta(key)
  const cached = setMetaCache.get(key)
  if (cached && cached.raw === raw) return cached.map as Map<string, T>
  const map = new Map<string, T>()
  if (raw) {
    try {
      for (const [code, value] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) {
        if (isValue(value)) map.set(code.toLowerCase(), value)
      }
    } catch {
      map.clear()
    }
  }
  setMetaCache.set(key, { raw, map })
  return map
}

export function storeCatalogSetYears(game: string, setYears: Record<string, number>) {
  catalogDb.setMeta(metaKey(game, META_SET_YEARS), JSON.stringify(setYears))
}

export function catalogSetYears(game: string): Map<string, number> {
  return setMeta(game, META_SET_YEARS, (year): year is number => Number.isFinite(year))
}

export function storeCatalogSetBorders(game: string, setBorders: Record<string, string[]>) {
  catalogDb.setMeta(metaKey(game, META_SET_BORDERS), JSON.stringify(setBorders))
}

export function catalogSetBorders(game: string): Map<string, string[]> {
  return setMeta(game, META_SET_BORDERS, (colors): colors is string[] => Array.isArray(colors))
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

export function catalogPrintingsAsOf(game: string): number | undefined {
  const asOf = Date.parse(catalogDb.getMeta(`printings:${game}:version`) ?? "")
  return Number.isFinite(asOf) && asOf > 0 ? asOf : undefined
}

export function catalogVersion(game: string): number {
  return catalogSnapshot(game).version
}

type CatalogSyncMode = "manifest" | "legacy"
type CatalogSyncOutcome = "ok" | "error"

function emitCatalogSyncCompleted(
  consentRevision: number | undefined,
  metrics: {
    game: string
    mode: CatalogSyncMode
    printingsUpdated: boolean
    pricesUpdated: boolean
    fetchMs: number
    sqliteMs: number
    totalMs: number
    outcome: CatalogSyncOutcome
  },
) {
  if (consentRevision === undefined || consentRevision !== analyticsConsentRevision()) return
  captureAnalytics("catalog_sync_completed", {
    ...metrics,
    fetchMs: Math.max(0, Math.round(metrics.fetchMs)),
    sqliteMs: Math.max(0, Math.round(metrics.sqliteMs)),
    totalMs: Math.max(0, Math.round(metrics.totalMs)),
  })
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
  if (!supportsCardPricing(game)) return { printingsUpdated: false, pricesUpdated: false }
  const fetcher = options.fetcher ?? fetch
  const now = options.now ?? Date.now()
  const pricesMaxAgeMs = options.pricesMaxAgeMs ?? PRICES_MAX_AGE_MS
  const consentRevision = analyticsConsentRevision()

  const manifestFailedAt = metaKey(game, META_MANIFEST_FAILED_AT)
  if (
    CATALOG_MANIFEST_GAMES.has(game) &&
    ((!options.pricesOnly && !catalogDb.hasPrintings(game)) ||
      checkIsStale(manifestFailedAt, MANIFEST_CHECK_MS, now))
  ) {
    const fromManifest = await syncFromManifest(game, {
      fetcher,
      now,
      force: Boolean(options.force),
      pricesOnly: Boolean(options.pricesOnly),
      consentRevision,
    })
    if (fromManifest) {
      updateCatalogSnapshot(game, { failed: false })
      return fromManifest
    }
    catalogDb.setMeta(manifestFailedAt, String(now))
  }

  const printingsStale =
    !options.pricesOnly &&
    (options.force ||
      checkIsStale(
        metaKey(game, printingsMetaSuffix(game, "checked_at")),
        PRINTINGS_MAX_AGE_MS,
        now,
      ))
  const pricesStale =
    options.force || checkIsStale(metaKey(game, META_PRICES_CHECKED_AT), pricesMaxAgeMs, now)
  if (!printingsStale && !pricesStale) return { printingsUpdated: false, pricesUpdated: false }

  updateCatalogSnapshot(game, { syncing: true, printingsSyncing: printingsStale, failed: false })
  try {
    return await fetchStaleCatalog(game, {
      printingsStale,
      pricesStale,
      force: Boolean(options.force),
      fetcher,
      now,
      consentRevision,
    })
  } catch (error) {
    updateCatalogSnapshot(game, { failed: true })
    throw error
  } finally {
    updateCatalogSnapshot(game, { syncing: false, printingsSyncing: false })
  }
}

async function storePrintingsPack(game: string, data: unknown) {
  const pack = decodeMtgPrintingsPack(data)
  const version = pack.version
  const splitCardIds = pack.splitCardIds
  const { setYears, setBorders } = pack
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
    variant: item.variant,
    artHash: item.artHash,
    faceSignature: item.faceSignature,
  }))
  pack.printings.length = 0
  if (rows.length === 0) throw new Error("Catalog printings pack is empty")
  await catalogDb.replacePrintingsAsync(game, rows, version)
  rows.length = 0
  catalogDb.setMeta(metaKey(game, META_SPLIT_CARD_IDS), JSON.stringify(splitCardIds))
  storeCatalogSetYears(game, setYears)
  storeCatalogSetBorders(game, setBorders)
  updateCatalogSnapshot(game, { version: catalogVersion(game) + 1 })
}

async function storePricesPack(game: string, data: unknown) {
  const pack = decodeMtgPricesPack(data)
  const asOf = pack.asOf
  const ckOutOfStock = pack.ckOutOfStock
  const ckNames = pack.ckNames
  const updatedAt = new Date(asOf).toISOString()
  const rows: CatalogPrice[] = []
  const conditionRows: CatalogStoreCondition[] = []
  let hasManaPool = false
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
    if (entry.usdReverseHoloCents !== undefined) {
      rows.push({
        game,
        printingId: entry.printingId,
        finish: "reverse_holo",
        source: "tcgplayer",
        currency: "USD",
        retailCents: entry.usdReverseHoloCents,
        updatedAt,
      })
    }
    if (entry.usdFirstEdCents !== undefined) {
      rows.push({
        game,
        printingId: entry.printingId,
        finish: "first_ed",
        source: "tcgplayer",
        currency: "USD",
        retailCents: entry.usdFirstEdCents,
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
      hasManaPool = true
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
      hasManaPool = true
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
    if (
      entry.ckNmCents !== undefined ||
      entry.ckLpCents !== undefined ||
      entry.ckAnyCents !== undefined
    ) {
      conditionRows.push({
        game,
        printingId: entry.printingId,
        store: "cardkingdom",
        ...(entry.ckNmCents !== undefined ? { nmCents: entry.ckNmCents } : {}),
        ...(entry.ckNmQty !== undefined ? { nmQty: entry.ckNmQty } : {}),
        ...(entry.ckLpCents !== undefined ? { lpCents: entry.ckLpCents } : {}),
        ...(entry.ckLpQty !== undefined ? { lpQty: entry.ckLpQty } : {}),
        ...(entry.ckAnyCents !== undefined ? { anyCents: entry.ckAnyCents } : {}),
        ...(entry.ckAnyQty !== undefined ? { anyQty: entry.ckAnyQty } : {}),
      })
    }
    if (entry.mpNmCents !== undefined || entry.mpAnyCents !== undefined) {
      hasManaPool = true
      const lpCandidates = [
        entry.mpNmCents,
        entry.mpCents,
        entry.mpFoilCents,
        entry.mpEtchedCents,
      ].filter((value): value is number => value !== undefined && value > 0)
      const lpCents = lpCandidates.length > 0 ? Math.min(...lpCandidates) : undefined
      conditionRows.push({
        game,
        printingId: entry.printingId,
        store: "manapool",
        ...(entry.mpNmCents !== undefined ? { nmCents: entry.mpNmCents } : {}),
        ...(lpCents !== undefined ? { lpCents } : {}),
        ...(entry.mpAnyCents !== undefined ? { anyCents: entry.mpAnyCents } : {}),
        ...(entry.mpQty !== undefined
          ? { nmQty: entry.mpQty, lpQty: entry.mpQty, anyQty: entry.mpQty }
          : {}),
      })
    }
  }
  pack.prices.length = 0
  if (rows.length === 0) throw new Error("Catalog prices pack is empty")
  await catalogDb.replacePricesAsync(game, rows)
  rows.length = 0
  await catalogDb.replaceStoreConditionsAsync(game, conditionRows)
  conditionRows.length = 0
  catalogDb.setMeta(metaKey(game, META_CK_OUT_OF_STOCK), JSON.stringify(ckOutOfStock))
  catalogDb.setMeta(metaKey(game, META_CK_NAMES), JSON.stringify(ckNames))
  catalogDb.setMeta(metaKey(game, META_MANA_POOL_PRICED), hasManaPool ? "1" : "0")
  catalogDb.setMeta(metaKey(game, META_PRICES_AS_OF), String(asOf))
  updateCatalogSnapshot(game, { version: catalogVersion(game) + 1 })
}

async function syncFromManifest(
  game: string,
  options: {
    fetcher: typeof fetch
    now: number
    force: boolean
    pricesOnly: boolean
    consentRevision: number | undefined
  },
): Promise<{ printingsUpdated: boolean; pricesUpdated: boolean } | undefined> {
  const { fetcher, now, consentRevision } = options
  const needsPrintings = !options.pricesOnly && !catalogDb.hasPrintings(game)
  const needsPrices = !catalogDb.hasPrices(game)
  if (
    !options.force &&
    !needsPrintings &&
    !needsPrices &&
    !checkIsStale(metaKey(game, META_MANIFEST_CHECKED_AT), MANIFEST_CHECK_MS, now)
  ) {
    return { printingsUpdated: false, pricesUpdated: false }
  }
  const totalStart = performance.now()
  let fetchMs = 0
  let sqliteMs = 0
  let printingsUpdated = false
  let pricesUpdated = false
  const timedFetch = async (origins: readonly string[], path: string, forceBust?: number) => {
    const started = performance.now()
    try {
      return await fetchJsonFromOrigins(origins, path, undefined, fetcher, forceBust)
    } finally {
      fetchMs += performance.now() - started
    }
  }
  try {
    const response = await timedFetch(
      pricingDatasetOrigins(),
      catalogManifestPath(game),
      options.force ? now : undefined,
    )
    if (response.status !== "ok") throw new Error("Catalog manifest was not returned")
    const manifest = decodeCatalogManifest(response.data)
    const changed = (kind: CatalogPackKind) =>
      catalogDb.getMeta(metaKey(game, META_PACK_ID[kind])) !== manifest[kind]
    const loadPack = async (kind: CatalogPackKind) => {
      const pack = await timedFetch([response.origin], catalogPackPath(game, kind, manifest[kind]))
      if (pack.status !== "ok") throw new Error("Catalog pack was not returned")
      return pack.data
    }

    const shouldUpdatePrintings = !options.pricesOnly && (needsPrintings || changed("printings"))
    const shouldUpdatePrices = needsPrices || changed("prices")
    if (shouldUpdatePrintings || shouldUpdatePrices) {
      updateCatalogSnapshot(game, {
        syncing: true,
        printingsSyncing: shouldUpdatePrintings,
        failed: false,
      })
      try {
        if (shouldUpdatePrintings) {
          const printingsData = await loadPack("printings")
          const sqliteStart = performance.now()
          try {
            await storePrintingsPack(game, printingsData)
            catalogDb.setMeta(metaKey(game, META_PACK_ID.printings), manifest.printings)
          } finally {
            sqliteMs += performance.now() - sqliteStart
          }
          printingsUpdated = true
          updateCatalogSnapshot(game, { printingsSyncing: false })
        }
        if (shouldUpdatePrices) {
          const pricesData = await loadPack("prices")
          const sqliteStart = performance.now()
          try {
            await storePricesPack(game, pricesData)
            catalogDb.setMeta(metaKey(game, META_PACK_ID.prices), manifest.prices)
          } finally {
            sqliteMs += performance.now() - sqliteStart
          }
          pricesUpdated = true
        }
      } finally {
        updateCatalogSnapshot(game, { syncing: false, printingsSyncing: false })
      }
    }
    catalogDb.setMeta(metaKey(game, META_PRICES_AS_OF), String(manifest.pricesAsOf))
    if (!options.pricesOnly) {
      catalogDb.setMeta(metaKey(game, META_MANIFEST_CHECKED_AT), String(now))
    }
    emitCatalogSyncCompleted(consentRevision, {
      game,
      mode: "manifest",
      printingsUpdated,
      pricesUpdated,
      fetchMs,
      sqliteMs,
      totalMs: performance.now() - totalStart,
      outcome: "ok",
    })
    return { printingsUpdated, pricesUpdated }
  } catch {
    emitCatalogSyncCompleted(consentRevision, {
      game,
      mode: "manifest",
      printingsUpdated,
      pricesUpdated,
      fetchMs,
      sqliteMs,
      totalMs: performance.now() - totalStart,
      outcome: "error",
    })
    return undefined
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
    consentRevision: number | undefined
  },
): Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }> {
  const { fetcher, now, consentRevision } = options
  const origins = pricingDatasetOrigins()
  const totalStart = performance.now()
  let fetchMs = 0
  let sqliteMs = 0
  let printingsUpdated = false
  let pricesUpdated = false
  const timedFetch = async (path: string, etag: string | undefined) => {
    const started = performance.now()
    try {
      return await fetchJsonFromOrigins(
        origins,
        path,
        etag,
        fetcher,
        options.force ? now : undefined,
      )
    } finally {
      fetchMs += performance.now() - started
    }
  }

  try {
    if (options.printingsStale) {
      try {
        const prevEtag =
          !options.force && catalogDb.hasPrintings(game)
            ? catalogDb.getMeta(metaKey(game, printingsMetaSuffix(game, "etag")))
            : undefined
        const revision = systemCommerceCapabilities(game).printingsPackRevision
        const packPath = revision
          ? `${printingsPackPath(game)}?v=${revision}`
          : printingsPackPath(game)
        const response = await timedFetch(packPath, prevEtag)
        if (response.status === "ok") {
          const sqliteStart = performance.now()
          try {
            await storePrintingsPack(game, response.data)
            catalogDb.setMeta(metaKey(game, META_PACK_ID.printings), "")
            catalogDb.setMeta(metaKey(game, META_PRICES_CHECKED_AT), "0")
            if (response.etag) {
              catalogDb.setMeta(metaKey(game, printingsMetaSuffix(game, "etag")), response.etag)
            }
          } finally {
            sqliteMs += performance.now() - sqliteStart
          }
          printingsUpdated = true
        }
        catalogDb.setMeta(metaKey(game, printingsMetaSuffix(game, "checked_at")), String(now))
      } finally {
        updateCatalogSnapshot(game, { printingsSyncing: false })
      }
    }

    if (options.pricesStale || printingsUpdated) {
      const prevEtag =
        !options.force && catalogDb.hasPrices(game)
          ? catalogDb.getMeta(metaKey(game, META_PRICES_ETAG))
          : undefined
      const response = await timedFetch(pricesPackPath(game), prevEtag)
      if (response.status === "ok") {
        const sqliteStart = performance.now()
        try {
          await storePricesPack(game, response.data)
          catalogDb.setMeta(metaKey(game, META_PACK_ID.prices), "")
          if (response.etag) catalogDb.setMeta(metaKey(game, META_PRICES_ETAG), response.etag)
        } finally {
          sqliteMs += performance.now() - sqliteStart
        }
        pricesUpdated = true
      }
      catalogDb.setMeta(metaKey(game, META_PRICES_CHECKED_AT), String(now))
    }

    emitCatalogSyncCompleted(consentRevision, {
      game,
      mode: "legacy",
      printingsUpdated,
      pricesUpdated,
      fetchMs,
      sqliteMs,
      totalMs: performance.now() - totalStart,
      outcome: "ok",
    })
    return { printingsUpdated, pricesUpdated }
  } catch (error) {
    emitCatalogSyncCompleted(consentRevision, {
      game,
      mode: "legacy",
      printingsUpdated,
      pricesUpdated,
      fetchMs,
      sqliteMs,
      totalMs: performance.now() - totalStart,
      outcome: "error",
    })
    throw error
  }
}

function supportsFinish(printing: CatalogPrinting, finish: CardFinish): boolean {
  return printing.finishes.length === 0 || printing.finishes.includes(finish)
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

export function uniqueFuzzySetMatch(
  code: string | undefined,
  candidates: readonly Pick<CatalogPrinting, "setCode">[],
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

// why: a token prints its parent set's code (SNC) while Scryfall lists it in that set's token set (tsnc).
export function tokenSetHint(
  hint: CollectorHint,
  printings: readonly CatalogPrinting[],
): CollectorHint {
  const tokenSet = (code: string) => {
    const listed = `t${code.toLowerCase()}`
    return printings.some((printing) => printing.setCode === listed) ? listed : code
  }
  return {
    ...hint,
    ...(hint.setCode ? { setCode: tokenSet(hint.setCode) } : {}),
    ...(hint.candidateSetCodes ? { candidateSetCodes: hint.candidateSetCodes.map(tokenSet) } : {}),
    ...(hint.sessionSets ? { sessionSets: hint.sessionSets.map(tokenSet) } : {}),
  }
}

export function printsSetNumber(printings: readonly CatalogPrinting[], hint: CollectorHint) {
  const { setCode, collectorNumber } = tokenSetHint(hint, printings)
  return Boolean(
    setCode &&
    collectorNumber &&
    printings.some(
      (row) =>
        row.setCode === setCode.toLowerCase() &&
        collectorKey(row.collectorNumber) === collectorKey(collectorNumber),
    ),
  )
}

function tokenStripHint(
  read: CollectorHint,
  lines: readonly string[],
  printings: readonly CatalogPrinting[],
): CollectorHint {
  if (printsSetNumber(printings, read)) return read
  for (let index = 0; index + 1 < lines.length; index += 1) {
    const strip = collectorHintFromCardBottom(lines.slice(index, index + 2), "magic")
    if (printsSetNumber(printings, strip)) return { ...read, ...strip }
  }
  return read
}

const BASIC_LANDS = new Set(["plains", "island", "swamp", "mountain", "forest"])
const TWO_LINE_TAP_SYMBOL_SETS = ["3ed", "sum"]
const ONE_LINE_TAP_SYMBOL_SETS = [
  "4ed",
  "ice",
  "rqs",
  "parl",
  "itp",
  "mir",
  "5ed",
  "tmp",
  "palp",
  "ath",
  "usg",
  "pal99",
  "pal01",
  "pal02",
]
const LAND_WORDING_SETS = {
  tapWords: new Set(["lea", "leb", "2ed", "arn"]),
  tapSymbol: new Set([...TWO_LINE_TAP_SYMBOL_SETS, ...ONE_LINE_TAP_SYMBOL_SETS]),
  tapSymbolOneLine: new Set(ONE_LINE_TAP_SYMBOL_SETS),
  tapSymbolTwoLines: new Set(TWO_LINE_TAP_SYMBOL_SETS),
}

export const isBasicLandName = (name: string) => BASIC_LANDS.has(normalizePrintingName(name))

export function landWordingFits(wording: CollectorHint["landWording"], setCode: string) {
  return !wording || LAND_WORDING_SETS[wording].has(setCode)
}

export function borderCheck(game: string, border: CollectorHint["border"]) {
  const setBorders = border && catalogSetBorders(game)
  return (setCode: string) => {
    const printed = setBorders?.get(setCode)
    return !border || !printed || printed.includes(border)
  }
}

export function scanHintForCard(
  game: string,
  name: string,
  lines: readonly string[],
  lookup?: ScanCatalogLookup,
) {
  const profile = systemCommerceCapabilities(game).scanProfile
  const printed = collectorHintFromCardBottom(lines, profile)
  const landWording =
    profile === "magic" && !printed.setCode && isBasicLandName(name)
      ? landWordingRead(lines)
      : undefined
  const read = landWording ? { ...printed, landWording } : printed
  const token = profile === "magic" && tokenPrintedName(name) !== undefined
  if (read.setCode && !token) return read
  const printings = (lookup ?? catalogDb).findPrintingsByName(game, normalizePrintingName(name))
  const hint = token ? tokenSetHint(tokenStripHint(read, lines, printings), printings) : read
  if (hint.setCode) return hint
  const artist = artistOnCardBottom(printings, lines)
  return artist ? { ...hint, artist } : hint
}

export function resolveScannedPrinting(
  game: string,
  name: string,
  hint: CollectorHint = {},
  options: {
    setLock?: string
    finish?: string
    // why: a guess must come in a locked or read finish, where the default finish only breaks ties.
    finishKnown?: boolean
    condition?: string
    finishLocked?: boolean
    artHash?: string
    faceSignature?: string
    picture?: CardPicture
  } = {},
  lookup?: ScanCatalogLookup,
): ResolvedScanPrinting {
  const normalized = normalizePrintingName(name)
  const allCandidates = (lookup ?? catalogDb).findPrintingsByName(game, normalized)
  const setLock = options.setLock?.trim().toLowerCase()
  const lockedSet =
    tokenPrintedName(name) === undefined
      ? setLock
      : tokenSetHint({ setCode: setLock }, allCandidates).setCode
  const candidates = lockedSet
    ? allCandidates.filter((candidate) => candidate.setCode === lockedSet)
    : allCandidates.filter((candidate) => landWordingFits(hint.landWording, candidate.setCode))
  const requestedFinish = normalizeCardFinish(
    options.finish ?? (hint.isFoilStar ? "foil" : "nonfoil"),
  )
  const readNumber = hint.collectorNumber && collectorKey(hint.collectorNumber)
  // why: session sets back a number read only, so a direct artist read still outranks them.
  const sessionSets = readNumber ? (hint.sessionSets ?? []) : []
  const candidateSets =
    !lockedSet && !hint.setCode
      ? [...(hint.candidateSetCodes ?? []), ...sessionSets].filter((code) =>
          candidates.some((candidate) => candidate.setCode === code.toLowerCase()),
        )
      : []
  // why: in a mixed deck the session holds several sets, so the one that prints the number read wins over the most recent; a session set that lacks it must not override an artist read.
  const matchedCandidateSet =
    candidateSets.find((code) =>
      candidates.some(
        (candidate) =>
          candidate.setCode === code.toLowerCase() &&
          collectorKey(candidate.collectorNumber) === readNumber,
      ),
    ) ??
    (hint.artist
      ? hint.candidateSetCodes?.find((code) =>
          candidates.some((candidate) => candidate.setCode === code.toLowerCase()),
        )
      : candidateSets[0])
  const rawSet = lockedSet ?? hint.setCode?.toLowerCase() ?? matchedCandidateSet?.toLowerCase()
  const preferredSet =
    lockedSet ??
    (rawSet && candidates.some((candidate) => candidate.setCode === rawSet)
      ? rawSet
      : uniqueFuzzySetMatch(rawSet, candidates))
  const collector = hint.collectorNumber && collectorKey(hint.collectorNumber)
  const hintDenominator =
    hint.collectorDenominator?.toLowerCase().replace(/^0+/, "") ||
    (hint.collectorNumber ? collectorDenominatorKey(hint.collectorNumber) : undefined)
  // why: Scryfall lists some foils as "64★" while the card prints 64, so the finish picks between them.
  const sameNumber = (candidate: CatalogPrinting) =>
    collectorKey(candidate.collectorNumber) === collector
  const sameDenominator = (candidate: CatalogPrinting) =>
    Boolean(
      hintDenominator && collectorDenominatorKey(candidate.collectorNumber) === hintDenominator,
    )
  const sameRatio = (candidate: CatalogPrinting) =>
    Boolean(collector && hintDenominator && sameNumber(candidate) && sameDenominator(candidate))
  const setYears = hint.copyrightYear ? catalogSetYears(game) : undefined

  const borderFits = borderCheck(game, hint.border)

  // why: what the card reads (artist, then copyright year, then a border that can be misread) outranks the sets this session already read, which outrank base-set, priced-set, and finish preferences; without a session set, an unread card falls to the first set code that sorts.
  const readOrder = (candidate: CatalogPrinting) =>
    (hint.artist && candidate.artist === hint.artist ? 0 : 4) +
    (hint.copyrightYear && setYears?.get(candidate.setCode) === hint.copyrightYear ? 0 : 2) +
    (borderFits(candidate.setCode) ? 0 : 1)
  const finishOrder = (candidate: CatalogPrinting) =>
    options.finishKnown && !supportsFinish(candidate, requestedFinish) ? 1 : 0
  const sessionOrder = (candidate: CatalogPrinting) => {
    const index = hint.sessionSets?.indexOf(candidate.setCode) ?? -1
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  const preferenceOrder = (candidate: CatalogPrinting) =>
    (candidate.variant ? 4 : 0) +
    (candidate.tcgplayerId ? 0 : 2) +
    (supportsFinish(candidate, requestedFinish) ? 0 : 1)
  let artHashSelected = false
  let signatureSelected = false
  const pickFrom = (pool: readonly CatalogPrinting[]) => {
    let found: CatalogPrinting | undefined
    const setPool = preferredSet
      ? pool.filter((candidate) => candidate.setCode === preferredSet)
      : pool
    const siblingKey = (candidate: CatalogPrinting) =>
      `${candidate.setCode.toLowerCase()}\u0000${candidate.collectorNumber.toLowerCase()}`
    const singleGroup = (group: readonly CatalogPrinting[]) => {
      const first = group[0]
      if (!first || group.length < 2) return undefined
      const key = siblingKey(first)
      return group.every((candidate) => siblingKey(candidate) === key) ? group : undefined
    }
    let signaturePool: readonly CatalogPrinting[] | undefined
    let collectorMatched = false
    if (collector) {
      const ratioCandidates = hintDenominator ? setPool.filter(sameRatio) : []
      if (ratioCandidates.length === 1) found = ratioCandidates[0]
      else if (ratioCandidates.length >= 2) signaturePool = singleGroup(ratioCandidates)
      if (ratioCandidates.length > 0) collectorMatched = true
      if (!ratioCandidates.length) {
        const numberCandidates = setPool.filter(sameNumber)
        if (numberCandidates.length === 1) found = numberCandidates[0]
        else if (numberCandidates.length >= 2) signaturePool = singleGroup(numberCandidates)
        if (numberCandidates.length > 0) collectorMatched = true
      }
    }
    if (!found && !signaturePool && !collectorMatched) {
      const yearCandidates =
        hint.copyrightYear && setYears
          ? setPool.filter((candidate) => setYears.get(candidate.setCode) === hint.copyrightYear)
          : []
      const artistCandidates = hint.artist
        ? setPool.filter((candidate) => candidate.artist === hint.artist)
        : []
      signaturePool =
        singleGroup(yearCandidates) ??
        singleGroup(artistCandidates) ??
        singleGroup(preferredSet ? setPool : pool)
    }
    const bySignature = pickClosestFaceSignature(signaturePool ?? [], options.faceSignature)
    if (bySignature) {
      found = bySignature.printing
      signatureSelected = true
    }
    if (!found && preferredSet && collector) {
      const numbered = pool.filter(
        (candidate) => candidate.setCode === preferredSet && sameNumber(candidate),
      )
      const variantMatched = hint.variantHint
        ? numbered.filter((candidate) => matchesVariantHint(candidate.variant, hint.variantHint!))
        : []
      const byArt = variantMatched.length
        ? (pickClosestArtHash(variantMatched, options.artHash) ??
          pickClosestArtHash(
            numbered.filter((candidate) => Boolean(candidate.variant)),
            options.artHash,
          ))
        : pickClosestArtHash(numbered, options.artHash)
      if (byArt) {
        found = byArt
        artHashSelected = true
      } else if (variantMatched.length) {
        found = variantMatched.find(sameRatio) ?? variantMatched[0]
      } else {
        found = numbered.find(sameRatio) ?? numbered[0]
      }
    }
    if (!found && !collector && options.artHash) {
      const artBase = preferredSet ? setPool : pool
      const variantArt = hint.variantHint
        ? artBase.filter((candidate) => matchesVariantHint(candidate.variant, hint.variantHint!))
        : []
      const byArt =
        (variantArt.length ? pickClosestArtHash(variantArt, options.artHash, 4) : undefined) ??
        pickClosestArtHash(artBase, options.artHash, 4)
      if (byArt) {
        found = byArt
        artHashSelected = true
      }
    }
    if (!found && hintDenominator && collector) {
      found = pool.find(sameRatio)
    }
    if (!found && preferredSet) {
      found = pool.find((candidate) => candidate.setCode === preferredSet)
    }
    if (!found && collector) {
      found = pool.find(sameNumber)
    }
    if (!found && hintDenominator) {
      found = pool.find(sameDenominator)
    }
    if (!found && !lockedSet) {
      found = pool[0]
    }
    return found
  }

  const readPick = pickFrom(
    [...candidates].sort(
      (a, b) =>
        readOrder(a) - readOrder(b) ||
        finishOrder(a) - finishOrder(b) ||
        sessionOrder(a) - sessionOrder(b) ||
        preferenceOrder(a) - preferenceOrder(b),
    ),
  )

  const codeRead = Boolean(
    readPick && preferredSet && readPick.setCode === preferredSet && sameNumber(readPick),
  )
  // why: a foil star means some kind of foil, so etched printings stay in; a finish the player locked must match.
  const fitsKnownFinish = (candidate: CatalogPrinting) =>
    supportsFinish(candidate, requestedFinish) ||
    (requestedFinish === "foil" && !options.finishLocked && supportsFinish(candidate, "etched"))
  const picturePool = codeRead
    ? candidates.filter((candidate) => printsSameCode(candidate, readPick!))
    : candidates
  const pictureMatch =
    readPick && options.picture
      ? matchPicture(
          options.finishKnown && fitsKnownFinish(readPick)
            ? picturePool.filter(fitsKnownFinish)
            : picturePool,
          options.picture,
          codeRead,
        )
      : undefined
  const printing = pictureMatch?.sure ? pictureMatch.printing : readPick

  const finish = preferredFinish(printing, requestedFinish)
  const price = printing
    ? lookupPrintingPrice(game, printing.printingId, finish, options.condition ?? "NM")
    : {}
  return {
    printing,
    pictureSelected: Boolean(pictureMatch?.sure),
    closestPrintings: pictureMatch?.closest,
    alternates: allCandidates,
    finish,
    price,
    artHashSelected,
    signatureSelected,
    setYears,
  }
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

export function useCatalogSync(game: string, enabled = true) {
  const supported = supportsCardPricing(game)
  const { isConnected } = useNetworkState()
  const devOffline = useDevNetworkOffline()
  const offline = devOffline || isConnected === false
  // why: passive callers (StoreCheckoutSheet) still observe refreshes; `enabled` only skips starting the general sync.
  const snapshot = useSyncExternalStore(
    subscribeCatalog,
    () => catalogSnapshot(game),
    () => catalogSnapshot(game),
  )

  const staleOfflineSyncRef = useRef<Promise<unknown> | undefined>(undefined)

  useEffect(() => {
    if (offline) {
      return () => {
        staleOfflineSyncRef.current = inFlightGeneralSyncs.get(game)
      }
    }
    const stalePending = staleOfflineSyncRef.current
    staleOfflineSyncRef.current = undefined
    if (!enabled || !supported) return
    let cancelled = false
    const pending = ensureCatalogSynced(game)
    pending.catch(() => {
      if (cancelled || !stalePending || pending !== stalePending || catalogDb.hasPrintings(game)) {
        return
      }
      ensureCatalogSynced(game).catch(() => {})
    })
    return () => {
      cancelled = true
    }
  }, [enabled, game, offline, supported])

  const retry = useCallback(() => {
    if (!supported || offline) return
    ensureCatalogSynced(game).catch(() => {})
  }, [game, offline, supported])

  return {
    supported,
    syncing: supported && snapshot.syncing,
    printingsSyncing: supported && snapshot.printingsSyncing,
    version: snapshot.version,
    offline,
    failed: supported && snapshot.failed,
    retry,
  }
}

const catalogAvailabilityCache = new Map<string, { available: boolean; checkedAt: number }>()
const inFlightAvailabilityChecks = new Map<string, Promise<boolean>>()

export function clearCatalogAvailabilityCache() {
  catalogAvailabilityCache.clear()
  inFlightAvailabilityChecks.clear()
}

export async function checkCatalogAvailable(
  game: string,
  options: { fetcher?: typeof fetch; now?: number } = {},
): Promise<boolean> {
  if (!supportsCardPricing(game)) return false
  if (catalogDb.hasPrintings(game)) return true
  if (!CATALOG_MANIFEST_GAMES.has(game)) return false

  const origins = pricingDatasetOrigins()
  const now = options.now ?? Date.now()
  const cacheKey = `${origins.join("\u0000")}\u0000${game}`
  const cached = catalogAvailabilityCache.get(cacheKey)
  if (cached && now - cached.checkedAt < MANIFEST_CHECK_MS) return cached.available

  const existing = inFlightAvailabilityChecks.get(cacheKey)
  if (existing) return existing

  const fetcher = options.fetcher ?? fetch
  const pending = (async () => {
    try {
      const response = await fetchJsonFromOrigins(
        origins,
        catalogManifestPath(game),
        undefined,
        fetcher,
      )
      if (response.status !== "ok") return { available: false, cacheable: true }
      decodeCatalogManifest(response.data)
      return { available: true, cacheable: true }
    } catch {
      return { available: false, cacheable: false }
    }
  })()
    .then(({ available, cacheable }) => {
      if (cacheable) catalogAvailabilityCache.set(cacheKey, { available, checkedAt: now })
      return available
    })
    .finally(() => {
      if (inFlightAvailabilityChecks.get(cacheKey) === pending) {
        inFlightAvailabilityChecks.delete(cacheKey)
      }
    })
  inFlightAvailabilityChecks.set(cacheKey, pending)
  return pending
}

export function useCatalogAvailable(game: string, enabled = true): boolean {
  const localAvailable = enabled && supportsCardPricing(game) && catalogDb.hasPrintings(game)
  const [remoteAvailable, setRemoteAvailable] = useState(false)

  useEffect(() => {
    if (!enabled || localAvailable || !CATALOG_MANIFEST_GAMES.has(game)) {
      setRemoteAvailable(false)
      return
    }
    let cancelled = false
    checkCatalogAvailable(game)
      .then((available) => {
        if (!cancelled) setRemoteAvailable(available)
      })
      .catch(() => {
        if (!cancelled) setRemoteAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [enabled, game, localAvailable])

  return localAvailable || remoteAvailable
}
