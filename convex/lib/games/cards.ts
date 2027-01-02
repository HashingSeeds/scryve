import type { ActionCtx } from "../../_generated/server"
import type { GameSystemId } from "../integrations"

export const MAX_CARD_FACES = 4
export const MAX_CARD_FACETS = 32
export const MAX_CATALOG_BATCH = 25
export const MAX_DATASET_BATCH = 100
const DATASET_REQUEST_TIMEOUT_MS = 120_000
export const SCRYVE_USER_AGENT = "Scryve/1.0 (+https://scryve.sow.care)"

export type CardFace = {
  index: number
  name?: string
  text?: string
  imageUrl?: string
  smallImageUrl?: string
}

export type CardPrinting = {
  provider: string
  providerCardId: string
  printingId: string
  setCode?: string
  collectorNumber?: string
  language?: string
  rarity?: string
  typeLabel?: string
  costLabel?: string
  faces: CardFace[]
}

export type NormalizedCard = {
  game: GameSystemId
  identityNamespace: string
  cardId: string
  name: string
  nameNormalized: string
  category?: string
  facets: Array<{ key: string; value: string }>
  printings: CardPrinting[]
}

export type CatalogCard = {
  game: GameSystemId
  identityNamespace: string
  cardId: string
  name: string
  category?: string
  facets: Array<{ key: string; value: string }>
  providerCardId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  rarity?: string
  typeLabel?: string
  text?: string
  imageUrl?: string
  smallImageUrl?: string
  faces: CardFace[]
}

export type ProviderCards = Promise<{ cards: NormalizedCard[]; status: number }>

export type DatasetCard = Omit<NormalizedCard, "game">

export const datasetCardKey = (card: Pick<DatasetCard, "identityNamespace" | "cardId">) =>
  JSON.stringify([card.identityNamespace, card.cardId])

export type BulkDataset =
  | {
      readonly version: () => Promise<string | null>
      readonly load: (version: string) => Promise<DatasetCard[]>
    }
  | {
      readonly fetch: () => Promise<{ version: string; load: () => DatasetCard[] } | null>
    }

type CatalogSource =
  | {
      readonly search: (ctx: ActionCtx, query: string, includeImages: boolean) => ProviderCards
      readonly byId: (ctx: ActionCtx, cardId: string, includeImages: boolean) => ProviderCards
      readonly bulk?: never
    }
  | { readonly bulk: BulkDataset; readonly search?: never; readonly byId?: never }

export type CardCatalog = CatalogSource & {
  readonly cachedCardComplete?: (card: CatalogCard) => boolean
  /** why: search returns brief cards, so caching one must not erase what a full lookup stored. */
  readonly briefSearchResults?: true
  readonly imageUrl?: (card: {
    printingId?: string
    providerCardId?: string
    cardId?: string
  }) => string | undefined
  readonly seeded?: {
    readonly format: string
    readonly cards: readonly NormalizedCard[]
    readonly owns: (cardId: string) => boolean
    readonly missing: string
  }
}

export function objectRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function stringValue(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

export function stringList(value: unknown) {
  return Array.isArray(value) ? value.flatMap((item) => stringValue(item) ?? []) : []
}

export function finiteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value)))
    return Number(value)
  return undefined
}

export function normalizeCardName(name: string) {
  return name.trim().toLocaleLowerCase("en").replace(/\s+/g, " ")
}

const JAPANESE_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u

export const hasJapaneseScript = (text: string) => JAPANESE_SCRIPT.test(text)

export function nameSearchKey(name: string) {
  return name
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[ぁ-ゖ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) + 0x60))
    .replace(/[\s\p{P}\p{S}]/gu, "")
}

export function rankByName<T>(items: readonly T[], query: string, name: (item: T) => string) {
  const key = nameSearchKey(query)
  const rank = (item: T) => {
    const itemKey = nameSearchKey(name(item))
    if (itemKey === key) return 0
    if (itemKey.startsWith(key)) return 1
    return itemKey.includes(key) ? 2 : 3
  }
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item)
}

export function compact<T>(values: Array<T | undefined>): T[] {
  return values.filter((value): value is T => value !== undefined)
}

export function facet(key: string, value: unknown) {
  const parsed = stringValue(value) ?? finiteNumber(value)?.toString()
  return parsed ? { key, value: parsed } : undefined
}

/** why: catalogs store keywords as one comma-joined facet, and card views link each one on its own line. */
export function facetKeywords(facets: readonly { key: string; value: string }[] | undefined) {
  return facets
    ?.find((candidate) => candidate.key === "keywords")
    ?.value.split(", ")
    .join("\n")
}

export function httpsUrl(value: unknown) {
  const url = stringValue(value)
  return url?.startsWith("https://") ? url : undefined
}

export async function fetchDatasetJson(
  url: string,
  headers?: Record<string, string>,
  graphqlQuery?: string,
): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "User-Agent": SCRYVE_USER_AGENT,
      ...(graphqlQuery ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(graphqlQuery ? { method: "POST", body: JSON.stringify({ query: graphqlQuery }) } : {}),
    signal: AbortSignal.timeout(DATASET_REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw Object.assign(new Error(`Dataset fetch failed: ${url}`), { response })
  return await response.json()
}
