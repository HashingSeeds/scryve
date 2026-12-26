import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import {
  compressScryfallImagePath,
  encodeFinishes,
  encodeRarity,
  MANA_POOL_PRICE_COLUMN,
  MTG_PRICES_PATH,
  MTG_PRINTINGS_PATH,
  type MtgPricesPack,
  type MtgPriceTuple,
  type MtgPrintingsPack,
  type MtgPrintingTuple,
  parsePriceCents,
  tokenPrintingName,
  trimPriceTuple,
} from "../../../convex/lib/cardPricing"
import { objectRecord, SCRYFALL_BASE_URL, SCRYFALL_HEADERS } from "../../../convex/lib/scryfall"

import { mirrorOrigin } from "./index"

const DEFAULT_CARDS_BULK_URL = `${SCRYFALL_BASE_URL}/bulk-data/default-cards`
const CARD_KINGDOM_PRICELIST_URL = "https://api.cardkingdom.com/api/v2/pricelist"
const MANA_POOL_SINGLES_URL = "https://manapool.com/api/v1/prices/singles"
const MIN_PRINTINGS = 50_000
const MIN_PRICES = 40_000

const SPLIT_LAYOUTS = new Set(["split", "aftermath"])

const TOKEN_LAYOUTS = new Set(["token", "double_faced_token"])

const SKIPPED_LAYOUTS = new Set(["emblem", "art_series", "vanguard", "scheme", "planar"])

type Fetch = typeof fetch

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  minPrintings?: number
  minPrices?: number
  fetch?: Fetch
  report?: (entry: Record<string, unknown>) => void
}

interface CardKingdomEntry {
  name?: string
  retailCents?: number
  foilRetailCents?: number
  buylistCents?: number
  foilBuylistCents?: number
  outOfStock?: boolean
  foilOutOfStock?: boolean
  qty?: number
  foilQty?: number
  nmCents?: number
  nmQty?: number
  lpCents?: number
  lpQty?: number
  anyCents?: number
  anyQty?: number
}

interface ManaPoolEntry {
  cents?: number
  foilCents?: number
  etchedCents?: number
  belowLpCents?: number
  nmCents?: number
  anyCents?: number
  qty?: number
}

const LOW_STOCK_LIMIT = 4

async function defaultCardsBulkFile(fetcher: Fetch) {
  const response = await fetcher(DEFAULT_CARDS_BULK_URL, {
    headers: SCRYFALL_HEADERS,
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`Scryfall default-cards bulk data failed with status ${response.status}`)
  }
  const record = objectRecord(await response.json())
  const version = record?.updated_at
  const downloadUrl = record?.jsonl_download_uri
  if (typeof version !== "string" || typeof downloadUrl !== "string") {
    throw new Error("Scryfall default-cards bulk data is missing updated_at or jsonl_download_uri")
  }
  if (new URL(downloadUrl).protocol !== "https:") {
    throw new Error("Scryfall bulk download must use HTTPS")
  }
  return { version, downloadUrl }
}

async function* jsonLines(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffered = ""
  for await (const chunk of body.pipeThrough(new DecompressionStream("gzip"))) {
    buffered += decoder.decode(chunk, { stream: true })
    const lines = buffered.split("\n")
    buffered = lines.pop() ?? ""
    for (const line of lines) if (line.trim()) yield line
  }
  buffered += decoder.decode()
  if (buffered.trim()) yield buffered
}

interface CardKingdomFinishAccumulator {
  inStockRetailCents?: number
  anyRetailCents?: number
  buylistCents?: number
  hasInStockRetail: boolean
  hasOutOfStockRetail: boolean
  hasUnknownOrHighStock: boolean
  inStockQtySum: number
}

function emptyCkFinish(): CardKingdomFinishAccumulator {
  return {
    hasInStockRetail: false,
    hasOutOfStockRetail: false,
    hasUnknownOrHighStock: false,
    inStockQtySum: 0,
  }
}

function mergeCkFinish(
  state: CardKingdomFinishAccumulator,
  retail: number | undefined,
  buylist: number | undefined,
  rawQty: unknown,
) {
  if (buylist !== undefined) state.buylistCents = buylist
  if (retail === undefined || retail <= 0) return
  state.anyRetailCents =
    state.anyRetailCents === undefined ? retail : Math.min(state.anyRetailCents, retail)
  if (rawQty === 0) {
    state.hasOutOfStockRetail = true
    return
  }
  state.hasInStockRetail = true
  const qty =
    typeof rawQty === "number" && Number.isInteger(rawQty) && rawQty > 0 ? rawQty : undefined
  if (state.inStockRetailCents === undefined || retail < state.inStockRetailCents) {
    state.inStockRetailCents = retail
    state.inStockQtySum = qty ?? 0
    state.hasUnknownOrHighStock = qty === undefined || qty >= LOW_STOCK_LIMIT
  } else if (retail === state.inStockRetailCents) {
    if (qty !== undefined) {
      state.inStockQtySum += qty
      if (qty >= LOW_STOCK_LIMIT) state.hasUnknownOrHighStock = true
    } else {
      state.hasUnknownOrHighStock = true
    }
  }
}

function finalizeCkFinish(state: CardKingdomFinishAccumulator) {
  const retailCents = state.hasInStockRetail ? state.inStockRetailCents : state.anyRetailCents
  const outOfStock = !state.hasInStockRetail && state.hasOutOfStockRetail ? true : undefined
  const qty =
    state.hasInStockRetail &&
    !state.hasUnknownOrHighStock &&
    state.inStockQtySum > 0 &&
    state.inStockQtySum < LOW_STOCK_LIMIT
      ? state.inStockQtySum
      : undefined
  return { retailCents, buylistCents: state.buylistCents, outOfStock, qty }
}

const CK_CONDITION_GRADES = ["nm", "ex", "vg", "g"] as const
type CkConditionGrade = (typeof CK_CONDITION_GRADES)[number]

type CkConditionGradesAccumulator = Record<CkConditionGrade, { cents?: number; qty: number }>

function emptyCkConditions(): CkConditionGradesAccumulator {
  return {
    nm: { qty: 0 },
    ex: { qty: 0 },
    vg: { qty: 0 },
    g: { qty: 0 },
  }
}

function mergeCkConditions(
  state: CkConditionGradesAccumulator,
  rawConditions: Record<string, unknown> | null,
) {
  if (!rawConditions) return
  for (const grade of CK_CONDITION_GRADES) {
    const rawQty = rawConditions[`${grade}_qty`]
    const qty = typeof rawQty === "number" && Number.isInteger(rawQty) && rawQty > 0 ? rawQty : 0
    const cents = parsePriceCents(rawConditions[`${grade}_price`])
    if (qty <= 0 || cents === undefined || cents <= 0) continue
    const bucket = state[grade]
    bucket.cents = bucket.cents === undefined ? cents : Math.min(bucket.cents, cents)
    bucket.qty += qty
  }
}

function summarizeCkTier(state: CkConditionGradesAccumulator, grades: readonly CkConditionGrade[]) {
  let cents: number | undefined
  let qtySum = 0
  for (const grade of grades) {
    const bucket = state[grade]
    if (bucket.cents === undefined || bucket.qty <= 0) continue
    cents = cents === undefined ? bucket.cents : Math.min(cents, bucket.cents)
    qtySum += bucket.qty
  }
  const qty = cents !== undefined && qtySum > 0 && qtySum < LOW_STOCK_LIMIT ? qtySum : undefined
  return { cents, qty }
}

export async function fetchCardKingdomPrices(
  fetcher: Fetch = fetch,
): Promise<Map<string, CardKingdomEntry>> {
  const accumulators = new Map<
    string,
    {
      name?: string
      nonfoil: CardKingdomFinishAccumulator
      foil: CardKingdomFinishAccumulator
      conditions: CkConditionGradesAccumulator
    }
  >()
  const response = await fetcher(CARD_KINGDOM_PRICELIST_URL, {
    headers: { "User-Agent": "Scryve/1.0 (https://scryve.app)", "Accept": "application/json" },
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    throw new Error(`Card Kingdom pricelist failed with status ${response.status}`)
  }
  const payload = objectRecord(await response.json())
  if (!Array.isArray(payload?.data)) {
    throw new Error("Card Kingdom pricelist is missing data array")
  }
  const items = payload.data
  for (const item of items) {
    const record = objectRecord(item)
    const scryfallId = record?.scryfall_id
    if (typeof scryfallId !== "string" || !scryfallId) continue
    const isFoil = record?.is_foil === "true" || record?.is_foil === true
    const retail = parsePriceCents(record?.price_retail)
    const buylist = parsePriceCents(record?.price_buy)
    if (retail === undefined && buylist === undefined) continue
    const acc = accumulators.get(scryfallId) ?? {
      nonfoil: emptyCkFinish(),
      foil: emptyCkFinish(),
      conditions: emptyCkConditions(),
    }
    if (retail !== undefined && typeof record?.name === "string") acc.name = record.name
    mergeCkFinish(isFoil ? acc.foil : acc.nonfoil, retail, buylist, record?.qty_retail)
    mergeCkConditions(acc.conditions, objectRecord(record?.condition_values))
    accumulators.set(scryfallId, acc)
  }
  if (accumulators.size === 0) {
    throw new Error("Card Kingdom pricelist returned no usable price entries")
  }
  const byScryfallId = new Map<string, CardKingdomEntry>()
  for (const [scryfallId, acc] of accumulators) {
    const nonfoil = finalizeCkFinish(acc.nonfoil)
    const foil = finalizeCkFinish(acc.foil)
    const nm = summarizeCkTier(acc.conditions, ["nm"])
    const lp = summarizeCkTier(acc.conditions, ["nm", "ex"])
    const any = summarizeCkTier(acc.conditions, CK_CONDITION_GRADES)
    byScryfallId.set(scryfallId, {
      ...(acc.name !== undefined ? { name: acc.name } : {}),
      ...(nonfoil.retailCents !== undefined ? { retailCents: nonfoil.retailCents } : {}),
      ...(foil.retailCents !== undefined ? { foilRetailCents: foil.retailCents } : {}),
      ...(nonfoil.buylistCents !== undefined ? { buylistCents: nonfoil.buylistCents } : {}),
      ...(foil.buylistCents !== undefined ? { foilBuylistCents: foil.buylistCents } : {}),
      ...(nonfoil.outOfStock ? { outOfStock: true } : {}),
      ...(foil.outOfStock ? { foilOutOfStock: true } : {}),
      ...(nonfoil.qty !== undefined ? { qty: nonfoil.qty } : {}),
      ...(foil.qty !== undefined ? { foilQty: foil.qty } : {}),
      ...(nm.cents !== undefined ? { nmCents: nm.cents } : {}),
      ...(nm.qty !== undefined ? { nmQty: nm.qty } : {}),
      ...(lp.cents !== undefined ? { lpCents: lp.cents } : {}),
      ...(lp.qty !== undefined ? { lpQty: lp.qty } : {}),
      ...(any.cents !== undefined ? { anyCents: any.cents } : {}),
      ...(any.qty !== undefined ? { anyQty: any.qty } : {}),
    })
  }
  return byScryfallId
}

function lowerCents(current: number | undefined, value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) return current
  return current === undefined ? value : Math.min(current, value)
}

// why: Mana Pool's cart starts at Lightly Played or better in any finish, and its export lists only cards in stock; when only MP or lower exists we store that fallback price separately.
export async function fetchManaPoolPrices(
  fetcher: Fetch = fetch,
): Promise<Map<string, ManaPoolEntry>> {
  const response = await fetcher(MANA_POOL_SINGLES_URL, {
    headers: { "User-Agent": "Scryve/1.0 (https://scryve.app)", "Accept": "application/json" },
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`Mana Pool prices failed with status ${response.status}`)
  const payload = objectRecord(await response.json())
  if (!Array.isArray(payload?.data)) throw new Error("Mana Pool prices are missing data array")
  const byScryfallId = new Map<string, ManaPoolEntry & { totalQty?: number }>()
  for (const item of payload.data) {
    const record = objectRecord(item)
    const scryfallId = record?.scryfall_id
    if (typeof scryfallId !== "string" || !scryfallId) continue
    const current = byScryfallId.get(scryfallId) ?? {}
    const nm = lowerCents(
      lowerCents(lowerCents(undefined, record?.price_cents_nm), record?.price_cents_nm_foil),
      record?.price_cents_nm_etched,
    )
    const lp = lowerCents(undefined, record?.price_cents_lp_plus)
    const lpFoil = lowerCents(undefined, record?.price_cents_lp_plus_foil)
    const lpEtched = lowerCents(undefined, record?.price_cents_lp_plus_etched)
    const anyRowPrice = lowerCents(
      lowerCents(lowerCents(undefined, record?.price_cents), record?.price_cents_foil),
      record?.price_cents_etched,
    )
    const cents = lowerCents(current.cents, lp)
    const foilCents = lowerCents(current.foilCents, lpFoil)
    const etchedCents = lowerCents(current.etchedCents, lpEtched)
    const nmCents = lowerCents(current.nmCents, nm)
    const belowLpCents = lowerCents(current.belowLpCents, anyRowPrice)
    const anyCents = lowerCents(
      lowerCents(
        lowerCents(lowerCents(lowerCents(current.anyCents, anyRowPrice), lp), lpFoil),
        lpEtched,
      ),
      nm,
    )
    const rowHasPrice =
      nm !== undefined ||
      lp !== undefined ||
      lpFoil !== undefined ||
      lpEtched !== undefined ||
      anyRowPrice !== undefined
    const avail = record?.available_quantity
    const totalQty =
      rowHasPrice && typeof avail === "number" && Number.isInteger(avail) && avail > 0
        ? (current.totalQty ?? 0) + avail
        : current.totalQty
    if (
      cents !== undefined ||
      foilCents !== undefined ||
      etchedCents !== undefined ||
      nmCents !== undefined ||
      belowLpCents !== undefined ||
      anyCents !== undefined
    ) {
      byScryfallId.set(scryfallId, {
        cents,
        foilCents,
        etchedCents,
        nmCents,
        belowLpCents,
        anyCents,
        totalQty,
      })
    }
  }
  const result = new Map<string, ManaPoolEntry>()
  for (const [scryfallId, entry] of byScryfallId) {
    const hasLpPlus =
      entry.cents !== undefined || entry.foilCents !== undefined || entry.etchedCents !== undefined
    result.set(scryfallId, {
      cents: entry.cents,
      foilCents: entry.foilCents,
      etchedCents: entry.etchedCents,
      belowLpCents: hasLpPlus ? undefined : entry.belowLpCents,
      nmCents: entry.nmCents,
      anyCents: entry.anyCents,
      qty:
        entry.totalQty !== undefined && entry.totalQty > 0 && entry.totalQty < LOW_STOCK_LIMIT
          ? entry.totalQty
          : undefined,
    })
  }
  if (result.size === 0) throw new Error("Mana Pool prices returned no usable entries")
  return result
}

const SCRYFALL_VARIANT_LABELS: Readonly<Record<string, string>> = {
  galaxyfoil: "Galaxy Foil",
  surgefoil: "Surge Foil",
  textured: "Textured Foil",
  confettifoil: "Confetti Foil",
  halofoil: "Halo Foil",
  raisedfoil: "Raised Foil",
  oilslick: "Oil Slick Foil",
  stepandcompleat: "Step-and-Compleat Foil",
  fracturefoil: "Fracture Foil",
  ripplefoil: "Ripple Foil",
  gilded: "Gilded Foil",
  doublerainbow: "Double Rainbow Foil",
  rainbowfoil: "Rainbow Foil",
  silverfoil: "Silver Foil",
  firstplacefoil: "First-Place Foil",
  singularityfoil: "Singularity Foil",
  cosmicfoil: "Cosmic Foil",
  neonink: "Neon Ink Foil",
  manafoil: "Mana Foil",
  dragonscalefoil: "Dragonscale Foil",
  serialized: "Serialized",
}

function printingVariant(raw: Record<string, unknown>): string | undefined {
  if (!Array.isArray(raw.promo_types)) return undefined
  for (const entry of raw.promo_types) {
    if (typeof entry !== "string") continue
    const label = SCRYFALL_VARIANT_LABELS[entry.toLowerCase()]
    if (label) return label
  }
  return undefined
}

function printingImagePath(raw: Record<string, unknown>): string {
  const imageUris = objectRecord(raw.image_uris)
  const face = Array.isArray(raw.card_faces) ? objectRecord(raw.card_faces[0]) : null
  const faceUris = objectRecord(face?.image_uris)
  const url =
    (typeof imageUris?.normal === "string" && imageUris.normal) ||
    (typeof faceUris?.normal === "string" && faceUris.normal) ||
    (typeof imageUris?.small === "string" && imageUris.small) ||
    (typeof faceUris?.small === "string" && faceUris.small) ||
    ""
  return compressScryfallImagePath(url)
}

function printingArtist(raw: Record<string, unknown>): string {
  const face = Array.isArray(raw.card_faces) ? objectRecord(raw.card_faces[0]) : null
  const artist = raw.artist ?? face?.artist
  return typeof artist === "string" ? artist : ""
}

// why: Card Kingdom's builder ignores accents and case (Nazgûl finds Nazgul), so only other spellings need its title.
function builderTitleKey(name: string) {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
}

const MIN_BORDER_SHARE = 0.1

// why: Scryfall files a few stray black-bordered cards under white-bordered sets such as Fourth Edition, and counting them would let every black-bordered card match that set.
function setBorderColors(borderCounts: ReadonlyMap<string, ReadonlyMap<string, number>>) {
  return Object.fromEntries(
    [...borderCounts].map(([setCode, counts]) => {
      const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
      const colors = [...counts].filter(([, count]) => count >= total * MIN_BORDER_SHARE)
      return [setCode, colors.map(([color]) => color).sort()]
    }),
  )
}

export async function buildMtgPrintingsAndPrices(
  fetcher: Fetch = fetch,
  report: (entry: Record<string, unknown>) => void = () => {},
): Promise<{
  printingsPack: MtgPrintingsPack
  pricesPack: MtgPricesPack
}> {
  const [{ version, downloadUrl }, ckPrices, mpPrices] = await Promise.all([
    defaultCardsBulkFile(fetcher),
    fetchCardKingdomPrices(fetcher),
    // why: Mana Pool is one store in Buy missing, so an outage there ships the pack without its prices (the app then hides it) instead of holding back every other price.
    fetchManaPoolPrices(fetcher).catch((error: unknown) => {
      report({
        event: "mana_pool_prices_failed",
        error: error instanceof Error ? error.message : "Unknown error",
      })
      return new Map<string, ManaPoolEntry>()
    }),
  ])

  const response = await fetcher(downloadUrl, {
    headers: SCRYFALL_HEADERS,
    signal: AbortSignal.timeout(10 * 60_000),
  })
  if (!response.ok || !response.body) {
    throw new Error(`Scryfall default-cards download failed with status ${response.status}`)
  }

  const sets: Record<string, string> = {}
  const setYears: Record<string, number> = {}
  const borderCounts = new Map<string, Map<string, number>>()
  const rows: MtgPrintingTuple[] = []
  const prices: Record<string, MtgPriceTuple> = {}
  const splitCardIds = new Set<string>()
  const ckOutOfStock: string[] = []
  const ckTitleMatches = new Set<string>()
  const ckTitles = new Map<string, string>()

  for await (const line of jsonLines(response.body)) {
    const raw = objectRecord(JSON.parse(line))
    if (!raw) continue
    if (raw.digital === true) continue
    if (raw.set_type === "memorabilia") continue
    if (typeof raw.layout === "string" && SKIPPED_LAYOUTS.has(raw.layout)) continue
    const isToken = typeof raw.layout === "string" && TOKEN_LAYOUTS.has(raw.layout)
    // why: Scryfall also files helper cards ("Card", "Event") under the token layout.
    if (isToken && !(typeof raw.type_line === "string" && /\bToken\b/.test(raw.type_line))) continue

    const scryfallId = typeof raw.id === "string" ? raw.id : undefined
    const oracleId =
      typeof raw.oracle_id === "string"
        ? raw.oracle_id
        : Array.isArray(raw.card_faces) &&
            typeof objectRecord(raw.card_faces[0])?.oracle_id === "string"
          ? (objectRecord(raw.card_faces[0])?.oracle_id as string)
          : scryfallId
    const printedName = typeof raw.name === "string" ? raw.name : undefined
    const name = printedName && isToken ? tokenPrintingName(printedName) : printedName
    const setCode = typeof raw.set === "string" ? raw.set.toLowerCase() : undefined
    const collectorNumber =
      typeof raw.collector_number === "string" ? raw.collector_number : undefined
    if (!scryfallId || !oracleId || !name || !setCode || !collectorNumber) continue

    if (typeof raw.set_name === "string" && !sets[setCode]) {
      sets[setCode] = raw.set_name
    }
    const releaseYear = Number(
      typeof raw.released_at === "string" ? raw.released_at.slice(0, 4) : NaN,
    )
    if (releaseYear && !setYears[setCode]) setYears[setCode] = releaseYear
    if (typeof raw.border_color === "string" && raw.border_color !== "borderless") {
      const counts = borderCounts.get(setCode) ?? new Map<string, number>()
      counts.set(raw.border_color, (counts.get(raw.border_color) ?? 0) + 1)
      borderCounts.set(setCode, counts)
    }
    const finishes = Array.isArray(raw.finishes)
      ? raw.finishes.filter((entry): entry is string => typeof entry === "string")
      : []
    const tcgplayerId =
      typeof raw.tcgplayer_id === "number" && Number.isFinite(raw.tcgplayer_id)
        ? raw.tcgplayer_id
        : 0

    const variant = printingVariant(raw)
    const row: MtgPrintingTuple = [
      scryfallId,
      oracleId,
      name,
      setCode,
      collectorNumber,
      encodeRarity(typeof raw.rarity === "string" ? raw.rarity : undefined),
      encodeFinishes(finishes),
      tcgplayerId,
      printingImagePath(raw),
      printingArtist(raw),
    ]
    if (variant) row.push(variant)
    rows.push(row)

    const rawPrices = objectRecord(raw.prices)
    const ck = ckPrices.get(scryfallId)
    const mp = mpPrices.get(scryfallId)
    const tuple = trimPriceTuple([
      parsePriceCents(rawPrices?.usd),
      parsePriceCents(rawPrices?.usd_foil),
      parsePriceCents(rawPrices?.usd_etched),
      parsePriceCents(rawPrices?.eur),
      parsePriceCents(rawPrices?.eur_foil),
      ck?.retailCents,
      ck?.foilRetailCents,
      ck?.buylistCents,
      ck?.foilBuylistCents,
      mp?.cents,
      mp?.foilCents,
      mp?.etchedCents,
      ck?.qty,
      ck?.foilQty,
      mp?.qty,
      mp?.belowLpCents,
      ck?.nmCents,
      ck?.nmQty,
      ck?.lpCents,
      ck?.lpQty,
      ck?.anyCents,
      ck?.anyQty,
      mp?.nmCents,
      mp?.anyCents,
    ])
    if (tuple) prices[scryfallId] = tuple
    if (ck?.outOfStock) ckOutOfStock.push(scryfallId)
    if (ck?.foilOutOfStock) ckOutOfStock.push(`${scryfallId}:foil`)
    const split = typeof raw.layout === "string" && SPLIT_LAYOUTS.has(raw.layout)
    if (split) splitCardIds.add(oracleId)
    // why: Card Kingdom's price list names some split cards by front face (Hide) while its builder takes only the full name (Hide // Seek), so a front-face title is no different spelling.
    if (ck?.name && !isToken) {
      const title = builderTitleKey(ck.name)
      if (title === builderTitleKey(name) || title === builderTitleKey(name.split(" // ")[0])) {
        ckTitleMatches.add(oracleId)
      } else if (!ckTitles.has(oracleId)) ckTitles.set(oracleId, ck.name)
    }
  }

  return {
    printingsPack: {
      version,
      sets,
      setYears,
      setBorders: setBorderColors(borderCounts),
      rows,
      splitCardIds: [...splitCardIds].sort(),
    },
    pricesPack: {
      version,
      asOf: Date.now(),
      prices,
      ckOutOfStock,
      ckNames: Object.fromEntries(
        [...ckTitles].filter(([oracleId]) => !ckTitleMatches.has(oracleId)).sort(),
      ),
    },
  }
}

async function uploadPack(
  fetcher: Fetch,
  origin: string,
  token: string,
  path: string,
  gzip: Uint8Array,
) {
  const response = await fetcher(`${origin}${path}`, {
    method: "PUT",
    headers: {
      "authorization": `Bearer ${token}`,
      "content-type": "application/gzip",
      "user-agent": "Scryve pricing sync/1.0",
    },
    body: gzip,
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`Mirror returned status ${response.status} for ${path}`)
}

export async function syncMtgPrintingsAndPrices(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const minPrintings = options.minPrintings ?? MIN_PRINTINGS
  const minPrices = options.minPrices ?? MIN_PRICES

  const { printingsPack, pricesPack } = await buildMtgPrintingsAndPrices(fetcher, report)
  const printingsJson = JSON.stringify(printingsPack)
  const pricesJson = JSON.stringify(pricesPack)
  const printingsGzip = gzipSync(printingsJson, { level: 9 })
  const pricesGzip = gzipSync(pricesJson, { level: 9 })
  const priceCount = Object.keys(pricesPack.prices).length
  // why: installed clients read only the columns before Mana Pool's, so a pack padded with Mana Pool-only rows would replace their prices with fewer.
  const legacyPriceCount = Object.values(pricesPack.prices).filter((tuple) =>
    tuple.slice(0, MANA_POOL_PRICE_COLUMN).some((value) => value !== null),
  ).length

  const result = {
    version: printingsPack.version,
    printings: printingsPack.rows.length,
    prices: priceCount,
    printingsRawBytes: Buffer.byteLength(printingsJson),
    printingsGzipBytes: printingsGzip.byteLength,
    pricesRawBytes: Buffer.byteLength(pricesJson),
    pricesGzipBytes: pricesGzip.byteLength,
  }
  report({ event: "pricing_packs_built", ...result })

  if (printingsPack.rows.length < minPrintings) {
    throw new Error(
      `Refusing to upload ${printingsPack.rows.length} printings; expected at least ${minPrintings}`,
    )
  }
  if (legacyPriceCount < minPrices) {
    throw new Error(`Refusing to upload ${legacyPriceCount} prices; expected at least ${minPrices}`)
  }
  if (options.dryRun) return result

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  await uploadPack(fetcher, origin, options.mirrorToken, MTG_PRINTINGS_PATH, printingsGzip)
  await uploadPack(fetcher, origin, options.mirrorToken, MTG_PRICES_PATH, pricesGzip)
  report({ event: "pricing_packs_uploaded", ...result })
  return result
}

async function main() {
  await syncMtgPrintingsAndPrices({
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
