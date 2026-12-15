import { Image } from "expo-image"
import type { ConvexReactClient } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { localCardDb } from "@/storage/localDb"
import { onStorageClear, storage } from "@/utils/storage"

import { readCardFaces } from "./cardFaces"
import { cardDetailsKey, cardSection, type DeckCard } from "./deckCards"
import { loadedMagicCards } from "./useMagicCards"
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
  repairAttempted.clear()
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

function mergePreservedFlags(
  existing: FocusedCardDetails | undefined,
  incoming: FocusedCardDetails,
): FocusedCardDetails {
  const clean = sanitizeDetails(incoming)
  if (existing?.hasUncommonPrinting === "true" && clean.hasUncommonPrinting === undefined) {
    return { ...clean, hasUncommonPrinting: "true" }
  }
  return clean
}

export function saveCardDetails(
  entries: Record<string, FocusedCardDetails>,
  store?: CardDetailStore,
): void {
  const blobStore = effectiveStore(store)
  if (!blobStore) {
    const existing = cachedSqliteDetails
    const combined = new Map(pendingSqliteDetails)
    for (const [key, value] of Object.entries(entries)) {
      const prior =
        combined.get(key) ?? existing?.[key] ?? parseDetails(localCardDb.getCardDetail(key))
      combined.delete(key)
      combined.set(key, mergePreservedFlags(prior, value))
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
    const prior = details.get(key)
    details.delete(key)
    details.set(key, mergePreservedFlags(prior, value))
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
  repairAttempted.clear()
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

const COMMANDER_RULES_TTL_MS = 24 * 60 * 60 * 1000

/**
 * why: details cached before a set's release or a ban-list change keep flagging cards Scryfall now
 * calls legal, so a non-legal flag older than the server's freshness window re-verifies once a day.
 */
export function staleCommanderLegality(details: FocusedCardDetails) {
  return (
    details.commanderLegality !== undefined &&
    details.commanderLegality !== "legal" &&
    !(Date.parse(details.commanderRulesUpdatedAt ?? "") >= Date.now() - COMMANDER_RULES_TTL_MS)
  )
}

function missingPauperCommanderLegality(
  game: string,
  details: FocusedCardDetails,
  format?: string,
) {
  return (
    format === "paupercommander" &&
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall" &&
    details.facets === undefined &&
    details.pauperCommanderLegality === undefined
  )
}

function stalePauperCommanderLegality(
  game: string,
  details: FocusedCardDetails,
  format?: string,
  section?: string,
) {
  if (
    format !== "paupercommander" ||
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider !== "scryfall" ||
    details.facets !== undefined ||
    details.pauperCommanderLegality === undefined
  )
    return false
  const flagged =
    details.pauperCommanderLegality === "banned" ||
    (section !== "commander" && details.pauperCommanderLegality !== "legal")
  return (
    flagged &&
    !(Date.parse(details.commanderRulesUpdatedAt ?? "") >= Date.now() - COMMANDER_RULES_TTL_MS)
  )
}

export function datasetLegalityFreshSince(
  game: string,
  cardName: string | undefined,
  details: FocusedCardDetails,
  format?: string,
  section?: string,
): number | undefined {
  if (
    !cardName ||
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider !== "scryfall"
  )
    return undefined
  const dataset = loadedMagicCards?.()
  if (!dataset || !Number.isFinite(dataset.versionMs)) return undefined
  const updatedAt = Date.parse(details.commanderRulesUpdatedAt ?? "")
  if (Number.isFinite(updatedAt) && updatedAt >= dataset.versionMs) return undefined
  const datasetCard = dataset.byName.get(cardName)
  if (!datasetCard) return undefined
  if (
    details.commanderLegality !== undefined &&
    datasetCard.commanderLegality !== undefined &&
    details.commanderLegality !== datasetCard.commanderLegality
  )
    return dataset.versionMs
  if (
    format === "paupercommander" &&
    section !== "commander" &&
    details.pauperCommanderLegality !== undefined &&
    dataset.knownFormats.has("paupercommander")
  ) {
    const datasetLegal = datasetCard.legalFormats?.includes("paupercommander") ?? false
    if ((details.pauperCommanderLegality === "legal") !== datasetLegal) return dataset.versionMs
  }
  return undefined
}

function needsLegalityRepair(
  game: string,
  details: FocusedCardDetails,
  format?: string,
  section?: string,
  cardName?: string,
) {
  return (
    missingPauperCommanderLegality(game, details, format) ||
    staleCommanderLegality(details) ||
    stalePauperCommanderLegality(game, details, format, section) ||
    datasetLegalityFreshSince(game, cardName, details, format, section) !== undefined
  )
}

/**
 * why: Lorcana text cached before the catalog resynced keeps its printed line wraps. Resynced lines are whole
 * abilities, so a line that runs on into lowercase or a "+1", or a long line cut off mid-sentence, marks the old text.
 */
function staleCatalogFacets(game: string, details: FocusedCardDetails, format?: string) {
  if (details.facets === undefined || !readsCardDetails(game, format)) return false
  const updatedAt = Date.parse(details.facetsUpdatedAt ?? "")
  return !Number.isFinite(updatedAt) || updatedAt < Date.now() - COMMANDER_RULES_TTL_MS
}

function staleNonLegalityDetails(game: string, details: FocusedCardDetails, format?: string) {
  if (partialMagicDetails(details)) return true
  if (staleCatalogFacets(game, details, format)) return true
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

export function staleCardDetails(
  game: string,
  details: FocusedCardDetails,
  format?: string,
  section?: string,
  cardName?: string,
) {
  return (
    staleNonLegalityDetails(game, details, format) ||
    needsLegalityRepair(game, details, format, section, cardName)
  )
}

type DetailLookup = {
  key: string
  scryfallId?: string
  catalogCardId?: string
}

export type FetchCardDetailsOptions = {
  format?: string
  deviceId?: string
}

const REPAIR_BATCH_SIZE = 75
const repairAttempted = new Map<string, number>()
const repairInFlight = new Map<string, Promise<DetailBatch>>()

function repairAttemptedFor(key: string, minUpdatedAt?: number) {
  const attemptedAt = repairAttempted.get(key)
  if (attemptedAt === undefined) return false
  if (attemptedAt < Date.now() - COMMANDER_RULES_TTL_MS) {
    repairAttempted.delete(key)
    return false
  }
  return minUpdatedAt === undefined || attemptedAt >= minUpdatedAt
}

function lookupFor(
  card: DeckCard,
  game: string,
  cached: Record<string, FocusedCardDetails>,
  wantsFacets: boolean,
  format?: string,
): DetailLookup | undefined {
  const key = cardDetailsKey(card, game)
  const entry = cached[key]
  const section = cardSection(card)
  const minUpdatedAt =
    entry !== undefined
      ? datasetLegalityFreshSince(game, card.name, entry, format, section)
      : undefined
  const onlyNeedsLegalityRepair =
    entry !== undefined &&
    !staleNonLegalityDetails(game, entry, format) &&
    needsLegalityRepair(game, entry, format, section, card.name)
  const stale =
    entry !== undefined &&
    staleCardDetails(game, entry, format, section, card.name) &&
    !(onlyNeedsLegalityRepair && repairAttemptedFor(key, minUpdatedAt))
  // why: only catalog cards send facets; Scryfall details never have them, so asking again would loop.
  if (entry && !stale && (!wantsFacets || card.scryfallId || entry.facets !== undefined))
    return undefined
  if (card.scryfallId) return { key, scryfallId: card.scryfallId }
  const catalogCardId = card.cardId ?? card.printingId ?? card.providerCardId
  if (catalogCardId) return { key, catalogCardId }
  return undefined
}

async function fetchCardDetailsInternal(
  client: Pick<ConvexReactClient, "query" | "action">,
  game: string,
  cards: readonly DeckCard[],
  store: CardDetailStore | undefined,
  options: FetchCardDetailsOptions | undefined,
  retry: boolean,
): Promise<DetailBatch> {
  const format = options?.format
  const cached = loadCardDetails(store)
  const wantsFacets = readsCardDetails(game) || Boolean(systemDefinition(game)?.deckAnalysis)
  const cardMeta = new Map<string, { name: string; section: string }>()
  for (const card of cards) {
    const key = cardDetailsKey(card, game)
    const section = cardSection(card)
    const previous = cardMeta.get(key)
    if (!previous || (previous.section === "commander" && section !== "commander"))
      cardMeta.set(key, { name: card.name, section })
  }
  const lookups = [
    ...new Map(
      cards
        .flatMap((card) => lookupFor(card, game, cached, wantsFacets, format) ?? [])
        .map((item) => [item.key, item]),
    ).values(),
  ]
  const waiting = lookups.flatMap((item) => inFlight.get(item.key) ?? [])
  const items = lookups.filter((item) => !inFlight.has(item.key))
  /** why: a failed request another screen started leaves its cards stale, and a format-less request started by deck analysis does not heal Pauper Commander legality, so recheck once after waiting settles. */
  const retryFailed = async (found: DetailBatch) => {
    const settled = await Promise.allSettled(waiting)
    if (!retry) return found
    if (settled.every((result) => result.status === "fulfilled")) {
      if (waiting.length === 0) return found
      const refreshed = loadCardDetails(store)
      const waitedStale = lookups.flatMap((item) => {
        if (!item.scryfallId) return []
        const entry = refreshed[item.key]
        const meta = cardMeta.get(item.key)
        if (!entry) return []
        const minUpdatedAt = datasetLegalityFreshSince(
          game,
          meta?.name,
          entry,
          format,
          meta?.section,
        )
        if (
          repairAttemptedFor(item.key, minUpdatedAt) ||
          !needsLegalityRepair(game, entry, format, meta?.section, meta?.name)
        )
          return []
        return [
          {
            key: item.key,
            scryfallId: item.scryfallId,
            ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
          },
        ]
      })
      if (waitedStale.length === 0) return found
      return [...found, ...(await healStaleItems(waitedStale))]
    }
    return [
      ...found,
      ...(await fetchCardDetailsInternal(client, game, cards, store, options, false)),
    ]
  }
  /** why: rows cached before Pauper Commander shipped lack its legality, and legality flags predate release and ban-list updates, so decks batch-heal stale server rows through Scryfall's 75-card collection endpoint with a device id instead of burning per-card lookup quota. */
  const healStaleItems = async (
    stale: readonly { key: string; scryfallId: string; minUpdatedAt?: number }[],
  ): Promise<DetailBatch> => {
    if (stale.length === 0) return []
    const wantedKeys = new Set(stale.map((entry) => entry.key))
    const waitingRepairs = [
      ...new Set(stale.flatMap((entry) => repairInFlight.get(entry.key) ?? [])),
    ]
    const toRepair = stale.filter(
      (entry) =>
        !repairInFlight.has(entry.key) && !repairAttemptedFor(entry.key, entry.minUpdatedAt),
    )
    let ownRepair: Promise<DetailBatch> | undefined
    if (toRepair.length > 0) {
      const runRepair = async (): Promise<DetailBatch> => {
        const deviceId = options?.deviceId ?? new LocalGameRepository().getDeviceId()
        const healed: DetailBatch = []
        for (const batch of chunked(toRepair, REPAIR_BATCH_SIZE)) {
          try {
            let minUpdatedAt: number | undefined
            for (const entry of batch) {
              if (
                entry.minUpdatedAt !== undefined &&
                (minUpdatedAt === undefined || entry.minUpdatedAt > minUpdatedAt)
              )
                minUpdatedAt = entry.minUpdatedAt
            }
            const refreshed = await client.action(api.cards.byIds, {
              scryfallIds: batch.map((entry) => entry.scryfallId),
              deviceId,
              ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
            })
            const byId = new Map(
              refreshed.map((entry) => [entry.scryfallId.toLowerCase(), entry.details]),
            )
            const attemptedAt = Date.now()
            for (const entry of batch) {
              repairAttempted.set(entry.key, attemptedAt)
              const details = byId.get(entry.scryfallId.toLowerCase())
              if (details) healed.push({ key: entry.key, details })
            }
          } catch (error) {
            if (healed.length > 0) break
            throw error
          }
        }
        if (healed.length > 0) {
          saveCardDetails(
            Object.fromEntries(healed.map((entry) => [entry.key, entry.details])),
            store,
          )
        }
        return healed
      }
      // why: register the repair before awaiting byIds so concurrent PDH waiters behind a format-less fetch share one collection request.
      const tracked: Promise<DetailBatch> = runRepair().finally(() => {
        for (const entry of toRepair) {
          if (repairInFlight.get(entry.key) === tracked) repairInFlight.delete(entry.key)
          if (inFlight.get(entry.key) === tracked) inFlight.delete(entry.key)
        }
      })
      for (const entry of toRepair) {
        repairInFlight.set(entry.key, tracked)
        if (!inFlight.has(entry.key)) inFlight.set(entry.key, tracked)
      }
      ownRepair = tracked
    }
    const pending = [...waitingRepairs, ...(ownRepair ? [ownRepair] : [])]
    const outcomes = await Promise.allSettled(pending)
    const healed: DetailBatch = []
    for (const outcome of outcomes) {
      if (outcome.status !== "fulfilled") continue
      for (const entry of outcome.value) {
        if (wantedKeys.has(entry.key)) healed.push(entry)
      }
    }
    if (healed.length === 0) {
      const failed = outcomes.find((outcome) => outcome.status === "rejected")
      if (failed) throw failed.reason
    }
    return healed
  }
  /** why: detailsBatch serves cached server rows whatever their age and omits cards absent from cardReferences, so stale or missing legality rows repair through byIds. */
  const healStale = async (batch: readonly DetailLookup[], found: DetailBatch) => {
    const lookupByKey = new Map(lookups.map((item) => [item.key, item]))
    const foundKeys = new Set(found.map((entry) => entry.key))
    const staleFromFound = found.flatMap((entry) => {
      const scryfallId = lookupByKey.get(entry.key)?.scryfallId
      const meta = cardMeta.get(entry.key)
      if (!scryfallId) return []
      const minUpdatedAt = datasetLegalityFreshSince(
        game,
        meta?.name,
        entry.details,
        format,
        meta?.section,
      )
      if (
        repairAttemptedFor(entry.key, minUpdatedAt) ||
        !needsLegalityRepair(game, entry.details, format, meta?.section, meta?.name)
      )
        return []
      return [
        {
          key: entry.key,
          scryfallId,
          ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
        },
      ]
    })
    const staleMissing = batch.flatMap((item) => {
      if (!item.scryfallId || foundKeys.has(item.key)) return []
      const local = cached[item.key]
      const meta = cardMeta.get(item.key)
      if (!local) return []
      const minUpdatedAt = datasetLegalityFreshSince(game, meta?.name, local, format, meta?.section)
      if (
        repairAttemptedFor(item.key, minUpdatedAt) ||
        !needsLegalityRepair(game, local, format, meta?.section, meta?.name)
      )
        return []
      return [
        {
          key: item.key,
          scryfallId: item.scryfallId,
          ...(minUpdatedAt !== undefined ? { minUpdatedAt } : {}),
        },
      ]
    })
    const healed = await healStaleItems([...staleFromFound, ...staleMissing])
    if (healed.length === 0) return found
    const healedByKey = new Map(healed.map((entry) => [entry.key, entry]))
    return [
      ...found.map((entry) => healedByKey.get(entry.key) ?? entry),
      ...healed.filter((entry) => !foundKeys.has(entry.key)),
    ]
  }
  if (items.length === 0) return await retryFailed([])
  const chunks = chunked(items, 400).map((batch) => {
    // why: the chunk promise includes the repairs, so callers waiting on it see healed details too.
    const chunkRequest = client
      .query(api.cards.detailsBatch, { game, items: batch })
      .then((found) => {
        const fetchedAt = new Date().toISOString()
        saveCardDetails(
          Object.fromEntries(
            found.map((entry) => [
              entry.key,
              entry.details.facets !== undefined
                ? { ...entry.details, facetsUpdatedAt: fetchedAt }
                : entry.details,
            ]),
          ),
          store,
        )
        return found
      })
      .then((found) => healStale(batch, found))
    for (const item of batch) inFlight.set(item.key, chunkRequest)
    return chunkRequest.finally(() => {
      for (const item of batch)
        if (inFlight.get(item.key) === chunkRequest) inFlight.delete(item.key)
    })
  })
  const outcomes = await Promise.allSettled(chunks)
  const failed = outcomes.find((outcome) => outcome.status === "rejected")
  if (failed) {
    await Promise.allSettled(waiting)
    throw failed.reason
  }
  return await retryFailed(
    outcomes.flatMap((outcome) => (outcome.status === "fulfilled" ? outcome.value : [])),
  )
}

export async function fetchCardDetails(
  client: Pick<ConvexReactClient, "query" | "action">,
  game: string,
  cards: readonly DeckCard[],
  store?: CardDetailStore,
  options?: FetchCardDetailsOptions,
): Promise<DetailBatch> {
  return await fetchCardDetailsInternal(client, game, cards, store, options, true)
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
  input: {
    game: string
    format?: string
    versionId: string
    revision: number
    cards: readonly DeckCard[]
    deviceId?: string
  },
  store?: CardDetailStore,
): Promise<void> {
  const versionKey = `${input.game}:${input.format ?? ""}:${input.versionId}:${input.revision}`
  if (warmedVersions.has(versionKey)) return
  warmedVersions.add(versionKey)
  try {
    const found = await fetchCardDetails(client, input.game, input.cards, store, {
      format: input.format,
      deviceId: input.deviceId,
    })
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
      // why: expo-image fans out one SDWebImagePrefetcher call per URL on iOS; chunking avoids spiking memory on large decks.
      const PREFETCH_BATCH_SIZE = 16
      for (let i = 0; i < urls.length; i += PREFETCH_BATCH_SIZE) {
        await Image.prefetch(urls.slice(i, i + PREFETCH_BATCH_SIZE), "disk")
      }
    }
  } catch {
    warmedVersions.delete(versionKey)
  }
}
