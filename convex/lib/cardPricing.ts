import { objectRecord } from "./scryfall"

export const MTG_PRINTINGS_PATH = "/datasets/mtg/printings.json"
export const MTG_PRICES_PATH = "/datasets/mtg/prices.json"
export const MTG_PRINTINGS_URL = `https://ygo-images.scryve.sow.care${MTG_PRINTINGS_PATH}`
export const MTG_PRICES_URL = `https://ygo-images.scryve.sow.care${MTG_PRICES_PATH}`

export function printingsPackPath(game: string): string {
  return `/datasets/${game}/printings.json`
}

export function pricesPackPath(game: string): string {
  return `/datasets/${game}/prices.json`
}

const TOKEN_SUFFIX = " Token"

// why: some tokens share a name with a real card (Llanowar Elves), so the Magic pack names tokens apart and name lookups never mix the two.
export const tokenPrintingName = (printedName: string) => `${printedName}${TOKEN_SUFFIX}`

export function tokenPrintedName(name: string): string | undefined {
  return name.endsWith(TOKEN_SUFFIX) ? name.slice(0, -TOKEN_SUFFIX.length) : undefined
}

export type CardCondition = "NM" | "LP" | "MP" | "HP" | "DMG"
export type CheckoutCondition = "NM" | "LP+" | "Any"
export type CardFinish = "nonfoil" | "foil" | "etched" | "reverse_holo" | "first_ed"
export type PriceSource = "tcgplayer" | "cardkingdom" | "cardkingdom_buylist" | "cardmarket"

export const CONDITION_MULTIPLIERS: Record<CardCondition, number> = {
  NM: 1,
  LP: 0.85,
  MP: 0.68,
  HP: 0.5,
  DMG: 0.3,
}

export const FINISH_BIT_NONFOIL = 1
export const FINISH_BIT_FOIL = 2
export const FINISH_BIT_ETCHED = 4
export const FINISH_BIT_REVERSE_HOLO = 8
export const FINISH_BIT_FIRST_ED = 16

export type MtgPrintingTuple = [
  scryfallId: string,
  oracleId: string,
  name: string,
  setCode: string,
  collectorNumber: string,
  rarity: string,
  finishMask: number,
  tcgplayerId: number,
  imagePath: string,
  // why: the artist line is what reads on pre-2015 frames, which print no set code and a collector number too small to read.
  artist: string,
  variant?: string,
  artHash?: string,
  faceSignature?: string,
]

export interface MtgPrintingsPack {
  version: string
  sets: Record<string, string>
  setYears?: Record<string, number>
  // why: the border colors each set printed, so a scanner that reads a border can rule sets out.
  setBorders?: Record<string, string[]>
  rows: MtgPrintingTuple[]
  // why: stores list split and aftermath cards (Fire // Ice) by full name and every other multi-face card by front face, and the rows carry no layout.
  splitCardIds?: string[]
}

export type MtgPriceTuple = (number | null)[]

// why: Mana Pool's three prices come after the nine columns installed clients read, so those clients ignore them.
export const MANA_POOL_PRICE_COLUMN = 9
// why: low-stock counts (1–3) and Mana Pool MP-or-lower fallback prices trail Mana Pool's LP+ columns for the same reason.
export const STOCK_METADATA_COLUMN = 12
// why: per-store minimum-condition tiers (NM, LP+, Any) trail stock metadata so older clients ignore them.
export const CONDITION_METADATA_COLUMN = 16
// why: non-MTG finish prices (Pokémon Reverse Holo, Yu-Gi-Oh! 1st Edition) trail MTG's columns so MTG packs stay unchanged.
export const EXTRA_FINISH_PRICE_COLUMN = 24

export interface MtgPricesPack {
  version: string
  asOf: number
  prices: Record<string, MtgPriceTuple>
  // why: Card Kingdom prices cards it has none of; its builder skips them. Entries are a printing id, with ":foil" for the foil finish.
  ckOutOfStock?: string[]
  // why: Card Kingdom's builder matches only its own titles, and a few cards (With Great Power . . .) are listed there under another spelling. Keyed by oracle id.
  ckNames?: Record<string, string>
}

export interface DecodedPrinting {
  printingId: string
  cardId: string
  name: string
  setCode: string
  setName: string
  collectorNumber: string
  rarity: string
  finishes: CardFinish[]
  tcgplayerId?: number
  imageUrl?: string
  smallImageUrl?: string
  artist?: string
  variant?: string
  artHash?: string
  faceSignature?: string
}

export interface DecodedPrice {
  printingId: string
  usdCents?: number
  usdFoilCents?: number
  usdEtchedCents?: number
  eurCents?: number
  eurFoilCents?: number
  ckRetailCents?: number
  ckFoilCents?: number
  ckBuylistCents?: number
  ckFoilBuylistCents?: number
  mpCents?: number
  mpFoilCents?: number
  mpEtchedCents?: number
  ckQty?: number
  ckFoilQty?: number
  mpQty?: number
  mpBelowLpCents?: number
  ckNmCents?: number
  ckNmQty?: number
  ckLpCents?: number
  ckLpQty?: number
  ckAnyCents?: number
  ckAnyQty?: number
  mpNmCents?: number
  mpAnyCents?: number
  usdReverseHoloCents?: number
  usdFirstEdCents?: number
}

const SCRYFALL_IMAGE_PREFIX = "https://cards.scryfall.io/"
const RARITY_CODES: Record<string, string> = {
  common: "c",
  uncommon: "u",
  rare: "r",
  mythic: "m",
  special: "s",
  bonus: "b",
}
const RARITY_NAMES: Record<string, string> = {
  c: "common",
  u: "uncommon",
  r: "rare",
  m: "mythic",
  s: "special",
  b: "bonus",
}

export function encodeFinishes(finishes: readonly string[]): number {
  let mask = 0
  for (const finish of finishes) {
    if (finish === "nonfoil") mask |= FINISH_BIT_NONFOIL
    else if (finish === "foil") mask |= FINISH_BIT_FOIL
    else if (finish === "etched") mask |= FINISH_BIT_ETCHED
    else if (finish === "reverse_holo") mask |= FINISH_BIT_REVERSE_HOLO
    else if (finish === "first_ed") mask |= FINISH_BIT_FIRST_ED
  }
  return mask || FINISH_BIT_NONFOIL
}

export function decodeFinishes(mask: number): CardFinish[] {
  const finishes: CardFinish[] = []
  if (mask & FINISH_BIT_NONFOIL) finishes.push("nonfoil")
  if (mask & FINISH_BIT_FOIL) finishes.push("foil")
  if (mask & FINISH_BIT_ETCHED) finishes.push("etched")
  if (mask & FINISH_BIT_REVERSE_HOLO) finishes.push("reverse_holo")
  if (mask & FINISH_BIT_FIRST_ED) finishes.push("first_ed")
  return finishes.length > 0 ? finishes : ["nonfoil"]
}

export function encodeRarity(rarity: string | undefined): string {
  if (!rarity) return "c"
  const trimmed = rarity.trim()
  if (!trimmed) return "c"
  return RARITY_CODES[trimmed.toLowerCase()] ?? trimmed
}

export function decodeRarity(code: string): string {
  return RARITY_NAMES[code] ?? code
}

export function compressScryfallImagePath(imageUrl: string | undefined): string {
  if (!imageUrl) return ""
  if (!imageUrl.startsWith(SCRYFALL_IMAGE_PREFIX)) return imageUrl
  const rest = imageUrl.slice(SCRYFALL_IMAGE_PREFIX.length)
  if (rest.startsWith("normal/")) return rest.slice("normal/".length)
  if (rest.startsWith("small/")) return rest.slice("small/".length)
  return imageUrl
}

export function expandScryfallImageUrls(imagePath: string): {
  imageUrl?: string
  smallImageUrl?: string
} {
  if (!imagePath) return {}
  if (imagePath.startsWith("http://") || imagePath.startsWith("https://")) {
    const smallImageUrl = imagePath.endsWith("/high.webp")
      ? `${imagePath.slice(0, -"/high.webp".length)}/low.webp`
      : imagePath
    return { imageUrl: imagePath, smallImageUrl }
  }
  return {
    imageUrl: `${SCRYFALL_IMAGE_PREFIX}normal/${imagePath}`,
    smallImageUrl: `${SCRYFALL_IMAGE_PREFIX}small/${imagePath}`,
  }
}

export function parsePriceCents(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100)
  }
  if (typeof value !== "string" || value.trim() === "") return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return undefined
  return Math.round(parsed * 100)
}

export function trimPriceTuple(values: readonly (number | undefined)[]): MtgPriceTuple | undefined {
  let end = values.length
  while (end > 0 && values[end - 1] === undefined) end -= 1
  if (end === 0) return undefined
  return values.slice(0, end).map((entry) => entry ?? null)
}

export function decodePriceTuple(printingId: string, tuple: MtgPriceTuple): DecodedPrice {
  const at = (index: number): number | undefined => {
    const value = tuple[index]
    return typeof value === "number" && Number.isFinite(value) ? value : undefined
  }
  return {
    printingId,
    usdCents: at(0),
    usdFoilCents: at(1),
    usdEtchedCents: at(2),
    eurCents: at(3),
    eurFoilCents: at(4),
    ckRetailCents: at(5),
    ckFoilCents: at(6),
    ckBuylistCents: at(7),
    ckFoilBuylistCents: at(8),
    mpCents: at(MANA_POOL_PRICE_COLUMN),
    mpFoilCents: at(MANA_POOL_PRICE_COLUMN + 1),
    mpEtchedCents: at(MANA_POOL_PRICE_COLUMN + 2),
    ckQty: at(STOCK_METADATA_COLUMN),
    ckFoilQty: at(STOCK_METADATA_COLUMN + 1),
    mpQty: at(STOCK_METADATA_COLUMN + 2),
    mpBelowLpCents: at(STOCK_METADATA_COLUMN + 3),
    ckNmCents: at(CONDITION_METADATA_COLUMN),
    ckNmQty: at(CONDITION_METADATA_COLUMN + 1),
    ckLpCents: at(CONDITION_METADATA_COLUMN + 2),
    ckLpQty: at(CONDITION_METADATA_COLUMN + 3),
    ckAnyCents: at(CONDITION_METADATA_COLUMN + 4),
    ckAnyQty: at(CONDITION_METADATA_COLUMN + 5),
    mpNmCents: at(CONDITION_METADATA_COLUMN + 6),
    mpAnyCents: at(CONDITION_METADATA_COLUMN + 7),
    usdReverseHoloCents: at(EXTRA_FINISH_PRICE_COLUMN),
    usdFirstEdCents: at(EXTRA_FINISH_PRICE_COLUMN + 1),
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : []
}

function stringRecord(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(objectRecord(value) ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  )
}

function numberRecord(value: unknown): Record<string, number> {
  return Object.fromEntries(
    Object.entries(objectRecord(value) ?? {}).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]),
    ),
  )
}

export function decodeMtgPrintingsPack(value: unknown): {
  version: string
  printings: DecodedPrinting[]
  splitCardIds: string[]
  setYears: Record<string, number>
  setBorders: Record<string, string[]>
} {
  const record = objectRecord(value)
  if (!record || typeof record.version !== "string" || !Array.isArray(record.rows)) {
    throw new Error("Invalid MTG printings pack")
  }
  const sets = objectRecord(record.sets) ?? {}
  const printings: DecodedPrinting[] = []
  for (const row of record.rows) {
    if (!Array.isArray(row) || row.length < 9) continue
    const [
      printingId,
      cardId,
      name,
      setCode,
      collectorNumber,
      rarityCode,
      finishMask,
      tcgplayerId,
      imagePath,
      artist,
      variant,
      artHash,
      faceSignature,
    ] = row
    if (
      typeof printingId !== "string" ||
      typeof cardId !== "string" ||
      typeof name !== "string" ||
      typeof setCode !== "string" ||
      typeof collectorNumber !== "string" ||
      typeof rarityCode !== "string" ||
      typeof finishMask !== "number" ||
      typeof tcgplayerId !== "number" ||
      typeof imagePath !== "string"
    ) {
      continue
    }
    const rawSetName = sets[setCode]
    const setName = typeof rawSetName === "string" ? rawSetName : setCode.toUpperCase()
    const { imageUrl, smallImageUrl } = expandScryfallImageUrls(imagePath)
    printings.push({
      printingId,
      cardId,
      name,
      setCode,
      setName,
      collectorNumber,
      rarity: decodeRarity(rarityCode),
      finishes: decodeFinishes(finishMask),
      ...(tcgplayerId > 0 ? { tcgplayerId } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
      ...(typeof artist === "string" && artist ? { artist } : {}),
      ...(typeof variant === "string" && variant ? { variant } : {}),
      // why: the hash is a later column, so packs written before it existed still decode.
      ...(typeof artHash === "string" && /^[0-9a-f]{16}$/.test(artHash) ? { artHash } : {}),
      ...(typeof faceSignature === "string" && /^[0-9a-z]+$/.test(faceSignature)
        ? { faceSignature }
        : {}),
    })
  }
  return {
    version: record.version,
    printings,
    splitCardIds: stringList(record.splitCardIds),
    setYears: numberRecord(record.setYears),
    setBorders: Object.fromEntries(
      Object.entries(objectRecord(record.setBorders) ?? {})
        .map(([code, colors]) => [code, stringList(colors)] as const)
        .filter(([, colors]) => colors.length > 0),
    ),
  }
}

export function decodeMtgPricesPack(value: unknown): {
  version: string
  asOf: number
  prices: DecodedPrice[]
  ckOutOfStock: string[]
  ckNames: Record<string, string>
} {
  const record = objectRecord(value)
  const priceMap = objectRecord(record?.prices)
  if (
    !record ||
    typeof record.version !== "string" ||
    typeof record.asOf !== "number" ||
    !priceMap
  ) {
    throw new Error("Invalid MTG prices pack")
  }
  const prices: DecodedPrice[] = []
  for (const [printingId, tuple] of Object.entries(priceMap)) {
    if (!Array.isArray(tuple)) continue
    prices.push(decodePriceTuple(printingId, tuple as MtgPriceTuple))
  }
  return {
    version: record.version,
    asOf: record.asOf,
    prices,
    ckOutOfStock: stringList(record.ckOutOfStock),
    ckNames: stringRecord(record.ckNames),
  }
}

export function priceCentsForFinish(
  price: Omit<DecodedPrice, "printingId"> | undefined,
  finish: string,
  condition: string = "NM",
  source: PriceSource = "tcgplayer",
): number | undefined {
  if (!price) return undefined
  const normalized = finish === "normal" ? "nonfoil" : finish
  let base: number | undefined
  if (source === "cardkingdom_buylist") {
    base =
      normalized === "foil"
        ? price.ckFoilBuylistCents
        : normalized === "nonfoil"
          ? price.ckBuylistCents
          : undefined
  } else if (source === "cardkingdom") {
    base =
      normalized === "foil"
        ? price.ckFoilCents
        : normalized === "nonfoil"
          ? price.ckRetailCents
          : undefined
  } else if (source === "cardmarket") {
    base =
      normalized === "foil"
        ? price.eurFoilCents
        : normalized === "nonfoil"
          ? price.eurCents
          : undefined
  } else {
    base =
      normalized === "etched"
        ? price.usdEtchedCents
        : normalized === "reverse_holo"
          ? price.usdReverseHoloCents
          : normalized === "first_ed"
            ? price.usdFirstEdCents
            : normalized === "foil"
              ? price.usdFoilCents
              : normalized === "nonfoil"
                ? price.usdCents
                : undefined
  }
  if (base === undefined) return undefined
  const multiplier = CONDITION_MULTIPLIERS[condition as CardCondition] ?? 1
  return Math.round(base * multiplier)
}
