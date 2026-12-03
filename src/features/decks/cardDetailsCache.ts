import { Image } from "expo-image"
import type { ConvexReactClient } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { localCardDb } from "@/storage/localDb"
import { onStorageClear, storage } from "@/utils/storage"

import { readCardFaces } from "./cardFaces"
import { cardDetailsKey, type DeckCard } from "./deckCards"
import { api } from "../../../convex/_generated/api"
import { readsCardDetails } from "../../../convex/lib/deckRules"
import { systemDefinition } from "../../../convex/lib/systems"

export interface CardDetailStore {
  getString(key: string): string | undefined
  set(key: string, value: string): void
  remove(key: string): void
  addOnValueChangedListener?(listener: (key: string) => void): unknown
}

const DETAILS_KEY = "scryve.cards.details.v1"
const MAX_DETAILS_ENTRIES = 1500

let accessClock = 0

function nextAccessedAt() {
  accessClock = Math.max(Date.now(), accessClock + 1)
  return accessClock
}

function isDetails(value: unknown): value is FocusedCardDetails {
  if (typeof value !== "object" || value === null) return false
  return Object.values(value).every((field) => field === undefined || typeof field === "string")
}

function sanitizeDetails(value: FocusedCardDetails): FocusedCardDetails {
  const clean: Record<string, string> = {}
  for (const [key, field] of Object.entries(value)) {
    if (typeof field === "string") clean[key] = field
  }
  return clean as FocusedCardDetails
}

function parseDetails(raw: string | undefined): FocusedCardDetails | undefined {
  if (!raw) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return isDetails(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function readLegacyCardDetails(): Record<string, FocusedCardDetails> {
  let raw: string | undefined
  try {
    raw = storage.getString(DETAILS_KEY)
  } catch {
    return {}
  }
  if (!raw) return {}
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    try {
      storage.remove(DETAILS_KEY)
    } catch {}
    return {}
  }
  const legacy: Record<string, FocusedCardDetails> = {}
  if (typeof parsed === "object" && parsed !== null) {
    const candidates: [string, FocusedCardDetails][] = []
    for (const [key, value] of Object.entries(parsed)) {
      if (!isDetails(value)) continue
      legacy[key] = value
      candidates.push([key, value])
    }
    if (candidates.length > 0) {
      try {
        const rows: { key: string; payload: string; accessedAt: number }[] = []
        for (const [key, value] of candidates) {
          if (parseDetails(localCardDb.getCardDetail(key)) !== undefined) continue
          const preferred = pendingSqliteDetails.get(key) ?? value
          rows.push({ key, payload: JSON.stringify(preferred), accessedAt: nextAccessedAt() })
        }
        if (rows.length > 0) {
          localCardDb.upsertCardDetails(rows, MAX_DETAILS_ENTRIES)
        }
      } catch (error) {
        console.error("[card-details-cache] failed to migrate legacy details", error)
        return legacy
      }
    }
  }
  try {
    storage.remove(DETAILS_KEY)
  } catch {}
  return legacy
}

const sessionDetails = new WeakMap<CardDetailStore, Map<string, FocusedCardDetails>>()
const watchedStores = new WeakSet<CardDetailStore>()
let writingOwnBlob = false

function detailsFor(store: CardDetailStore): Map<string, FocusedCardDetails> {
  const existing = sessionDetails.get(store)
  if (existing) return existing
  if (!watchedStores.has(store)) {
    watchedStores.add(store)
    store.addOnValueChangedListener?.((key) => {
      if (key === DETAILS_KEY && !writingOwnBlob) sessionDetails.delete(store)
    })
  }
  let parsed: unknown = null
  try {
    parsed = JSON.parse(store.getString(DETAILS_KEY) ?? "null")
  } catch {}
  const entries =
    typeof parsed === "object" && parsed !== null
      ? Object.entries(parsed).filter((entry): entry is [string, FocusedCardDetails] =>
          isDetails(entry[1]),
        )
      : []
  const details = new Map(entries)
  sessionDetails.set(store, details)
  return details
}

let cachedSqliteDetails: Record<string, FocusedCardDetails> | undefined
let cachedSqliteRevision = -1
const pendingSqliteDetails = new Map<string, FocusedCardDetails>()

onStorageClear(() => {
  pendingSqliteDetails.clear()
  cachedSqliteDetails = undefined
})

function sqliteDetailsSnapshot(): Record<string, FocusedCardDetails> {
  const legacy = readLegacyCardDetails()
  const revision = localCardDb.cardDetailsRevision()
  if (cachedSqliteDetails && cachedSqliteRevision === revision) return cachedSqliteDetails
  const merged = new Map<string, FocusedCardDetails>(Object.entries(legacy))
  let loadedFromDb = false
  try {
    for (const row of localCardDb.listCardDetails()) {
      const parsed = parseDetails(row.payload)
      if (!parsed) continue
      merged.delete(row.key)
      merged.set(row.key, parsed)
    }
    loadedFromDb = true
  } catch (error) {
    console.error("[card-details-cache] failed to load", error)
  }
  for (const [key, value] of pendingSqliteDetails) {
    merged.delete(key)
    merged.set(key, value)
  }
  for (const key of merged.keys()) {
    if (merged.size <= MAX_DETAILS_ENTRIES) break
    merged.delete(key)
  }
  const result = Object.fromEntries(merged)
  if (loadedFromDb) {
    cachedSqliteDetails = result
    cachedSqliteRevision = revision
  }
  return result
}

function effectiveStore(store: CardDetailStore | undefined): CardDetailStore | undefined {
  return store ?? (localCardDb.sharesLegacyStorage ? storage : undefined)
}

export function loadCardDetails(store?: CardDetailStore): Record<string, FocusedCardDetails> {
  const blobStore = effectiveStore(store)
  if (blobStore) return Object.fromEntries(detailsFor(blobStore))
  return { ...sqliteDetailsSnapshot() }
}

export function saveCardDetails(
  entries: Record<string, FocusedCardDetails>,
  store?: CardDetailStore,
): void {
  const blobStore = effectiveStore(store)
  if (!blobStore) {
    const combined = new Map(pendingSqliteDetails)
    for (const [key, value] of Object.entries(entries)) {
      combined.delete(key)
      combined.set(key, sanitizeDetails(value))
    }
    for (const key of combined.keys()) {
      if (combined.size <= MAX_DETAILS_ENTRIES) break
      combined.delete(key)
    }
    const rows = [...combined.entries()].map(([key, value]) => ({
      key,
      payload: JSON.stringify(value),
      accessedAt: nextAccessedAt(),
    }))
    try {
      localCardDb.upsertCardDetails(rows, MAX_DETAILS_ENTRIES)
      pendingSqliteDetails.clear()
      cachedSqliteDetails = undefined
    } catch (error) {
      pendingSqliteDetails.clear()
      for (const [key, value] of combined) pendingSqliteDetails.set(key, value)
      cachedSqliteDetails = undefined
      console.error("[card-details-cache] failed to persist", error)
    }
    return
  }
  const details = detailsFor(blobStore)
  for (const [key, value] of Object.entries(entries)) {
    details.delete(key)
    details.set(key, sanitizeDetails(value))
  }
  for (const key of details.keys()) {
    if (details.size <= MAX_DETAILS_ENTRIES) break
    details.delete(key)
  }
  writingOwnBlob = true
  try {
    blobStore.set(DETAILS_KEY, JSON.stringify(Object.fromEntries(details)))
  } catch (error) {
    console.error("[card-details-cache] failed to persist", error)
  } finally {
    writingOwnBlob = false
  }
}

export function readCardDetail(
  key: string,
  store?: CardDetailStore,
): FocusedCardDetails | undefined {
  const blobStore = effectiveStore(store)
  if (blobStore) return detailsFor(blobStore).get(key)
  const pending = pendingSqliteDetails.get(key)
  if (pending) return pending
  const legacy = readLegacyCardDetails()
  if (cachedSqliteDetails && cachedSqliteRevision === localCardDb.cardDetailsRevision()) {
    return cachedSqliteDetails[key]
  }
  try {
    return parseDetails(localCardDb.getCardDetail(key)) ?? legacy[key]
  } catch {
    return legacy[key]
  }
}

export function clearCardDetails(store?: CardDetailStore): void {
  const blobStore = effectiveStore(store)
  if (blobStore) {
    sessionDetails.delete(blobStore)
    try {
      blobStore.remove(DETAILS_KEY)
    } catch (error) {
      console.error("[card-details-cache] failed to clear", error)
    }
    return
  }
  try {
    localCardDb.clearCardDetails()
    storage.remove(DETAILS_KEY)
    pendingSqliteDetails.clear()
    cachedSqliteDetails = undefined
  } catch (error) {
    console.error("[card-details-cache] failed to clear", error)
  }
}

/** why: the device's Magic card file leaves out rules text. Only Magic details carry commander rules, and only server ones date them. */
export function partialMagicDetails(details: FocusedCardDetails) {
  return details.commanderEligibility !== undefined && details.commanderRulesUpdatedAt === undefined
}

/**
 * why: Lorcana text cached before the catalog resynced keeps its printed line wraps. Resynced lines are whole
 * abilities, so a line that runs on into lowercase or a "+1", or a long line cut off mid-sentence, marks the old text.
 */
export function staleCardDetails(game: string, details: FocusedCardDetails) {
  if (partialMagicDetails(details)) return true
  // why: Scryfall details cached before Pauper Commander shipped lack its legality, so deck checks would read a banned card as clean; fresh details always carry the field.
  if (
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall" &&
    details.facets === undefined &&
    details.pauperCommanderLegality === undefined
  )
    return true
  if (game !== "lorcana") return false
  const lines = (details.oracleText ?? "").split("\n")
  return lines
    .slice(1)
    .some(
      (next, index) =>
        /^([a-z]|\+\d)/.test(next) ||
        (!/[.)!?:"”]$/.test(lines[index]) && lines[index].split(" ").length > 5),
    )
}

type DetailLookup = {
  key: string
  scryfallId?: string
  catalogCardId?: string
}

function lookupFor(
  card: DeckCard,
  game: string,
  cached: Record<string, FocusedCardDetails>,
  wantsFacets: boolean,
): DetailLookup | undefined {
  const key = cardDetailsKey(card, game)
  const entry = cached[key]
  // why: only catalog cards send facets; Scryfall details never have them, so asking again would loop.
  if (
    entry &&
    !staleCardDetails(game, entry) &&
    (!wantsFacets || card.scryfallId || entry.facets !== undefined)
  )
    return undefined
  if (card.scryfallId) return { key, scryfallId: card.scryfallId }
  const catalogCardId = card.cardId ?? card.printingId ?? card.providerCardId
  if (catalogCardId) return { key, catalogCardId }
  return undefined
}

export async function fetchCardDetails(
  client: Pick<ConvexReactClient, "query" | "action">,
  game: string,
  cards: readonly DeckCard[],
  store?: CardDetailStore,
  retry = true,
): Promise<DetailBatch> {
  const cached = loadCardDetails(store)
  const wantsFacets = readsCardDetails(game)
  const lookups = [
    ...new Map(
      cards
        .flatMap((card) => lookupFor(card, game, cached, wantsFacets) ?? [])
        .map((item) => [item.key, item]),
    ).values(),
  ]
  const waiting = lookups.flatMap((item) => inFlight.get(item.key) ?? [])
  const items = lookups.filter((item) => !inFlight.has(item.key))
  /** why: a failed request another screen started leaves its cards stale, so look them up again once. */
  const retryFailed = async (found: DetailBatch) => {
    const settled = await Promise.allSettled(waiting)
    if (!retry || settled.every((result) => result.status === "fulfilled")) return found
    return [...found, ...(await fetchCardDetails(client, game, cards, store, false))]
  }
  /** why: rows cached before Pauper Commander shipped lack its legality, so one paced byId per stale batch result heals the device entry and the server row; fresh cards keep their lazy load. */
  const healStale = async (found: DetailBatch) => {
    const lookupByKey = new Map(lookups.map((item) => [item.key, item]))
    const stale = found.filter(
      (entry) => staleCardDetails(game, entry.details) && lookupByKey.get(entry.key)?.scryfallId,
    )
    const healed: DetailBatch = []
    for (const entry of stale) {
      try {
        const details = await client.action(api.cards.byId, {
          scryfallId: lookupByKey.get(entry.key)!.scryfallId!,
        })
        healed.push({ key: entry.key, details })
      } catch (error) {
        // why: the lookup allowance bounds the repair burst, and the next fetch retries the rest, so stop at the first refusal.
        if (healed.length) break
        throw error
      }
    }
    if (healed.length)
      saveCardDetails(Object.fromEntries(healed.map((entry) => [entry.key, entry.details])), store)
    return [...found, ...healed]
  }
  if (items.length === 0) return await retryFailed([])
  /** why: detailsBatch rejects more than 400 lookups, so two big versions compared at once must split. */
  const chunks = chunked(items, 400).map((batch) => {
    // why: the chunk promise includes the repairs, so callers waiting on it see healed details too.
    const chunkRequest = client
      .query(api.cards.detailsBatch, { game, items: batch })
      .then((found) => {
        saveCardDetails(Object.fromEntries(found.map((entry) => [entry.key, entry.details])), store)
        return found
      })
      .then((found) => healStale(found))
    for (const item of batch) inFlight.set(item.key, chunkRequest)
    // why: a chunk that settles early must release only its own keys, so overlapping callers keep waiting on healthy chunks.
    return chunkRequest.finally(() => {
      for (const item of batch)
        if (inFlight.get(item.key) === chunkRequest) inFlight.delete(item.key)
    })
  })
  // why: the aggregate must wait for every batch to settle, so a fast failure cannot reject before siblings save their details.
  const outcomes = await Promise.allSettled(chunks)
  const failed = outcomes.find((outcome) => outcome.status === "rejected")
  if (failed) throw failed.reason
  return await retryFailed(
    outcomes.flatMap((outcome) => (outcome.status === "fulfilled" ? outcome.value : [])),
  )
}

type DetailBatch = FunctionReturnType<typeof api.cards.detailsBatch>

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size)
    chunks.push(items.slice(index, index + size))
  return chunks
}

const inFlight = new Map<string, Promise<unknown>>()
const completing = new Map<string, Promise<FocusedCardDetails>>()

/** why: a deck screen that asks for this card meanwhile waits for it instead of finding nothing on the server. */
export function completeCardDetails(
  key: string,
  load: () => Promise<FocusedCardDetails>,
  store?: CardDetailStore,
) {
  const existing = completing.get(key)
  if (existing) return existing
  const request = load().then((details) => {
    saveCardDetails({ [key]: details }, store)
    return details
  })
  completing.set(key, request)
  inFlight.set(key, request)
  void request
    .catch(() => {})
    .finally(() => {
      completing.delete(key)
      if (inFlight.get(key) === request) inFlight.delete(key)
    })
  return request
}

const warmedVersions = new Set<string>()

export async function prefetchCardDetails(
  client: Pick<ConvexReactClient, "query" | "action">,
  input: { game: string; versionId: string; revision: number; cards: readonly DeckCard[] },
  store?: CardDetailStore,
): Promise<void> {
  const versionKey = `${input.game}:${input.versionId}:${input.revision}`
  if (warmedVersions.has(versionKey)) return
  warmedVersions.add(versionKey)
  try {
    const found = await fetchCardDetails(client, input.game, input.cards, store)
    const urls = [
      ...new Set(
        found
          .flatMap((entry) => [
            entry.details.imageUrl,
            entry.details.smallImageUrl,
            ...readCardFaces(entry.details.faceDetails).flatMap((face) => [
              face.imageUrl,
              face.smallImageUrl,
            ]),
          ])
          .filter((url): url is string => Boolean(url)),
      ),
    ]
    if (urls.length > 0 && typeof Image.prefetch === "function") {
      await Image.prefetch(urls, "disk")
    }
  } catch {
    warmedVersions.delete(versionKey)
  }
}
