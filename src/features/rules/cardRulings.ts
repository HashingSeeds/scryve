import { useEffect, useMemo, useSyncExternalStore } from "react"

import { catalogDb } from "@/storage/catalogDb"
import type { CardRulingsRow } from "@/storage/catalogDbTypes"

import { normalizeRuleNumber, RULES_STOPWORDS, ruleWords, stemRuleWord } from "./comprehensiveRules"
import { RULES_TEXT_IN_APP } from "./gameRules"
import {
  type CardRuling,
  type CardRulingsGame,
  cardRulingsUrl,
  cardRulingsVersion,
  decodeCardRulingsEntry,
  isCardRulingsGame,
  rulingIdentity,
} from "../../../convex/lib/cardRulings"
import type { LocalCard } from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"
import { systemDefinition } from "../../../convex/lib/systems"

const MAX_AGE_MS = 7 * 86_400_000
const SNAPSHOT_SKEW_MS = 60 * 60 * 1000
const PARSE_SLICE_LINES = 2000
const MAX_QUERY_TOKENS = 12
const MAX_CARD_SPAN = 5
const MAX_DUPLICATE_CARDS = 6
const MAX_PREFIX_TOKENS = 3
const MAX_RULINGS_PER_CARD = 2
const DEFAULT_SEARCH_LIMIT = 3

const RULING_INTENT_WORDS = new Set(["ruling", "rulings", "faq", "qa"])
const CARD_CODE_TOKEN = /^[a-z]{1,4}\d{1,3}-\d{1,4}[a-z]?$/i

const versionKey = (game: string) => `cardRulings:${game}:version`
const localCardsVersionKey = (game: string) => `localCards:${game}:version`
const etagKey = (game: string) => `cardRulings:${game}:etag`
const checkedAtKey = (game: string) => `cardRulings:${game}:checkedAt`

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

/** why: rulings.jsonl can be ~30 MB uncompressed, so lines are scanned in slices instead of split in one JS block. */
async function cardRulingRows(text: string) {
  let start = text.indexOf("\n")
  const version = cardRulingsVersion(start === -1 ? text : text.slice(0, start))
  const rows: CardRulingsRow[] = []
  while (start !== -1) {
    for (let read = 0; read < PARSE_SLICE_LINES && start !== -1; read += 1) {
      const end = text.indexOf("\n", start + 1)
      const json = text.slice(start + 1, end === -1 ? undefined : end)
      const entry = json && decodeCardRulingsEntry(json)
      if (entry) rows.push({ cardId: entry.cardId, json })
      start = end
    }
    await nextSlice()
  }
  return { version, rows }
}

let imports = 0
const importListeners = new Set<() => void>()

function subscribeToImports(listener: () => void) {
  importListeners.add(listener)
  return () => {
    importListeners.delete(listener)
  }
}

export function notifyLocalCardsImported() {
  imports += 1
  importListeners.forEach((listener) => listener())
}

export async function syncCardRulings(
  game: CardRulingsGame,
  { fetcher = fetch, now = Date.now() }: { fetcher?: typeof fetch; now?: number } = {},
) {
  const stored = catalogDb.getMeta(versionKey(game)) !== undefined
  const checkedAt = Number(catalogDb.getMeta(checkedAtKey(game)) ?? 0)
  if (stored && now - checkedAt < MAX_AGE_MS) return false
  const etag = stored ? catalogDb.getMeta(etagKey(game)) : undefined
  const response = await fetcher(
    cardRulingsUrl(game),
    etag ? { headers: { "If-None-Match": etag } } : undefined,
  )
  if (response.status !== 304 && !response.ok) {
    throw new Error(`Offline rulings file unavailable (${response.status})`)
  }
  const updated = response.status !== 304
  if (updated) {
    const { version, rows } = await cardRulingRows(await response.text())
    await catalogDb.replaceCardRulingsAsync(game, rows, version)
    const nextEtag = response.headers.get("etag")
    if (nextEtag) catalogDb.setMeta(etagKey(game), nextEtag)
    imports += 1
    importListeners.forEach((listener) => listener())
  }
  catalogDb.setMeta(checkedAtKey(game), String(now))
  return updated
}

const syncing = new Map<CardRulingsGame, Promise<boolean>>()

export function ensureCardRulings(game: string) {
  if (!RULES_TEXT_IN_APP || !isCardRulingsGame(game)) return Promise.resolve(false)
  let pending = syncing.get(game)
  if (!pending) {
    pending = syncCardRulings(game).finally(() => syncing.delete(game))
    syncing.set(game, pending)
  }
  return pending
}

export function lookupOfflineCardRulings({
  game,
  cardId,
  oracleId,
  name,
}: {
  game: string
  cardId?: string
  oracleId?: string
  name?: string
}): CardRuling[] | undefined {
  if (!RULES_TEXT_IN_APP || !game || !catalogDb.hasCardRulings(game)) return undefined
  const usesOracleId =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const localCard =
    (cardId ? catalogDb.getLocalCard(game, cardId) : undefined) ??
    (usesOracleId && name ? catalogDb.findLocalCardByName(game, textSearchKey(name)) : undefined)
  const resolvedId =
    oracleId ??
    localCard?.oracleId ??
    (cardId ? catalogDb.getPrinting(game, cardId)?.cardId : undefined) ??
    (usesOracleId ? undefined : (localCard?.cardId ?? cardId))
  if (!resolvedId) return undefined
  const stored = catalogDb.getCardRulings(game, resolvedId)
  if (stored !== undefined) return stored
  // why: only return [] offline when the rulings snapshot is at least as fresh as local_cards, so a newly synced card never masks online rulings.
  if (
    localCard &&
    (!localCard.oracleId || localCard.oracleId === resolvedId) &&
    rulingsCoverLocalCards(
      catalogDb.getMeta(versionKey(game)),
      catalogDb.getMeta(localCardsVersionKey(game)),
    )
  )
    return []
  return undefined
}

export function cardRulingKey(
  game: string,
  card: Pick<LocalCard, "cardId" | "oracleId">,
): string | undefined {
  if (card.oracleId) return card.oracleId
  const usesOracleId =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  if (usesOracleId) return catalogDb.getPrinting(game, card.cardId)?.cardId
  return card.cardId
}

export function offlineCardRulingCount(game: string, card: LocalCard): number {
  if (!RULES_TEXT_IN_APP || !game || !catalogDb.hasCardRulings(game)) return 0
  const key = cardRulingKey(game, card)
  return key ? (catalogDb.getCardRulings(game, key)?.length ?? 0) : 0
}

export function cardCodeQualifier(card: LocalCard): string | undefined {
  const code = card.setCode?.toUpperCase()
  const number = card.collectorNumber
  if (number && code && number.toUpperCase().startsWith(code)) return number
  if (code && number) return `${code} #${number}`
  return number ?? code ?? (card.oracleId ? undefined : card.cardId)
}

export type CardRulingSearchHit = {
  card: LocalCard
  ruling: CardRuling
  rulingKey: string
  previewText: string
  matched: ReadonlySet<string>
  partial?: string
  complete: boolean
  cardQualifier?: string
  score: number
}

type MatchedCardSpan = {
  card: LocalCard
  spanStart: number
  spanEnd: number
  exact: boolean
  codeMatch?: boolean
  duplicateName: boolean
}

function findSubsequence(tokens: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0 || needle.length > tokens.length) return -1
  for (let i = 0; i <= tokens.length - needle.length; i += 1) {
    let matches = true
    for (let j = 0; j < needle.length; j += 1) {
      if (tokens[i + j] !== needle[j]) {
        matches = false
        break
      }
    }
    if (matches) return i
  }
  return -1
}

function rulingSearchText(ruling: CardRuling): string {
  return ruling.question ? `${ruling.question} ${ruling.comment}` : ruling.comment
}

export function searchCardRulings(
  game: string,
  query: string,
  {
    glossaryTerms,
    limit = DEFAULT_SEARCH_LIMIT,
  }: { glossaryTerms?: ReadonlySet<string>; limit?: number } = {},
): CardRulingSearchHit[] {
  if (!RULES_TEXT_IN_APP || !game || limit <= 0 || !catalogDb.hasCardRulings(game)) return []
  const trimmed = query.trim()
  if (!trimmed || normalizeRuleNumber(trimmed.toLowerCase())) return []

  const rawTokens = trimmed.split(/\s+/).filter(Boolean).slice(0, MAX_QUERY_TOKENS)
  const tokens = textSearchKey(trimmed).split(" ").filter(Boolean).slice(0, MAX_QUERY_TOKENS)
  if (tokens.length < 2) return []

  const candidates: MatchedCardSpan[] = []
  const claimed = new Set<number>()

  for (const rawToken of rawTokens) {
    if (!CARD_CODE_TOKEN.test(rawToken)) continue
    const card =
      catalogDb.getLocalCard(game, rawToken.toUpperCase()) ??
      catalogDb.getLocalCard(game, rawToken.toLowerCase())
    if (!card) continue
    const codeTokens = textSearchKey(rawToken).split(" ").filter(Boolean)
    const start = findSubsequence(tokens, codeTokens)
    if (start < 0) continue
    const end = start + codeTokens.length
    if (end - start >= tokens.length) continue
    for (let i = start; i < end; i += 1) claimed.add(i)
    candidates.push({
      card,
      spanStart: start,
      spanEnd: end,
      exact: true,
      codeMatch: true,
      duplicateName: false,
    })
  }

  const maxSpan = Math.min(MAX_CARD_SPAN, tokens.length - 1)
  const spans: { start: number; end: number; key: string }[] = []
  const spanKeys: string[] = []
  for (let len = maxSpan; len >= 1; len -= 1) {
    for (let start = 0; start + len <= tokens.length; start += 1) {
      const end = start + len
      let overlaps = false
      for (let i = start; i < end; i += 1) {
        if (claimed.has(i)) {
          overlaps = true
          break
        }
      }
      if (overlaps) continue
      const key = tokens.slice(start, end).join(" ")
      if (len === 1) {
        if (
          key.length < 3 ||
          RULES_STOPWORDS.has(key) ||
          RULING_INTENT_WORDS.has(key) ||
          glossaryTerms?.has(key)
        )
          continue
      }
      spans.push({ start, end, key })
      spanKeys.push(key)
    }
  }

  if (spanKeys.length > 0) {
    const found = catalogDb.findLocalCardsByNames(game, spanKeys)
    const byName = new Map<string, LocalCard[]>()
    for (const card of found) {
      const key = textSearchKey(card.name)
      const list = byName.get(key) ?? []
      list.push(card)
      byName.set(key, list)
    }
    for (const span of spans) {
      const cards = byName.get(span.key)
      if (!cards?.length) continue
      let overlaps = false
      for (let i = span.start; i < span.end; i += 1) {
        if (claimed.has(i)) {
          overlaps = true
          break
        }
      }
      if (overlaps) continue
      for (let i = span.start; i < span.end; i += 1) claimed.add(i)
      const duplicateName = cards.length > 1
      for (const card of cards.slice(0, MAX_DUPLICATE_CARDS)) {
        candidates.push({
          card,
          spanStart: span.start,
          spanEnd: span.end,
          exact: true,
          duplicateName,
        })
      }
    }
  }

  const lastQueryToken = !query.endsWith(" ") ? tokens[tokens.length - 1] : undefined
  const hits: CardRulingSearchHit[] = []
  const seen = new Set<string>()

  const scoreCandidates = (batch: readonly MatchedCardSpan[]) => {
    for (const candidate of batch) {
      const resolvedKey = cardRulingKey(game, candidate.card)
      if (!resolvedKey) continue
      const rulings = catalogDb.getCardRulings(game, resolvedKey)
      if (!rulings?.length) continue

      const rawRemaining = tokens.filter(
        (_, index) => index < candidate.spanStart || index >= candidate.spanEnd,
      )
      const askedForRulings = rawRemaining.some((word) => RULING_INTENT_WORDS.has(word))
      const topicTokens = [
        ...new Set(
          rawRemaining.filter(
            (word) => !RULES_STOPWORDS.has(word) && !RULING_INTENT_WORDS.has(word),
          ),
        ),
      ]
      const qualifier = candidate.duplicateName ? cardCodeQualifier(candidate.card) : undefined

      if (topicTokens.length === 0) {
        if (!askedForRulings || !candidate.exact) continue
        const first = rulings[0]
        const rKey = rulingIdentity(first)
        const dedupeKey = `${resolvedKey}\u0000${rKey}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        hits.push({
          card: candidate.card,
          ruling: first,
          rulingKey: rKey,
          previewText: rulingSearchText(first),
          matched: new Set(),
          complete: true,
          cardQualifier: qualifier,
          score:
            120 +
            (candidate.spanEnd - candidate.spanStart) * 5 -
            (candidate.card.rank ?? 50_000) / 100_000,
        })
        continue
      }

      const partialCandidate =
        lastQueryToken &&
        lastQueryToken.length >= 3 &&
        candidate.spanEnd < tokens.length &&
        topicTokens.includes(lastQueryToken)
          ? lastQueryToken
          : undefined
      const topicPairs = topicTokens.map((raw) => ({ raw, stem: stemRuleWord(raw) }))
      const minHits = topicPairs.length >= 3 ? 2 : 1

      for (const ruling of rulings) {
        const previewText = rulingSearchText(ruling)
        const words = ruleWords(previewText)
        const stems = new Set(words.map(stemRuleWord))
        const matched = new Set<string>()
        let hitCount = 0
        let hitWeight = 0
        let usedPartial: string | undefined

        for (const topic of topicPairs) {
          if (stems.has(topic.stem)) {
            matched.add(topic.stem)
            hitCount += 1
            hitWeight += 1
          } else if (
            partialCandidate &&
            topic.raw === partialCandidate &&
            words.some((word) => word.startsWith(partialCandidate))
          ) {
            hitCount += 1
            hitWeight += 0.7
            usedPartial = partialCandidate
          }
        }

        if (hitCount < minHits) continue
        const complete = hitCount === topicPairs.length
        if (!candidate.exact && !complete) continue

        const rKey = rulingIdentity(ruling)
        const dedupeKey = `${resolvedKey}\u0000${rKey}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)

        hits.push({
          card: candidate.card,
          ruling,
          rulingKey: rKey,
          previewText,
          matched,
          partial: usedPartial,
          complete,
          cardQualifier: qualifier,
          score:
            (complete ? 100 : 0) +
            (candidate.exact ? 25 : 0) +
            (candidate.codeMatch ? 15 : 0) +
            hitWeight * 20 +
            (candidate.spanEnd - candidate.spanStart) * 5 -
            (candidate.card.rank ?? 50_000) / 100_000,
        })
      }
    }
  }

  scoreCandidates(candidates)

  if (hits.length === 0) {
    const prefixCandidates: MatchedCardSpan[] = []
    let checked = 0
    for (let i = 0; i < tokens.length && checked < MAX_PREFIX_TOKENS; i += 1) {
      const token = tokens[i]
      if (
        token.length < 4 ||
        RULES_STOPWORDS.has(token) ||
        RULING_INTENT_WORDS.has(token) ||
        glossaryTerms?.has(token)
      )
        continue
      checked += 1
      const prefixed = catalogDb.findLocalCardsByNamePrefix(game, `${token} `, 2)
      const duplicateName = prefixed.length > 1 && prefixed[0]?.name === prefixed[1]?.name
      for (const card of prefixed) {
        prefixCandidates.push({
          card,
          spanStart: i,
          spanEnd: i + 1,
          exact: false,
          duplicateName,
        })
      }
    }
    scoreCandidates(prefixCandidates)
  }

  hits.sort((a, b) => b.score - a.score)

  const selected: CardRulingSearchHit[] = []
  const perCard = new Map<string, number>()
  for (const hit of hits) {
    if (selected.length >= limit) break
    const key = cardRulingKey(game, hit.card) ?? hit.card.cardId
    const count = perCard.get(key) ?? 0
    if (count >= MAX_RULINGS_PER_CARD) continue
    perCard.set(key, count + 1)
    selected.push(hit)
  }
  return selected
}

export function useCardRulingsRevision(): number {
  return useSyncExternalStore(subscribeToImports, () => imports)
}

export function useCardRulingsSearch(
  game: string,
  query: string,
  {
    glossaryTerms,
    limit = DEFAULT_SEARCH_LIMIT,
  }: { glossaryTerms?: ReadonlySet<string>; limit?: number } = {},
): CardRulingSearchHit[] {
  const revision = useCardRulingsRevision()
  const active = Boolean(query.trim())
  useEffect(() => {
    if (active && RULES_TEXT_IN_APP && isCardRulingsGame(game))
      ensureCardRulings(game).catch(() => {})
  }, [game, active])
  return useMemo(() => {
    void revision
    return active ? searchCardRulings(game, query, { glossaryTerms, limit }) : []
  }, [game, query, glossaryTerms, limit, revision, active])
}

export const syncMagicRulings = (options?: { fetcher?: typeof fetch; now?: number }) =>
  syncCardRulings("mtg", options)
export const ensureMagicRulings = () => ensureCardRulings("mtg")
export const lookupOfflineMagicRulings = ({
  scryfallId,
  oracleId,
  name,
}: {
  scryfallId: string
  oracleId?: string
  name?: string
}) => lookupOfflineCardRulings({ game: "mtg", cardId: scryfallId, oracleId, name })
