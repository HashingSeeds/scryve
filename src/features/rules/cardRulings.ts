import { catalogDb } from "@/storage/catalogDb"
import type { CardRulingsRow } from "@/storage/catalogDbTypes"

import { RULES_TEXT_IN_APP } from "./gameRules"
import {
  decodeMagicRulingsEntry,
  MAGIC_RULINGS_URL,
  type MagicCardRuling,
  magicRulingsVersion,
  textSearchKey,
} from "../../../convex/lib/magicDataset"

const MAX_AGE_MS = 7 * 86_400_000
const SNAPSHOT_SKEW_MS = 60 * 60 * 1000
const PARSE_SLICE_LINES = 2000

const VERSION_KEY = "cardRulings:mtg:version"
const LOCAL_CARDS_VERSION_KEY = "localCards:mtg:version"
const ETAG_KEY = "cardRulings:mtg:etag"
const CHECKED_AT_KEY = "cardRulings:mtg:checkedAt"

function rulingsCoverLocalCards(
  rulingsVersion: string | undefined,
  localCardsVersion: string | undefined,
) {
  if (!rulingsVersion || !localCardsVersion) return false
  if (rulingsVersion === localCardsVersion) return true
  const rulingsMs = Date.parse(rulingsVersion)
  const localMs = Date.parse(localCardsVersion)
  return Number.isFinite(rulingsMs) && Number.isFinite(localMs)
    ? rulingsMs + SNAPSHOT_SKEW_MS >= localMs
    : false
}

const nextSlice = () => new Promise((resolve) => setTimeout(resolve, 0))

/** why: rulings.jsonl is ~30 MB uncompressed, so lines are scanned in slices instead of split in one JS block. */
async function magicRulingRows(text: string) {
  let start = text.indexOf("\n")
  const version = magicRulingsVersion(start === -1 ? text : text.slice(0, start))
  const rows: CardRulingsRow[] = []
  while (start !== -1) {
    for (let read = 0; read < PARSE_SLICE_LINES && start !== -1; read += 1) {
      const end = text.indexOf("\n", start + 1)
      const json = text.slice(start + 1, end === -1 ? undefined : end)
      const entry = json && decodeMagicRulingsEntry(json)
      if (entry) rows.push({ oracleId: entry.oracleId, json })
      start = end
    }
    await nextSlice()
  }
  return { version, rows }
}

export async function syncMagicRulings({
  fetcher = fetch,
  now = Date.now(),
}: { fetcher?: typeof fetch; now?: number } = {}) {
  const stored = catalogDb.getMeta(VERSION_KEY) !== undefined
  const checkedAt = Number(catalogDb.getMeta(CHECKED_AT_KEY) ?? 0)
  if (stored && now - checkedAt < MAX_AGE_MS) return false
  const etag = stored ? catalogDb.getMeta(ETAG_KEY) : undefined
  const response = await fetcher(
    MAGIC_RULINGS_URL,
    etag ? { headers: { "If-None-Match": etag } } : undefined,
  )
  if (response.status !== 304 && !response.ok) {
    throw new Error(`Offline rulings file unavailable (${response.status})`)
  }
  const updated = response.status !== 304
  if (updated) {
    const { version, rows } = await magicRulingRows(await response.text())
    await catalogDb.replaceCardRulingsAsync("mtg", rows, version)
    const nextEtag = response.headers.get("etag")
    if (nextEtag) catalogDb.setMeta(ETAG_KEY, nextEtag)
  }
  catalogDb.setMeta(CHECKED_AT_KEY, String(now))
  return updated
}

let syncing: Promise<boolean> | undefined

export function ensureMagicRulings() {
  if (!RULES_TEXT_IN_APP) return Promise.resolve(false)
  if (!syncing) {
    syncing = syncMagicRulings().finally(() => {
      syncing = undefined
    })
  }
  return syncing
}

export function lookupOfflineMagicRulings({
  scryfallId,
  oracleId,
  name,
}: {
  scryfallId: string
  oracleId?: string
  name?: string
}): MagicCardRuling[] | undefined {
  if (!RULES_TEXT_IN_APP || !catalogDb.hasCardRulings("mtg")) return undefined
  const localCard =
    catalogDb.getLocalCard("mtg", scryfallId) ??
    (name ? catalogDb.findLocalCardByName("mtg", textSearchKey(name)) : undefined)
  const resolvedOracleId =
    oracleId ?? localCard?.oracleId ?? catalogDb.getPrinting("mtg", scryfallId)?.cardId
  if (!resolvedOracleId) return undefined
  const stored = catalogDb.getCardRulings("mtg", resolvedOracleId)
  if (stored !== undefined) return stored
  // why: only return [] offline when the rulings snapshot is at least as fresh as local_cards, so a newly synced card never masks rulings from Convex.
  if (
    localCard &&
    (!localCard.oracleId || localCard.oracleId === resolvedOracleId) &&
    rulingsCoverLocalCards(
      catalogDb.getMeta(VERSION_KEY),
      catalogDb.getMeta(LOCAL_CARDS_VERSION_KEY),
    )
  )
    return []
  return undefined
}
