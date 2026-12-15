import { useEffect, useMemo, useSyncExternalStore } from "react"

import { catalogDb } from "@/storage/catalogDb"
import type { LocalCardRow } from "@/storage/catalogDbTypes"

import { ensureCardRulings, notifyLocalCardsImported } from "./cardRulings"
import { normalizeRuleNumber } from "./comprehensiveRules"
import { RULES_TEXT_IN_APP } from "./gameRules"
import { isCardRulingsGame } from "../../../convex/lib/cardRulings"
import type { CatalogCard } from "../../../convex/lib/games/cards"
import {
  decodeLocalCard,
  isLocalCardGame,
  type LocalCard,
  type LocalCardGame,
  localCardsUrl,
  localCardsVersion,
  localCardToCatalogCard,
} from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"
import { systemDefinition } from "../../../convex/lib/systems"

const MAX_AGE_MS = 7 * 86_400_000
const PARSE_SLICE_LINES = 2000
const BOARD_SETTLE_MS = 1000
const SEARCH_LIMIT = 3

const versionKey = (game: string) => `localCards:${game}:version`
const etagKey = (game: string) => `localCards:${game}:etag`
const checkedAtKey = (game: string) => `localCards:${game}:checkedAt`
const richKey = (game: string) => `localCards:${game}:rich`
const oracleKey = (game: string) => `localCards:${game}:oracleIds`

const nextSlice = () => new Promise((resolve) => setTimeout(resolve, 0))

/** why: the file is about 20 MB of text, so lines are read by index a slice at a time instead of split and parsed in one block on the JS thread. */
async function localCardRows(text: string) {
  let start = text.indexOf("\n")
  const version = localCardsVersion(start === -1 ? text : text.slice(0, start))
  const rows: LocalCardRow[] = []
  let allRich = true
  while (start !== -1) {
    for (let read = 0; read < PARSE_SLICE_LINES && start !== -1; read += 1) {
      const end = text.indexOf("\n", start + 1)
      const json = text.slice(start + 1, end === -1 ? undefined : end)
      const card = json && decodeLocalCard(json)
      if (card) {
        if (!card.identityNamespace) allRich = false
        rows.push({ cardId: card.cardId, nameKey: textSearchKey(card.name), rank: card.rank, json })
      }
      start = end
    }
    await nextSlice()
  }
  return { version, rows, rich: rows.length > 0 && allRich }
}

let imports = 0
const importListeners = new Set<() => void>()

function subscribeToImports(listener: () => void) {
  importListeners.add(listener)
  return () => {
    importListeners.delete(listener)
  }
}

export async function syncLocalCards(
  game: LocalCardGame,
  { fetcher = fetch, now = Date.now() }: { fetcher?: typeof fetch; now?: number } = {},
) {
  const stored = catalogDb.getMeta(versionKey(game)) !== undefined
  const checkedAt = Number(catalogDb.getMeta(checkedAtKey(game)) ?? 0)
  const usesOracleId =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const needsOracleCheck = usesOracleId && catalogDb.getMeta(oracleKey(game)) !== "1"
  if (stored && !needsOracleCheck && now - checkedAt < MAX_AGE_MS) return false
  const etag = stored ? catalogDb.getMeta(etagKey(game)) : undefined
  const response = await fetcher(
    localCardsUrl(game),
    etag ? { headers: { "If-None-Match": etag } } : undefined,
  )
  if (response.status !== 304 && !response.ok) {
    throw new Error(`Offline card file unavailable (${response.status})`)
  }
  const updated = response.status !== 304
  if (updated) {
    const { version, rows, rich } = await localCardRows(await response.text())
    await catalogDb.replaceLocalCardsAsync(game, rows, version)
    catalogDb.setMeta(richKey(game), rich ? "1" : "0")
    const nextEtag = response.headers.get("etag")
    if (nextEtag) catalogDb.setMeta(etagKey(game), nextEtag)
    imports += 1
    importListeners.forEach((listener) => listener())
    notifyLocalCardsImported()
  }
  if (usesOracleId) catalogDb.setMeta(oracleKey(game), "1")
  catalogDb.setMeta(checkedAtKey(game), String(now))
  return updated
}

const syncing = new Map<LocalCardGame, Promise<boolean>>()

function ensureLocalCards(game: LocalCardGame) {
  let pending = syncing.get(game)
  if (!pending) {
    pending = syncLocalCards(game).finally(() => syncing.delete(game))
    syncing.set(game, pending)
  }
  return pending
}

export function prefetchLocalCards(game: string) {
  if (!RULES_TEXT_IN_APP || !isLocalCardGame(game)) return undefined
  let cancelled = false
  const timer = setTimeout(() => {
    void ensureLocalCards(game)
      .catch(() => {})
      .finally(() => {
        if (!cancelled && isCardRulingsGame(game)) void ensureCardRulings(game).catch(() => {})
      })
  }, BOARD_SETTLE_MS)
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}

export function useLocalCardSearch(game: string, query: string, limit = SEARCH_LIMIT): LocalCard[] {
  const imported = useSyncExternalStore(subscribeToImports, () => imports)
  useEffect(() => {
    if (RULES_TEXT_IN_APP && isLocalCardGame(game)) ensureLocalCards(game).catch(() => {})
  }, [game])
  return useMemo(() => {
    const key = textSearchKey(query)
    const ruleNumber = normalizeRuleNumber(query.trim().toLowerCase())
    if (!RULES_TEXT_IN_APP || !isLocalCardGame(game) || key.length < 2 || ruleNumber) return []
    return catalogDb.searchLocalCards(game, key, limit)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: imported reruns the search after a download; catalogDb is a module singleton.
  }, [game, query, imported, limit])
}

function supportsLocalCatalog(game: string): game is LocalCardGame {
  return (
    RULES_TEXT_IN_APP &&
    isLocalCardGame(game) &&
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider !== "scryfall"
  )
}

export function hasRichLocalCatalog(game: string): boolean {
  return supportsLocalCatalog(game) && catalogDb.getMeta(richKey(game)) === "1"
}

export function useLocalCatalogReady(game: string): boolean {
  const imported = useSyncExternalStore(subscribeToImports, () => imports)
  const supported = supportsLocalCatalog(game)
  useEffect(() => {
    if (supported) ensureLocalCards(game).catch(() => {})
  }, [supported, game])
  return useMemo(() => {
    void imported
    return supported && catalogDb.getMeta(richKey(game)) === "1"
  }, [supported, game, imported])
}

export function useLocalCatalogSearch(
  game: string,
  query: string,
  limit = 25,
): { ready: boolean; cards: CatalogCard[] } {
  const imported = useSyncExternalStore(subscribeToImports, () => imports)
  const supported = supportsLocalCatalog(game)
  useEffect(() => {
    if (supported) ensureLocalCards(game).catch(() => {})
  }, [supported, game])
  return useMemo(() => {
    if (!supported) return { ready: false, cards: [] }
    const ready = catalogDb.getMeta(richKey(game)) === "1"
    const key = textSearchKey(query)
    if (!ready || key.length < 2) return { ready, cards: [] }
    return {
      ready: true,
      cards: catalogDb
        .searchLocalCards(game, key, limit)
        .map((card) => localCardToCatalogCard(game, card)),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- why: imported reruns after a download; catalogDb is a module singleton.
  }, [supported, game, query, imported, limit])
}
