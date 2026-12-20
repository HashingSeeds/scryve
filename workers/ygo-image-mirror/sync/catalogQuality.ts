import type { Fetch } from "./tcgcsv"
import type {
  MtgPricesPack,
  MtgPrintingsPack,
  MtgPrintingTuple,
} from "../../../convex/lib/cardPricing"
import { decodeFaceSignature } from "../../../src/features/decks/faceSignature"

export interface SiblingGroupPolicy {
  groupKey: (row: MtgPrintingTuple) => string
  isEligible: (group: readonly MtgPrintingTuple[]) => boolean
}

export interface CatalogQualityMetrics {
  printings: number
  uniquePrintingIds: number
  duplicatePrintingIds: number
  emptyPrintingIds: number
  sets: number
  missingSetLinks: number
  tcgplayerLinkedRows: number
  imageRows: number
  variantRows: number
  prices: number
  orphanPrices: number
  pricedPrintingRatio: number
  zeroFinishRows: number
  foilRows: number
  multiFinishRows: number
  signatureRows: number
  invalidSignatureRows: number
  eligibleSiblingGroups: number
  eligibleSiblingRows: number
  signedSiblingGroups: number
  partialSiblingGroups: number
  unsignedEligibleGroups: number
  signedIneligibleRows: number
}

export interface CatalogQualityThresholds {
  minPrintings: number
  minPrices: number
  maxPrintingsDropRatio?: number
  maxSetsDropRatio?: number
  maxTcgplayerLinkedDropRatio?: number
  maxPricesDropRatio?: number
  maxFoilRowsDropRatio?: number
  maxSignedGroupsDropRatio?: number
}

export interface CatalogQualityBaseline {
  status: "loaded" | "first_run" | "unavailable"
  version?: string
  reason?: string
  metrics?: CatalogQualityMetrics
}

export interface CatalogQualityReport {
  ok: boolean
  current: CatalogQualityMetrics
  baseline: CatalogQualityBaseline
  deltas?: Partial<Record<keyof CatalogQualityMetrics, number>>
  warnings: string[]
  failures: string[]
}

const DEFAULT_MAX_DROP_RATIOS = {
  printings: 0.03,
  sets: 0.05,
  tcgplayerLinkedRows: 0.05,
  prices: 0.1,
  foilRows: 0.1,
  signedSiblingGroups: 0.05,
} as const

export function measureCatalogQuality(
  printingsPack: MtgPrintingsPack,
  pricesPack?: MtgPricesPack,
  siblingPolicy?: SiblingGroupPolicy,
): CatalogQualityMetrics {
  const rows = printingsPack.rows
  const sets = printingsPack.sets
  const seenIds = new Set<string>()
  let duplicatePrintingIds = 0
  let emptyPrintingIds = 0
  let missingSetLinks = 0
  let tcgplayerLinkedRows = 0
  let imageRows = 0
  let variantRows = 0
  let zeroFinishRows = 0
  let foilRows = 0
  let multiFinishRows = 0
  let signatureRows = 0
  let invalidSignatureRows = 0

  const groups = siblingPolicy ? new Map<string, MtgPrintingTuple[]>() : undefined

  for (const row of rows) {
    const id = row[0]
    if (!id) {
      emptyPrintingIds += 1
    } else if (seenIds.has(id)) {
      duplicatePrintingIds += 1
    } else {
      seenIds.add(id)
    }

    const setCode = row[3]
    if (!setCode || !Object.prototype.hasOwnProperty.call(sets, setCode)) {
      missingSetLinks += 1
    }

    if (row[7] > 0) tcgplayerLinkedRows += 1
    if (row[8]) imageRows += 1
    if (row[10]) variantRows += 1

    const finishes = row[6]
    if (!finishes) {
      zeroFinishRows += 1
    } else {
      if ((finishes & 2) !== 0) foilRows += 1
      if ((finishes & (finishes - 1)) !== 0) multiFinishRows += 1
    }

    const descriptor = row[12]
    if (descriptor) {
      signatureRows += 1
      if (!decodeFaceSignature(descriptor)) {
        invalidSignatureRows += 1
      }
    }

    if (groups && siblingPolicy) {
      const key = siblingPolicy.groupKey(row)
      const list = groups.get(key)
      if (list) list.push(row)
      else groups.set(key, [row])
    }
  }

  let eligibleSiblingGroups = 0
  let eligibleSiblingRows = 0
  let signedSiblingGroups = 0
  let partialSiblingGroups = 0
  let unsignedEligibleGroups = 0
  let signedIneligibleRows = 0

  if (groups && siblingPolicy) {
    for (const group of groups.values()) {
      const signedCount = group.filter((row) => Boolean(row[12])).length
      if (siblingPolicy.isEligible(group)) {
        eligibleSiblingGroups += 1
        eligibleSiblingRows += group.length
        if (signedCount === group.length) signedSiblingGroups += 1
        else if (signedCount === 0) unsignedEligibleGroups += 1
        else partialSiblingGroups += 1
      } else if (signedCount > 0) {
        signedIneligibleRows += signedCount
      }
    }
  }

  const priceKeys = pricesPack ? Object.keys(pricesPack.prices) : []
  let orphanPrices = 0
  for (const key of priceKeys) {
    if (!seenIds.has(key)) orphanPrices += 1
  }

  return {
    printings: rows.length,
    uniquePrintingIds: seenIds.size,
    duplicatePrintingIds,
    emptyPrintingIds,
    sets: Object.keys(sets).length,
    missingSetLinks,
    tcgplayerLinkedRows,
    imageRows,
    variantRows,
    prices: priceKeys.length,
    orphanPrices,
    pricedPrintingRatio: rows.length > 0 ? Number((priceKeys.length / rows.length).toFixed(4)) : 0,
    zeroFinishRows,
    foilRows,
    multiFinishRows,
    signatureRows,
    invalidSignatureRows,
    eligibleSiblingGroups,
    eligibleSiblingRows,
    signedSiblingGroups,
    partialSiblingGroups,
    unsignedEligibleGroups,
    signedIneligibleRows,
  }
}

function checkDropRatio(
  label: string,
  current: number,
  previous: number,
  maxDropRatio: number,
  minBaseline: number,
  failures: string[],
  warnings: string[],
) {
  if (previous < minBaseline) return
  const drop = previous - current
  if (drop <= 0) return
  const ratio = drop / previous
  const pct = (ratio * 100).toFixed(2)
  if (ratio > maxDropRatio) {
    failures.push(
      `${label} dropped by ${drop} (${pct}%, ${previous} -> ${current}), exceeding ${(maxDropRatio * 100).toFixed(1)}% limit`,
    )
  } else if (ratio > maxDropRatio / 2) {
    warnings.push(`${label} dropped by ${drop} (${pct}%, ${previous} -> ${current})`)
  }
}

export function validateCatalogQuality(
  current: CatalogQualityMetrics,
  baseline: CatalogQualityBaseline,
  thresholds: CatalogQualityThresholds,
): CatalogQualityReport {
  const failures: string[] = []
  const warnings: string[] = []

  if (current.printings < thresholds.minPrintings) {
    failures.push(
      `printings count ${current.printings} is below minimum ${thresholds.minPrintings}`,
    )
  }
  if (current.prices < thresholds.minPrices) {
    failures.push(`prices count ${current.prices} is below minimum ${thresholds.minPrices}`)
  }
  if (current.emptyPrintingIds > 0) {
    failures.push(`found ${current.emptyPrintingIds} rows with empty printing IDs`)
  }
  if (current.duplicatePrintingIds > 0) {
    failures.push(`found ${current.duplicatePrintingIds} duplicate printing IDs`)
  }
  if (current.missingSetLinks > 0) {
    failures.push(`found ${current.missingSetLinks} rows referencing missing set codes`)
  }
  if (current.orphanPrices > 0) {
    failures.push(`found ${current.orphanPrices} price entries without matching printings`)
  }
  if (current.zeroFinishRows > 0) {
    failures.push(`found ${current.zeroFinishRows} rows with no encoded finishes`)
  }
  if (current.invalidSignatureRows > 0) {
    failures.push(`found ${current.invalidSignatureRows} rows with invalid face signatures`)
  }
  if (current.partialSiblingGroups > 0) {
    failures.push(
      `found ${current.partialSiblingGroups} inconsistent sibling groups with partial face signatures`,
    )
  }
  if (current.signedIneligibleRows > 0) {
    warnings.push(
      `found ${current.signedIneligibleRows} signed rows outside eligible sibling groups`,
    )
  }

  let deltas: Partial<Record<keyof CatalogQualityMetrics, number>> | undefined
  if (baseline.status === "loaded" && baseline.metrics) {
    const prev = baseline.metrics
    deltas = {
      printings: current.printings - prev.printings,
      sets: current.sets - prev.sets,
      tcgplayerLinkedRows: current.tcgplayerLinkedRows - prev.tcgplayerLinkedRows,
      prices: current.prices - prev.prices,
      foilRows: current.foilRows - prev.foilRows,
      signatureRows: current.signatureRows - prev.signatureRows,
      eligibleSiblingGroups: current.eligibleSiblingGroups - prev.eligibleSiblingGroups,
      signedSiblingGroups: current.signedSiblingGroups - prev.signedSiblingGroups,
    }

    checkDropRatio(
      "printings",
      current.printings,
      prev.printings,
      thresholds.maxPrintingsDropRatio ?? DEFAULT_MAX_DROP_RATIOS.printings,
      100,
      failures,
      warnings,
    )
    checkDropRatio(
      "sets",
      current.sets,
      prev.sets,
      thresholds.maxSetsDropRatio ?? DEFAULT_MAX_DROP_RATIOS.sets,
      20,
      failures,
      warnings,
    )
    checkDropRatio(
      "tcgplayer-linked rows",
      current.tcgplayerLinkedRows,
      prev.tcgplayerLinkedRows,
      thresholds.maxTcgplayerLinkedDropRatio ?? DEFAULT_MAX_DROP_RATIOS.tcgplayerLinkedRows,
      100,
      failures,
      warnings,
    )
    if (prev.prices > 0) {
      checkDropRatio(
        "prices",
        current.prices,
        prev.prices,
        thresholds.maxPricesDropRatio ?? DEFAULT_MAX_DROP_RATIOS.prices,
        100,
        failures,
        warnings,
      )
    }
    checkDropRatio(
      "foil finish rows",
      current.foilRows,
      prev.foilRows,
      thresholds.maxFoilRowsDropRatio ?? DEFAULT_MAX_DROP_RATIOS.foilRows,
      100,
      failures,
      warnings,
    )
    // why: compare complete signed sibling groups rather than raw signature rows so cleaning up legacy partial groups does not look like a regression.
    checkDropRatio(
      "signed sibling groups",
      current.signedSiblingGroups,
      prev.signedSiblingGroups,
      thresholds.maxSignedGroupsDropRatio ?? DEFAULT_MAX_DROP_RATIOS.signedSiblingGroups,
      50,
      failures,
      warnings,
    )
  }

  return {
    ok: failures.length === 0,
    current,
    baseline,
    ...(deltas ? { deltas } : {}),
    warnings,
    failures,
  }
}

function isPrintingsPack(value: unknown): value is MtgPrintingsPack {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    typeof record.version === "string" &&
    typeof record.sets === "object" &&
    record.sets !== null &&
    Array.isArray(record.rows)
  )
}

function isPricesPack(value: unknown): value is MtgPricesPack {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    typeof record.version === "string" &&
    typeof record.prices === "object" &&
    record.prices !== null
  )
}

async function fetchFreshJson(
  fetcher: Fetch,
  origin: string,
  path: string,
  cacheBust: number,
): Promise<
  { status: "ok"; data: unknown } | { status: "not_found" } | { status: "error"; reason: string }
> {
  // why: mirror dataset GETs carry up to 24h edge caching; a cache-busting query bypasses stale CDN while routing on pathname.
  const url = `${origin}${path}?_cb=${cacheBust}`
  try {
    const response = await fetcher(url, {
      method: "GET",
      headers: {
        "accept": "application/json",
        "cache-control": "no-cache",
        "pragma": "no-cache",
      },
      signal: AbortSignal.timeout(30_000),
    })
    if (response.status === 404) return { status: "not_found" }
    if (!response.ok) return { status: "error", reason: `HTTP ${response.status} for ${path}` }
    return { status: "ok", data: (await response.json()) as unknown }
  } catch (error) {
    return {
      status: "error",
      reason: error instanceof Error ? error.message : "Unknown error",
    }
  }
}

export async function loadBaselineCatalogQuality(
  fetcher: Fetch,
  origin: string,
  printingsPath: string,
  pricesPath: string,
  siblingPolicy?: SiblingGroupPolicy,
): Promise<CatalogQualityBaseline> {
  const cacheBust = Date.now()
  const [printingsRes, pricesRes] = await Promise.all([
    fetchFreshJson(fetcher, origin, printingsPath, cacheBust),
    fetchFreshJson(fetcher, origin, pricesPath, cacheBust),
  ])

  if (printingsRes.status === "not_found") {
    return { status: "first_run", reason: `No existing pack at ${printingsPath}` }
  }
  if (printingsRes.status === "error") {
    return { status: "unavailable", reason: printingsRes.reason }
  }
  if (!isPrintingsPack(printingsRes.data)) {
    return { status: "unavailable", reason: `Invalid printings pack payload at ${printingsPath}` }
  }

  const pricesPack =
    pricesRes.status === "ok" && isPricesPack(pricesRes.data) ? pricesRes.data : undefined

  try {
    return {
      status: "loaded",
      version: printingsRes.data.version,
      metrics: measureCatalogQuality(printingsRes.data, pricesPack, siblingPolicy),
    }
  } catch (error) {
    return {
      status: "unavailable",
      reason: error instanceof Error ? error.message : "Failed to measure baseline pack",
    }
  }
}
