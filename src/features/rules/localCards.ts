import { useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { catalogDb } from "@/storage/catalogDb"
import type { LocalCardRow } from "@/storage/catalogDbTypes"
import { registerMemoryPressureCleaner } from "@/utils/memoryPressure"

import { ensureCardRulings, notifyLocalCardsImported } from "./cardRulings"
import { normalizeRuleNumber } from "./comprehensiveRules"
import { fetchConvexLocalCards } from "./convexLocalCards"
import { RULES_TEXT_IN_APP } from "./gameRules"
import { isCardRulingsGame } from "../../../convex/lib/cardRulings"
import type { CatalogCard } from "../../../convex/lib/games/cards"
import {
  decodeLocalCard,
  isLocalCardGame,
  type FacetCardGame,
  type KeywordReminder,
  type LocalCard,
  type LocalCardGame,
  type LocalFacetCard,
  type MirroredCardGame,
  localCardsKeywordReminders,
  localCardsUrl,
  localCardsVersion,
  localCardToCatalogCard,
  localFacetCard,
} from "../../../convex/lib/localCards"
import { buildMagicKeywordReminders, textSearchKey } from "../../../convex/lib/magicDataset"
import { systemDefinition } from "../../../convex/lib/systems"

const DAY_MS = 86_400_000
export const isScryfallGame = (game: string) =>
  systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
const maxAgeMs = (game: LocalCardGame) => (isScryfallGame(game) ? DAY_MS : 7 * DAY_MS)
const PARSE_SLICE_LINES = 2000
const FACET_SLICE_CARDS = 500
const BOARD_SETTLE_MS = 1000
const SEARCH_LIMIT = 3

const versionKey = (game: string) => `localCards:${game}:version`
const etagKey = (game: string) => `localCards:${game}:etag`
const checkedAtKey = (game: string) => `localCards:${game}:checkedAt`
const richKey = (game: string) => `localCards:${game}:rich`
const oracleKey = (game: string) => `localCards:${game}:oracleIds`
const keywordRemindersKey = (game: string) => `localCards:${game}:keywordReminders`

/** why: Riftbound's cards come through Convex, and the other games' from a file on the image mirror. */
const comesFromConvex = (game: LocalCardGame): game is "riftbound" => game === "riftbound"

const localCardRow = (card: LocalCard, json: string): LocalCardRow => ({
  cardId: card.cardId,
  nameKey: textSearchKey(card.name),
  rank: card.rank,
  json,
})

const nextSlice = () => new Promise((resolve) => setTimeout(resolve, 0))

/** why: the file is about 20 MB of text, so lines are read by index a slice at a time instead of split and parsed in one block on the JS thread. */
async function localCardRows(game: LocalCardGame, text: string) {
  let start = text.indexOf("\n")
  const header = start === -1 ? text : text.slice(0, start)
  const version = localCardsVersion(header)
  let keywordReminders = localCardsKeywordReminders(header)
  const rows: LocalCardRow[] = []
  const mtgCardsForReminders: Pick<LocalCard, "name" | "keywords" | "oracleText">[] = []
  let allRich = true
  while (start !== -1) {
    for (let read = 0; read < PARSE_SLICE_LINES && start !== -1; read += 1) {
      const end = text.indexOf("\n", start + 1)
      const json = text.slice(start + 1, end === -1 ? undefined : end)
      const card = json && decodeLocalCard(json)
      if (card) {
        if (!card.identityNamespace) allRich = false
        rows.push(localCardRow(card, json))
        if (!keywordReminders && isScryfallGame(game) && card.keywords && card.oracleText) {
          mtgCardsForReminders.push({
            name: card.name,
            keywords: card.keywords,
            oracleText: card.oracleText,
          })
        }
      }
      start = end
    }
    await nextSlice()
  }
  if (!keywordReminders && mtgCardsForReminders.length > 0) {
    const built = buildMagicKeywordReminders(mtgCardsForReminders)
    if (Object.keys(built).length > 0) keywordReminders = built
  }
  return { version, rows, rich: rows.length > 0 && allRich, keywordReminders }
}

let imports = 0
const importListeners = new Set<() => void>()
const reminderCache = new Map<
  string,
  {
    raw: string | undefined
    byLower: Map<string, { term: string; reminder: KeywordReminder }>
  }
>()

function readKeywordReminders(game: string) {
  const raw = catalogDb.getMeta(keywordRemindersKey(game))
  const cached = reminderCache.get(game)
  if (cached && cached.raw === raw) return cached.byLower
  const byLower = new Map<string, { term: string; reminder: KeywordReminder }>()
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [term, value] of Object.entries(parsed)) {
          if (
            value &&
            typeof value === "object" &&
            typeof (value as { text?: unknown }).text === "string" &&
            typeof (value as { cardName?: unknown }).cardName === "string"
          ) {
            byLower.set(term.toLowerCase(), {
              term,
              reminder: {
                text: (value as { text: string }).text,
                cardName: (value as { cardName: string }).cardName,
              },
            })
          }
        }
      }
    } catch {}
  }
  reminderCache.set(game, { raw, byLower })
  return byLower
}

export function lookupKeywordReminder(
  game: string | undefined,
  keyword: string,
): KeywordReminder | undefined {
  if (!RULES_TEXT_IN_APP || !game || !isLocalCardGame(game)) return undefined
  const key = keyword
    .trim()
    .toLowerCase()
    .replace(/\s+(?:\d+|x)$/, "")
  if (!key) return undefined
  return readKeywordReminders(game).get(key)?.reminder
}

export type KeywordReminderHit = {
  term: string
  text: string
  cardName: string
  exact: boolean
}

export function searchKeywordReminders(
  game: string | undefined,
  query: string,
  limit = 5,
): KeywordReminderHit[] {
  const needle = textSearchKey(query)
  if (!RULES_TEXT_IN_APP || !game || !isLocalCardGame(game) || needle.length < 2) return []
  const queryWords = needle.split(" ")
  const hits: KeywordReminderHit[] = []
  for (const { term, reminder } of readKeywordReminders(game).values()) {
    const termKey = textSearchKey(term)
    if (!termKey) continue
    const exact = termKey === needle
    if (!exact) {
      const termWords = termKey.split(" ")
      const matches = queryWords.every((wanted, idx) =>
        idx === queryWords.length - 1
          ? termWords.some((word) => word.startsWith(wanted))
          : termWords.includes(wanted),
      )
      if (!matches) continue
    }
    hits.push({ term, text: reminder.text, cardName: reminder.cardName, exact })
  }
  return hits
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.term.localeCompare(b.term))
    .slice(0, limit)
}

export function findLocalCardByName(game: string, name: string): LocalCard | undefined {
  if (!RULES_TEXT_IN_APP || !isLocalCardGame(game)) return undefined
  const key = textSearchKey(name)
  return key ? catalogDb.findLocalCardByName(game, key) : undefined
}

export function useKeywordRemindersVersion(): number {
  return useSyncExternalStore(subscribeToImports, () => imports)
}

function subscribeToImports(listener: () => void) {
  importListeners.add(listener)
  return () => {
    importListeners.delete(listener)
  }
}

async function storeConvexCards(game: "riftbound") {
  const fetched = await fetchConvexLocalCards(game, catalogDb.getMeta(versionKey(game)))
  if (!fetched) return false
  await catalogDb.replaceLocalCardsAsync(
    game,
    fetched.cards.map((card) => localCardRow(card, JSON.stringify(card))),
    fetched.version,
  )
  catalogDb.setMeta(richKey(game), fetched.cards.length > 0 ? "1" : "0")
  return true
}

async function storeCardFile(game: MirroredCardGame, fetcher: typeof fetch, sendsEtag: boolean) {
  const etag = sendsEtag ? catalogDb.getMeta(etagKey(game)) : undefined
  const response = await fetcher(
    localCardsUrl(game),
    etag ? { headers: { "If-None-Match": etag } } : undefined,
  )
  if (response.status === 304) return false
  if (!response.ok) throw new Error(`Offline card file unavailable (${response.status})`)
  const { version, rows, rich, keywordReminders } = await localCardRows(game, await response.text())
  await catalogDb.replaceLocalCardsAsync(game, rows, version)
  catalogDb.setMeta(richKey(game), rich ? "1" : "0")
  catalogDb.setMeta(
    keywordRemindersKey(game),
    keywordReminders ? JSON.stringify(keywordReminders) : "",
  )
  reminderCache.delete(game)
  const nextEtag = response.headers.get("etag")
  if (nextEtag) catalogDb.setMeta(etagKey(game), nextEtag)
  return true
}

export async function syncLocalCards(
  game: LocalCardGame,
  { fetcher = fetch, now = Date.now() }: { fetcher?: typeof fetch; now?: number } = {},
) {
  const stored = catalogDb.getMeta(versionKey(game)) !== undefined
  const needsKeywordReminders =
    isScryfallGame(game) && catalogDb.getMeta(keywordRemindersKey(game)) === undefined
  const checkedAt = Number(catalogDb.getMeta(checkedAtKey(game)) ?? 0)
  const usesOracleId = isScryfallGame(game)
  const needsOracleCheck = usesOracleId && catalogDb.getMeta(oracleKey(game)) !== "1"
  if (stored && !needsOracleCheck && !needsKeywordReminders && now - checkedAt < maxAgeMs(game)) {
    return false
  }
  const updated = comesFromConvex(game)
    ? await storeConvexCards(game)
    : await storeCardFile(game, fetcher, stored && !needsKeywordReminders)
  if (updated) {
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

export function supportsLocalCatalog(game: string): game is FacetCardGame {
  return (
    RULES_TEXT_IN_APP &&
    isLocalCardGame(game) &&
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider !== "scryfall"
  )
}

export function hasRichLocalCatalog(game: string): boolean {
  return supportsLocalCatalog(game) && catalogDb.getMeta(richKey(game)) === "1"
}

/** why: "loading" lets a screen show a game's filters while its card file downloads the first time, instead of popping them in. */
export function useLocalCatalogStatus(game: string): "ready" | "loading" | "unavailable" {
  const imported = useSyncExternalStore(subscribeToImports, () => imports)
  const supported = supportsLocalCatalog(game)
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    if (!supported) return
    let active = true
    ensureLocalCards(game).catch(() => {
      if (active) setFailed(game)
    })
    return () => {
      active = false
    }
  }, [supported, game])
  return useMemo(() => {
    void imported
    const rich = supported ? catalogDb.getMeta(richKey(game)) : "0"
    if (rich === undefined) return failed === game ? "unavailable" : "loading"
    return rich === "1" ? "ready" : "unavailable"
  }, [supported, game, imported, failed])
}

export function useLocalCatalogReady(game: string): boolean {
  return useLocalCatalogStatus(game) === "ready"
}

export type LocalFacetCards = {
  game: string
  cards: readonly LocalFacetCard[]
  byId: ReadonlyMap<string, LocalFacetCard>
  /** why: One Piece prints one name on many different cards. */
  byName: ReadonlyMap<string, readonly LocalFacetCard[]>
}

async function readFacetCards(game: LocalCardGame): Promise<LocalFacetCards> {
  const rows = await catalogDb.listLocalCardFacets(game)
  const cards: LocalFacetCard[] = []
  const byName = new Map<string, LocalFacetCard[]>()
  for (const [index, { cardId, nameKey, category, facets: json }] of rows.entries()) {
    if (index && index % FACET_SLICE_CARDS === 0) await nextSlice()
    const card = localFacetCard({
      cardId,
      nameKey,
      category: category ?? undefined,
      facets: json ?? undefined,
    })
    cards.push(card)
    const named = byName.get(nameKey)
    if (named) named.push(card)
    else byName.set(nameKey, [card])
  }
  return { game, cards, byId: new Map(cards.map((card) => [card.cardId, card])), byName }
}

let facetCards: { key: string; cards: Promise<LocalFacetCards> } | undefined
registerMemoryPressureCleaner(() => {
  facetCards = undefined
})

function loadFacetCards(game: LocalCardGame) {
  const key = `${game}:${imports}`
  if (facetCards?.key !== key) facetCards = { key, cards: readFacetCards(game) }
  return facetCards.cards
}

/** why: parsing every card's facets takes a phone a moment, so they load only once a filter needs them. */
export function useLocalFacetCards(game: string, wanted: boolean): LocalFacetCards | undefined {
  const imported = useSyncExternalStore(subscribeToImports, () => imports)
  const [loaded, setLoaded] = useState<LocalFacetCards>()
  useEffect(() => {
    if (!wanted || !supportsLocalCatalog(game)) return
    let active = true
    loadFacetCards(game).then(
      (cards) => {
        if (active) setLoaded(cards)
      },
      () => {
        facetCards = undefined
      },
    )
    return () => {
      active = false
    }
  }, [game, wanted, imported])
  return loaded?.game === game ? loaded : undefined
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
