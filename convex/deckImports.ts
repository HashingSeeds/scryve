import { ConvexError, v } from "convex/values"

import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import type { ActionCtx } from "./_generated/server"
import { action, internalAction, internalMutation, internalQuery } from "./_generated/server"
import { actionCapabilityEnabled, requireActionCapability } from "./lib/actionCapabilities"
import { DEFAULT_DECK_GAME, PRECON_SOURCE, preconstructedFormat } from "./lib/deckGames"
import { magicDeckIdentity } from "./lib/deckIdentity"
import { limitDeckImport } from "./lib/deckRateLimits"
import type { DeckSource } from "./lib/deckSources"
import { archidektDeckLink, loadArchidektDeck, resolveArchidektDeck } from "./lib/games/archidekt"
import {
  MAX_CATALOG_BATCH,
  normalizeCardName,
  type CatalogCard,
  type NormalizedCard,
} from "./lib/games/cards"
import {
  nameReference,
  type DeckListEntry,
  type DeckListRules,
  type ParsedDeckList,
} from "./lib/games/decks"
import { cardTypeSection, type SectionCard } from "./lib/games/deckSections"
import { GAME_PROVIDERS, isProviderGame, type ProviderGame } from "./lib/games/providers"
import { assertGameSystem, integrationFor, type GameSystemId } from "./lib/integrations"
import {
  lookupKey,
  type PastedDeckBoard,
  type PastedDeckEntry,
  printingKey,
  readPastedDeckList,
} from "./lib/pastedDeckList"
import { MAX_DECK_CARDS } from "./lib/policy"
import { type CardReference, objectRecord } from "./lib/scryfall"
import { resolveScryfallCards } from "./lib/scryfallCards"
import { hasCommandZone } from "./lib/systems"

export type ResolvedDeckCard = CardReference & {
  quantity: number
  board: PastedDeckBoard
}

type PreconstructedDeck = {
  fileName: string
  name: string
  code?: string
  setName?: string
  releaseDate?: string
  type?: string
}

type CachedPreconstructedCard = Pick<
  ResolvedDeckCard,
  "oracleId" | "scryfallId" | "name" | "imageUrl" | "smallImageUrl" | "quantity" | "board"
>

type ResolvedPreconstructedDeck = {
  name: string
  cards: CachedPreconstructedCard[]
  unresolved: string[]
}

type PreconstructedDeckOutline = {
  name: string
  cards: PastedDeckEntry[]
}

const MTGJSON_BASE_URL = "https://mtgjson.com/api/v5"
const MAX_PASTED_LIST_LENGTH = 50_000
const MAX_PRECON_RESULTS = 30
const MAX_PRECON_CATALOG = 4000
const PRECON_CATALOG_TTL_MS = 24 * 60 * 60 * 1000
const PRECON_ROW_BATCH = 200
const PRECON_IDENTITY_PAGE = 100
const RESOLVED_PRECON_TTL_MS = 24 * 60 * 60 * 1000
const RESOLVED_PRECON_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
const PRECON_REFRESH_LEASE_MS = 5 * 60 * 1000
const PRECON_COLD_FETCH_LEASE_MS = 15 * 1000
const PRECON_COLD_FETCH_POLL_MAX_MS = 500
const MAX_CACHE_PRUNE = 500

const preconDeckValidator = v.object({
  fileName: v.string(),
  name: v.string(),
  code: v.optional(v.string()),
  setName: v.optional(v.string()),
  releaseDate: v.optional(v.string()),
  type: v.optional(v.string()),
})

const cachedPreconstructedCardValidator = v.object({
  oracleId: v.string(),
  scryfallId: v.string(),
  name: v.string(),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  quantity: v.number(),
  board: v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander")),
})

const preconstructedOutlineCardValidator = v.object({
  name: v.string(),
  quantity: v.number(),
  board: v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander")),
  scryfallId: v.optional(v.string()),
})

type GenericDeckCard = {
  game: ProviderGame
  identityNamespace?: string
  cardId?: string
  providerCardId?: string
  printingId?: string
  section: string
  entryKind: string
  originalReference: string
  category?: string
  name: string
  imageUrl?: string
  smallImageUrl?: string
  quantity: number
}

function deckListSection(line: string, sectionHeadings: DeckListRules["sectionHeadings"]) {
  const heading = line
    .replace(/[:\s]+$/g, "")
    .trim()
    .toLocaleLowerCase()
  return Object.entries(sectionHeadings).find(([, headings]) => headings.includes(heading))?.[0]
}

export function parseGenericDeckList(list: string, game: ProviderGame): ParsedDeckList {
  if (list.length > MAX_PASTED_LIST_LENGTH)
    throw new ConvexError({ code: "deck_list_too_large", message: "Deck list is too large" })
  const rules = GAME_PROVIDERS[game].deckList
  const shared = rules.shareCode?.(list)
  if (shared) return shared
  const parseReference = rules.reference ?? nameReference
  let section = "main"
  let sectionExplicit = false
  const entries = new Map<string, DeckListEntry>()
  const invalidLines: string[] = []
  for (const sourceLine of list.split(/\r?\n/)) {
    const line = sourceLine.trim()
    if (!line || line.startsWith("//") || line.startsWith("#created")) continue
    const nextSection = deckListSection(line, rules.sectionHeadings)
    if (nextSection) {
      section = nextSection
      sectionExplicit = true
      continue
    }
    if (rules.skipsLine?.(line)) continue

    const header = rules.headerCard?.(line)
    const bareCardId = rules.bareCardId?.(line)
    const quantityMatch = line.match(
      /^(\d{1,3})(?:x(?=[A-Z]{1,4}\d{0,2}-\d{3}(?:[_A-Za-z0-9]*)?$)|\s*x?\s+)(.+)$/i,
    )
    const quantity = header || bareCardId ? 1 : quantityMatch ? Number(quantityMatch[1]) : 0
    const originalReference = header?.reference ?? bareCardId ?? quantityMatch?.[2]?.trim() ?? ""
    const entrySection = header?.section ?? section
    const reference =
      originalReference && quantity >= 1 && quantity <= 999
        ? parseReference(originalReference)
        : undefined
    if (!reference) {
      invalidLines.push(sourceLine)
      continue
    }
    const explicit = sectionExplicit || header !== undefined
    const key =
      rules.rejectAmbiguousName && !reference.providerCardId
        ? `${entrySection}:${explicit ? "explicit" : "implicit"}:${reference.key}`
        : `${entrySection}:${reference.key}`
    const current = entries.get(key)
    entries.set(key, {
      name: reference.name,
      quantity: (current?.quantity ?? 0) + quantity,
      section: entrySection,
      originalReference,
      ...(reference.providerCardId ? { providerCardId: reference.providerCardId } : {}),
      sectionExplicit: explicit,
    })
  }
  return { entries: [...entries.values()], invalidLines }
}

function entrySection(game: ProviderGame, card: SectionCard, entry: DeckListEntry) {
  return (!entry.sectionExplicit && cardTypeSection(game, card)) || entry.section
}

function genericDeckCard(
  game: ProviderGame,
  card: NormalizedCard,
  entry: DeckListEntry,
): GenericDeckCard {
  const printing =
    card.printings.find((candidate) => candidate.printingId === entry.providerCardId) ??
    card.printings[0]
  const face = printing?.faces[0]
  return {
    game,
    identityNamespace: card.identityNamespace,
    cardId: card.cardId,
    providerCardId: printing?.providerCardId,
    printingId: printing?.printingId,
    section: entrySection(game, card, entry),
    entryKind: "card",
    originalReference: entry.originalReference,
    ...(card.category ? { category: card.category } : {}),
    name: card.name,
    ...(face?.imageUrl ? { imageUrl: face.imageUrl } : {}),
    ...(face?.smallImageUrl ? { smallImageUrl: face.smallImageUrl } : {}),
    quantity: entry.quantity,
  }
}

function cachedGenericDeckCard(
  game: ProviderGame,
  card: CatalogCard,
  entry: DeckListEntry,
): GenericDeckCard {
  return {
    game,
    identityNamespace: card.identityNamespace,
    cardId: card.cardId,
    providerCardId: card.providerCardId,
    printingId: card.printingId,
    section: entrySection(game, card, entry),
    entryKind: "card",
    originalReference: entry.originalReference,
    ...(card.category ? { category: card.category } : {}),
    name: card.name,
    ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
    ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
    quantity: entry.quantity,
  }
}

function unresolvedDeckCard(game: ProviderGame, entry: DeckListEntry) {
  return {
    game,
    section: entry.section,
    entryKind: "card",
    originalReference: entry.originalReference,
    name: entry.name,
    quantity: entry.quantity,
  }
}

function matchesExplicitSection(game: ProviderGame, card: SectionCard, entry: DeckListEntry) {
  if (!entry.sectionExplicit) return true
  const expected = cardTypeSection(game, card)
  if (!expected) return true
  if (entry.section === "sideboard" || entry.section === "champion") return expected === "main"
  return expected === entry.section
}

function cardLookupKey(entry: DeckListEntry) {
  return entry.providerCardId
    ? `reference:${entry.providerCardId.toLocaleLowerCase()}`
    : `name:${normalizeCardName(entry.name)}`
}

async function resolveGenericEntries(
  ctx: ActionCtx,
  game: ProviderGame,
  entries: DeckListEntry[],
): Promise<{ cards: GenericDeckCard[]; unresolved: string[] }> {
  if (entries.length === 0)
    throw new ConvexError({
      code: "empty_deck_list",
      message: "No cards were found in this deck list",
    })
  if (entries.length > MAX_DECK_CARDS)
    throw new ConvexError({
      code: "deck_too_large",
      message: `A deck may contain at most ${MAX_DECK_CARDS} entries`,
    })

  const { catalog, deckList } = GAME_PROVIDERS[game]
  const baseLookupKey = deckList.lookupKey ?? cardLookupKey
  const lookupKey = (entry: DeckListEntry) =>
    catalog.bulk && entry.sectionExplicit && !entry.providerCardId
      ? `${entry.section}:${baseLookupKey(entry)}`
      : baseLookupKey(entry)
  const includeImages = await actionCapabilityEnabled(ctx, game, "images")
  const fetchedCards = (await deckList.prefetch?.(ctx, entries, includeImages)) ?? []
  const byIdentity = new Map<string, NormalizedCard>()
  for (const card of fetchedCards) {
    byIdentity.set(card.cardId, card)
    for (const printing of card.printings) byIdentity.set(printing.printingId, card)
  }

  type Resolution =
    { source: "provider"; card: NormalizedCard } | { source: "cache"; card: CatalogCard } | null
  const resolutions = new Map<string, Resolution>()
  for (const entry of entries) {
    const key = lookupKey(entry)
    if (resolutions.has(key)) continue

    const card = entry.providerCardId ? byIdentity.get(entry.providerCardId) : undefined
    if (card) {
      resolutions.set(key, { source: "provider", card })
      continue
    }

    const lookupPrinting = deckList.printingLookup?.(entry)
    if (catalog.bulk && !lookupPrinting) {
      if (entry.providerCardId) {
        const byId: CatalogCard | null = await ctx.runQuery(internal.cardCatalog.lookupCached, {
          game,
          cardId: entry.providerCardId,
        })
        resolutions.set(key, byId ? { source: "cache", card: byId } : null)
        continue
      }
      const candidates: CatalogCard[] = await ctx.runQuery(internal.cardCatalog.cachedAllByName, {
        game,
        name: entry.name,
      })
      const matching = candidates.filter((candidate) =>
        matchesExplicitSection(game, candidate, entry),
      )
      const resolved =
        matching.length === 1
          ? matching[0]
          : matching.length > 1 && !deckList.rejectAmbiguousName
            ? matching[0]
            : null
      resolutions.set(key, resolved ? { source: "cache", card: resolved } : null)
      continue
    }
    const cached: CatalogCard[] = lookupPrinting
      ? []
      : await ctx.runQuery(internal.cardCatalog.searchCached, {
          game,
          query: entry.name,
          limit: 5,
        })
    const exact = cached.find(
      (candidate) => normalizeCardName(candidate.name) === normalizeCardName(entry.name),
    )
    if (exact) {
      resolutions.set(key, { source: "cache", card: exact })
      continue
    }

    const result = lookupPrinting
      ? await lookupPrinting(ctx, includeImages)
      : catalog.bulk
        ? { cards: [] }
        : await catalog.search(ctx, entry.name, includeImages)
    const resolved = result.cards.find(
      (candidate) => normalizeCardName(candidate.name) === normalizeCardName(entry.name),
    )
    if (result.cards.length > 0) fetchedCards.push(...result.cards)
    resolutions.set(key, resolved ? { source: "provider", card: resolved } : null)
  }

  const cards: GenericDeckCard[] = []
  const unresolved: string[] = []
  for (const entry of entries) {
    const resolution = resolutions.get(lookupKey(entry))
    if (resolution?.source === "provider") {
      cards.push(genericDeckCard(game, resolution.card, entry))
    } else if (resolution?.source === "cache") {
      cards.push(cachedGenericDeckCard(game, resolution.card, entry))
    } else {
      cards.push(unresolvedDeckCard(game, entry))
      unresolved.push(entry.originalReference)
    }
  }
  if (fetchedCards.length > 0) {
    const uniqueCards = [
      ...new Map(fetchedCards.map((card) => [`${card.game}:${card.cardId}`, card])).values(),
    ]
    for (let offset = 0; offset < uniqueCards.length; offset += MAX_CATALOG_BATCH) {
      await ctx.runMutation(internal.cardCatalog.cacheMany, {
        cards: uniqueCards.slice(offset, offset + MAX_CATALOG_BATCH),
      })
    }
  }
  return { cards, unresolved: unresolved.sort() }
}

export function parsePastedDeckList(list: string) {
  if (list.length > MAX_PASTED_LIST_LENGTH)
    throw new ConvexError({ code: "deck_list_too_large", message: "Deck list is too large" })
  return readPastedDeckList(list)
}

function preconFromValue(
  value: unknown,
  setNames: ReadonlyMap<string, string>,
): PreconstructedDeck | null {
  const deck = objectRecord(value)
  if (!deck || typeof deck.fileName !== "string" || typeof deck.name !== "string") return null
  const setName = typeof deck.code === "string" ? setNames.get(deck.code) : undefined
  return {
    fileName: deck.fileName,
    name: deck.name,
    ...(typeof deck.code === "string" ? { code: deck.code } : {}),
    ...(setName ? { setName } : {}),
    ...(typeof deck.releaseDate === "string" ? { releaseDate: deck.releaseDate } : {}),
    ...(typeof deck.type === "string" ? { type: deck.type } : {}),
  }
}

function mtgJsonBoards(deck: Record<string, unknown>): Array<[PastedDeckBoard, unknown]> {
  return [
    ["commander", deck.commander],
    ["main", deck.mainBoard],
    ["sideboard", deck.sideBoard],
  ]
}

export function mtgJsonIdentity(format: string, payload: unknown) {
  const deck = objectRecord(objectRecord(payload)?.data)
  if (!deck) return undefined
  const cards = mtgJsonBoards(deck).flatMap(([board, value]) =>
    (Array.isArray(value) ? value : []).flatMap((item) => {
      const card = objectRecord(item)
      if (!card || typeof card.name !== "string") return []
      const colors = Array.isArray(card.colorIdentity)
        ? card.colorIdentity.filter((color): color is string => typeof color === "string")
        : undefined
      return [{ name: card.name, board, ...(colors ? { colorIdentity: colors.join("") } : {}) }]
    }),
  )
  return magicDeckIdentity(format, cards)
}

// why: MTGJSON names deck files `<Name>_<SET>`, so the set code comes from the file name.
function preconSearchText(row: {
  externalId: string
  setName?: string
  commanderNames?: string[]
}) {
  return [row.externalId.split("_").at(-1), row.setName, ...(row.commanderNames ?? [])]
    .filter(Boolean)
    .join(" ")
}

function mtgJsonEntries(payload: unknown) {
  const envelope = objectRecord(payload)
  const deck = objectRecord(envelope?.data)
  if (!deck)
    throw new ConvexError({
      code: "precon_invalid_response",
      message: "The official deck service returned an invalid response",
    })
  const groups = mtgJsonBoards(deck)
  const entries = new Map<string, PastedDeckEntry>()
  for (const [board, value] of groups) {
    if (!Array.isArray(value)) continue
    for (const item of value) {
      const card = objectRecord(item)
      const identifiers = objectRecord(card?.identifiers)
      if (!card || typeof card.name !== "string" || typeof card.count !== "number") continue
      const entry: PastedDeckEntry = {
        name: card.name,
        quantity: card.count,
        board,
        ...(typeof identifiers?.scryfallId === "string"
          ? { scryfallId: identifiers.scryfallId }
          : {}),
      }
      const key = printingKey(entry)
      const current = entries.get(key)
      entries.set(key, { ...entry, quantity: (current?.quantity ?? 0) + entry.quantity })
    }
  }
  return {
    name: typeof deck.name === "string" ? deck.name : "Imported deck",
    entries: [...entries.values()],
  }
}

async function resolveEntries(ctx: ActionCtx, entries: PastedDeckEntry[]) {
  if (entries.length === 0)
    throw new ConvexError({
      code: "empty_deck_list",
      message: "No cards were found in this deck list",
    })
  if (entries.length > MAX_DECK_CARDS)
    throw new ConvexError({
      code: "deck_too_large",
      message: `A deck may contain at most ${MAX_DECK_CARDS} entries`,
    })
  const { found, failure } = await resolveScryfallCards(ctx, entries)
  /** why: a refused lookup would list real cards as unmatched, and a precon would cache that broken copy for every user. */
  if (failure) throw failure
  const cards: ResolvedDeckCard[] = []
  const unresolved = new Set<string>()
  for (const entry of entries) {
    const card = found.get(lookupKey(entry))
    if (card) cards.push({ ...card, quantity: entry.quantity, board: entry.board })
    else unresolved.add(entry.originalReference ?? entry.name)
  }
  return { cards, unresolved: [...unresolved].sort() }
}

function cachedCard(card: ResolvedDeckCard): CachedPreconstructedCard {
  return {
    oracleId: card.oracleId,
    scryfallId: card.scryfallId,
    name: card.name,
    ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
    ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
    quantity: card.quantity,
    board: card.board,
  }
}

function cachedPreconstructedDeck(
  cached: Doc<"resolvedPreconstructedDecks">,
): ResolvedPreconstructedDeck {
  return { name: cached.name, cards: cached.cards, unresolved: cached.unresolved }
}

function outlineFromResolved(
  cached: Doc<"resolvedPreconstructedDecks">,
): PreconstructedDeckOutline {
  return {
    name: cached.name,
    cards: cached.cards.map(({ name, quantity, board, scryfallId }) => ({
      name,
      quantity,
      board,
      scryfallId,
    })),
  }
}

function outlineFromCache(cached: Doc<"preconstructedDeckOutlines">): PreconstructedDeckOutline {
  return { name: cached.name, cards: cached.cards }
}

export const resolvedPreconstructedCache = internalQuery({
  args: { fileName: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique(),
})

export const storeResolvedPreconstructed = internalMutation({
  args: {
    fileName: v.string(),
    name: v.string(),
    cards: v.array(cachedPreconstructedCardValidator),
    unresolved: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.cards.length + args.unresolved.length > MAX_DECK_CARDS)
      throw new ConvexError({
        code: "deck_too_large",
        message: `A deck may contain at most ${MAX_DECK_CARDS} entries`,
      })
    const existing = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    const value = { ...args, fetchedAt: Date.now() }
    if (existing) {
      await ctx.db.replace(existing._id, { ...value, ...refreshLeaseOf(existing) })
      return existing._id
    }
    return await ctx.db.insert("resolvedPreconstructedDecks", value)
  },
})

function refreshLeaseOf(cached: Doc<"resolvedPreconstructedDecks">) {
  return {
    ...(cached.refreshingUntil === undefined ? {} : { refreshingUntil: cached.refreshingUntil }),
    ...(cached.refreshClaimId === undefined ? {} : { refreshClaimId: cached.refreshClaimId }),
  }
}

export const preconstructedOutlineCache = internalQuery({
  args: { fileName: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("preconstructedDeckOutlines")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique(),
})

export const storePreconstructedOutline = internalMutation({
  args: {
    fileName: v.string(),
    name: v.string(),
    cards: v.array(preconstructedOutlineCardValidator),
  },
  handler: async (ctx, args) => {
    if (args.cards.length > MAX_DECK_CARDS)
      throw new ConvexError({
        code: "deck_too_large",
        message: `A deck may contain at most ${MAX_DECK_CARDS} entries`,
      })
    const existing = await ctx.db
      .query("preconstructedDeckOutlines")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    const value = { ...args, fetchedAt: Date.now() }
    if (existing) {
      await ctx.db.replace(existing._id, value)
      return existing._id
    }
    return await ctx.db.insert("preconstructedDeckOutlines", value)
  },
})

export const claimResolvedPreconstructedRefresh = internalMutation({
  args: { fileName: v.string(), claimId: v.string() },
  handler: async (ctx, args) => {
    const cached = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    if (!cached || (cached.refreshingUntil ?? 0) > Date.now()) return false
    await ctx.db.patch(cached._id, {
      refreshingUntil: Date.now() + PRECON_REFRESH_LEASE_MS,
      refreshClaimId: args.claimId,
    })
    return true
  },
})

export const releaseResolvedPreconstructedRefresh = internalMutation({
  args: { fileName: v.string(), claimId: v.string() },
  handler: async (ctx, args) => {
    const cached = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    if (cached?.refreshClaimId === args.claimId)
      await ctx.db.patch(cached._id, { refreshingUntil: undefined, refreshClaimId: undefined })
    return null
  },
})

export const claimColdPreconstructedFetch = internalMutation({
  args: { fileName: v.string(), claimId: v.string() },
  handler: async (ctx, args) => {
    const cached = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    if (cached) return false

    const existing = await ctx.db
      .query("preconstructedDeckFetches")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    const now = Date.now()
    if (existing && existing.leaseUntil > now) return false

    const value = {
      fileName: args.fileName,
      claimId: args.claimId,
      leaseUntil: now + PRECON_COLD_FETCH_LEASE_MS,
    }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("preconstructedDeckFetches", value)
    return true
  },
})

export const coldPreconstructedFetchStatus = internalQuery({
  args: { fileName: v.string() },
  handler: async (ctx, args) => {
    const cached = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    if (cached) return { cached, outline: null, leaseUntil: null }
    const outline = await ctx.db
      .query("preconstructedDeckOutlines")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    const fetch = await ctx.db
      .query("preconstructedDeckFetches")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    return { cached: null, outline, leaseUntil: fetch?.leaseUntil ?? null }
  },
})

export const releaseColdPreconstructedFetch = internalMutation({
  args: { fileName: v.string(), claimId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("preconstructedDeckFetches")
      .withIndex("by_file_name", (query) => query.eq("fileName", args.fileName))
      .unique()
    if (existing?.claimId === args.claimId) await ctx.db.delete(existing._id)
    return null
  },
})

export const pruneResolvedPreconstructedCache = internalMutation({
  args: {},
  handler: async (ctx) => {
    const expired = await ctx.db
      .query("resolvedPreconstructedDecks")
      .withIndex("by_fetched_at", (query) =>
        query.lt("fetchedAt", Date.now() - RESOLVED_PRECON_RETENTION_MS),
      )
      .take(MAX_CACHE_PRUNE)
    for (const cached of expired) await ctx.db.delete(cached._id)
    const expiredOutlines = await ctx.db
      .query("preconstructedDeckOutlines")
      .withIndex("by_fetched_at", (query) =>
        query.lt("fetchedAt", Date.now() - RESOLVED_PRECON_RETENTION_MS),
      )
      .take(MAX_CACHE_PRUNE - expired.length)
    for (const outline of expiredOutlines) await ctx.db.delete(outline._id)
    return expired.length + expiredOutlines.length
  },
})

export const catalog = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query("preconCatalogs").first(),
})

function preconDeckEquals(left: PreconstructedDeck, right: PreconstructedDeck) {
  return (
    left.fileName === right.fileName &&
    left.name === right.name &&
    left.code === right.code &&
    left.setName === right.setName &&
    left.releaseDate === right.releaseDate &&
    left.type === right.type
  )
}

function mergePreservedSetNames(
  incoming: readonly PreconstructedDeck[],
  existing?: readonly PreconstructedDeck[],
): PreconstructedDeck[] {
  if (!existing?.length) return [...incoming]
  const setNames = new Map<string, string>()
  for (const deck of existing) {
    if (deck.setName) setNames.set(deck.fileName, deck.setName)
  }
  return incoming.map((deck) => {
    if (deck.setName) return deck
    const preserved = setNames.get(deck.fileName)
    return preserved ? { ...deck, setName: preserved } : deck
  })
}

function sortedByReleaseDate(decks: readonly PreconstructedDeck[]) {
  // why: rows tie on fetchedAt, so inserting oldest first makes the newest-first index list recent releases first.
  return [...decks].sort((left, right) =>
    (left.releaseDate ?? "").localeCompare(right.releaseDate ?? ""),
  )
}

export const storeCatalog = internalMutation({
  args: { decks: v.array(preconDeckValidator), fillIdentity: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("preconCatalogs").first()
    const now = Date.now()
    const decks = mergePreservedSetNames(args.decks, existing?.decks)
    const fillIdentity = args.fillIdentity ? { fillIdentity: true } : {}
    const existingSynced =
      existing?.rowsSyncedAt !== undefined &&
      (await ctx.db
        .query("deckCatalogs")
        .withIndex("by_game_and_source_and_external_id", (q) =>
          q.eq("game", "mtg").eq("source", PRECON_SOURCE),
        )
        .first()) !== null

    if (existing && existingSynced) {
      const existingByFile = new Map(existing.decks.map((deck) => [deck.fileName, deck]))
      const changed = decks.filter((deck) => {
        const previous = existingByFile.get(deck.fileName)
        return !previous || !preconDeckEquals(deck, previous)
      })
      const sameList =
        changed.length === 0 &&
        decks.length === existing.decks.length &&
        decks.every((deck, index) => preconDeckEquals(deck, existing.decks[index]))

      if (changed.length === 0) {
        await ctx.db.patch(existing._id, {
          fetchedAt: now,
          refreshRequestedAt: undefined,
          ...(sameList ? {} : { decks }),
        })
        return null
      }

      const needsIdentityReset = changed.some((deck) => {
        const format = preconstructedFormat(deck.type)
        return format !== undefined && hasCommandZone(DEFAULT_DECK_GAME, format)
      })
      await ctx.db.patch(existing._id, {
        fetchedAt: now,
        refreshRequestedAt: undefined,
        decks,
        rowsSyncedAt: undefined,
        ...(needsIdentityReset ? { identityCompleteAt: undefined } : {}),
      })
      if (changed.length <= PRECON_ROW_BATCH) {
        await ctx.scheduler.runAfter(0, internal.deckImports.syncPreconRows, {
          decks: sortedByReleaseDate(changed),
          catalogId: existing._id,
          fetchedAt: now,
          ...fillIdentity,
        })
      } else {
        await ctx.scheduler.runAfter(0, internal.deckImports.syncPreconRows, {
          offset: 0,
          fetchedAt: now,
          ...fillIdentity,
        })
      }
      return null
    }

    const value = { fetchedAt: now, decks }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("preconCatalogs", value)
    await ctx.scheduler.runAfter(0, internal.deckImports.syncPreconRows, {
      offset: 0,
      fetchedAt: now,
      ...fillIdentity,
    })
    return null
  },
})

export const syncPreconRows = internalMutation({
  args: {
    offset: v.optional(v.number()),
    decks: v.optional(v.array(preconDeckValidator)),
    catalogId: v.optional(v.id("preconCatalogs")),
    fetchedAt: v.optional(v.number()),
    fillIdentity: v.optional(v.boolean()),
    missingIdentity: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    let batch: PreconstructedDeck[]
    let fetchedAt: number
    let catalogId: Id<"preconCatalogs"> | undefined
    let nextOffset: number | undefined

    if (args.decks) {
      batch = args.decks
      fetchedAt = args.fetchedAt ?? Date.now()
      catalogId = args.catalogId
      if (catalogId && args.fetchedAt !== undefined) {
        const current = await ctx.db.get(catalogId)
        if (!current || current.fetchedAt !== args.fetchedAt) return null
      }
    } else {
      const catalog = await ctx.db.query("preconCatalogs").first()
      if (!catalog) return null
      if (args.fetchedAt !== undefined && catalog.fetchedAt !== args.fetchedAt) return null
      const offset = args.offset ?? 0
      const decks = sortedByReleaseDate(catalog.decks)
      batch = decks.slice(offset, offset + PRECON_ROW_BATCH)
      fetchedAt = catalog.fetchedAt
      catalogId = catalog._id
      if (offset + PRECON_ROW_BATCH < decks.length) nextOffset = offset + PRECON_ROW_BATCH
    }

    let missingIdentity = args.missingIdentity ?? false
    for (const deck of batch) {
      const publishedAt = deck.releaseDate ? Date.parse(deck.releaseDate) : Number.NaN
      const row = {
        game: "mtg",
        source: PRECON_SOURCE,
        externalId: deck.fileName,
        kind: "official",
        name: deck.name,
        format: preconstructedFormat(deck.type),
        ...(Number.isNaN(publishedAt) ? {} : { publishedAt }),
      }
      const existing = await ctx.db
        .query("deckCatalogs")
        .withIndex("by_game_and_source_and_external_id", (q) =>
          q.eq("game", row.game).eq("source", row.source).eq("externalId", row.externalId),
        )
        .unique()
      // why: a failed set list leaves deck.setName empty, so the stored name keeps its search terms.
      const setName = deck.setName ?? existing?.setName
      const searchText = preconSearchText({
        ...row,
        setName,
        commanderNames: existing?.commanderNames,
      })
      const synced = { ...row, ...(setName ? { setName } : {}), searchText }
      const needsIdentity =
        row.format !== undefined &&
        hasCommandZone(DEFAULT_DECK_GAME, row.format) &&
        (existing?.identityColors === undefined || existing?.commanderNames === undefined)
      if (!existing) {
        await ctx.db.insert("deckCatalogs", { ...synced, fetchedAt })
        if (needsIdentity) missingIdentity = true
      } else if (
        existing.name !== row.name ||
        existing.format !== row.format ||
        existing.publishedAt !== row.publishedAt ||
        existing.setName !== setName ||
        existing.searchText !== searchText
      ) {
        await ctx.db.patch(existing._id, { ...synced, publishedAt: row.publishedAt })
        if (needsIdentity) missingIdentity = true
      }
    }
    if (nextOffset !== undefined) {
      await ctx.scheduler.runAfter(0, internal.deckImports.syncPreconRows, {
        offset: nextOffset,
        fetchedAt,
        ...(args.fillIdentity ? { fillIdentity: true } : {}),
        ...(missingIdentity ? { missingIdentity: true } : {}),
      })
    } else if (catalogId) {
      await ctx.db.patch(catalogId, {
        rowsSyncedAt: fetchedAt,
        ...(missingIdentity ? { identityCompleteAt: undefined } : {}),
      })
      if (args.fillIdentity && missingIdentity)
        await ctx.scheduler.runAfter(0, internal.deckImports.fillPreconIdentity, { cursor: null })
    }
    return null
  },
})

export const preconIdentityPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const catalog = cursor === null ? await ctx.db.query("preconCatalogs").first() : null
    const page = await ctx.db
      .query("deckCatalogs")
      .withIndex("by_game_and_source_and_external_id", (q) =>
        q.eq("game", DEFAULT_DECK_GAME).eq("source", PRECON_SOURCE),
      )
      .paginate({ cursor, numItems: PRECON_IDENTITY_PAGE })
    return {
      missing: page.page.flatMap(({ _id, externalId, format, identityColors, commanderNames }) =>
        (identityColors === undefined || commanderNames === undefined) &&
        hasCommandZone(DEFAULT_DECK_GAME, format) &&
        format
          ? [{ id: _id, fileName: externalId, format }]
          : [],
      ),
      cursor: page.isDone ? null : page.continueCursor,
      rowsSyncedAt: catalog?.rowsSyncedAt,
    }
  },
})

export const storePreconIdentity = internalMutation({
  args: {
    id: v.id("deckCatalogs"),
    identityColors: v.optional(v.array(v.string())),
    commanderNames: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { id, ...identity }) => {
    const row = await ctx.db.get(id)
    if (row)
      await ctx.db.patch(id, { ...identity, searchText: preconSearchText({ ...row, ...identity }) })
    return null
  },
})

export const markPreconIdentityComplete = internalMutation({
  args: { expectedRowsSyncedAt: v.optional(v.number()) },
  handler: async (ctx, { expectedRowsSyncedAt }) => {
    const catalog = await ctx.db.query("preconCatalogs").first()
    if (
      !catalog ||
      catalog.rowsSyncedAt === undefined ||
      expectedRowsSyncedAt === undefined ||
      catalog.rowsSyncedAt !== expectedRowsSyncedAt
    )
      return null
    await ctx.db.patch(catalog._id, { identityCompleteAt: Date.now() })
    return null
  },
})

/** why: MTGJSON's deck list has no colors or commanders, so each command-zone precon's file is read once; failed fetches retry on the next refresh. */
export const fillPreconIdentity = internalAction({
  args: {
    cursor: v.union(v.string(), v.null()),
    hadFailure: v.optional(v.boolean()),
    expectedRowsSyncedAt: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, hadFailure, expectedRowsSyncedAt }): Promise<null> => {
    const page: {
      missing: Array<{ id: Id<"deckCatalogs">; fileName: string; format: string }>
      cursor: string | null
      rowsSyncedAt?: number
    } = await ctx.runQuery(internal.deckImports.preconIdentityPage, { cursor })
    const syncRevision = cursor === null ? page.rowsSyncedAt : expectedRowsSyncedAt
    let anyFailure = hadFailure ?? false
    for (const row of page.missing) {
      const identity = await fetchMtgJsonDeck(ctx, withPreconstructedExtension(row.fileName)).then(
        (payload) => mtgJsonIdentity(row.format, payload),
        () => undefined,
      )
      if (identity?.identityColors || identity?.commanderNames)
        await ctx.runMutation(internal.deckImports.storePreconIdentity, { id: row.id, ...identity })
      if (identity?.identityColors === undefined || identity?.commanderNames === undefined)
        anyFailure = true
    }
    if (page.cursor !== null)
      await ctx.scheduler.runAfter(0, internal.deckImports.fillPreconIdentity, {
        cursor: page.cursor,
        ...(anyFailure ? { hadFailure: true } : {}),
        ...(syncRevision !== undefined ? { expectedRowsSyncedAt: syncRevision } : {}),
      })
    else if (!anyFailure && syncRevision !== undefined)
      await ctx.runMutation(internal.deckImports.markPreconIdentityComplete, {
        expectedRowsSyncedAt: syncRevision,
      })
    return null
  },
})

export const startPreconRowSync = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("deckCatalogs")
      .withIndex("by_game_and_source_and_external_id", (q) =>
        q.eq("game", "mtg").eq("source", PRECON_SOURCE),
      )
      .first()
    if (!row) await ctx.scheduler.runAfter(0, internal.deckImports.syncPreconRows, { offset: 0 })
    return null
  },
})

export async function ensurePreconRows(ctx: ActionCtx) {
  await preconCatalog(ctx)
  await ctx.runMutation(internal.deckImports.startPreconRowSync, {})
}

// why: set names only add search terms, so a failed set list still refreshes the decks.
async function fetchSetNames() {
  const envelope: unknown = await fetch(`${MTGJSON_BASE_URL}/SetList.json`, {
    signal: AbortSignal.timeout(10_000),
  })
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined)
  const sets = objectRecord(envelope)?.data
  return new Map(
    (Array.isArray(sets) ? sets : []).flatMap((value) => {
      const set = objectRecord(value)
      return typeof set?.code === "string" && typeof set.name === "string"
        ? [[set.code, set.name] as const]
        : []
    }),
  )
}

async function fetchPreconCatalog() {
  const [response, setNames] = await Promise.all([
    fetch(`${MTGJSON_BASE_URL}/DeckList.json`, { signal: AbortSignal.timeout(10_000) }),
    fetchSetNames(),
  ])
  if (!response.ok)
    throw new ConvexError({
      code: "precon_search_unavailable",
      message: `Official deck search is temporarily unavailable (${response.status})`,
    })
  const envelope = objectRecord((await response.json()) as unknown)
  const data = Array.isArray(envelope?.data) ? envelope.data : []
  return data
    .map((value) => preconFromValue(value, setNames))
    .filter((deck): deck is PreconstructedDeck => deck !== null)
    .slice(0, MAX_PRECON_CATALOG)
}

export const requestCatalogRefresh = internalMutation({
  args: { force: v.optional(v.boolean()), fillIdentity: v.optional(v.boolean()) },
  handler: async (ctx, { force, fillIdentity }) => {
    const cached = await ctx.db.query("preconCatalogs").first()
    if (!cached) return { identityPending: false }
    const identityPending = cached.identityCompleteAt === undefined
    const now = Date.now()
    if (
      (!force && now - cached.fetchedAt < PRECON_CATALOG_TTL_MS) ||
      now - (cached.refreshRequestedAt ?? 0) < 5 * 60 * 1000
    )
      return { identityPending }
    await ctx.db.patch(cached._id, { refreshRequestedAt: now })
    await ctx.scheduler.runAfter(
      0,
      internal.deckImports.refreshCatalog,
      fillIdentity ? { fillIdentity: true } : {},
    )
    return { identityPending }
  },
})

export const refreshCatalog = internalAction({
  args: { fillIdentity: v.optional(v.boolean()) },
  handler: async (ctx, { fillIdentity }) => {
    const decks = await fetchPreconCatalog()
    await ctx.runMutation(internal.deckImports.storeCatalog, {
      decks,
      ...(fillIdentity ? { fillIdentity: true } : {}),
    })
  },
})

async function preconCatalog(ctx: ActionCtx) {
  const cached: Doc<"preconCatalogs"> | null = await ctx.runQuery(internal.deckImports.catalog, {})
  if (cached) {
    if (Date.now() - cached.fetchedAt >= PRECON_CATALOG_TTL_MS)
      await ctx.runMutation(internal.deckImports.requestCatalogRefresh, {})
    return cached.decks
  }
  await limitDeckImport(ctx)
  const decks = await fetchPreconCatalog()
  await ctx.runMutation(internal.deckImports.storeCatalog, { decks })
  return decks
}

function withPreconstructedExtension(fileName: string) {
  return fileName.endsWith(".json") ? fileName : `${fileName}.json`
}

async function assertGuestPreconstructedInCatalog(ctx: ActionCtx, fileName: string) {
  const decks = await preconCatalog(ctx)
  if (!decks.some((deck) => withPreconstructedExtension(deck.fileName) === fileName))
    throw new ConvexError({
      code: "catalog_deck_not_found",
      message: "Preconstructed deck not found",
    })
}

function normalizedPreconstructedFileName(fileName: string) {
  if (!/^[\p{L}\p{N}_.-]{1,200}$/u.test(fileName))
    throw new ConvexError({ code: "invalid_deck_identifier", message: "Invalid deck identifier" })
  return withPreconstructedExtension(fileName)
}

async function cachedPreconstructedOutline(
  ctx: ActionCtx,
  fileName: string,
): Promise<PreconstructedDeckOutline | null> {
  const resolved: Doc<"resolvedPreconstructedDecks"> | null = await ctx.runQuery(
    internal.deckImports.resolvedPreconstructedCache,
    { fileName },
  )
  if (resolved) return outlineFromResolved(resolved)
  const outline: Doc<"preconstructedDeckOutlines"> | null = await ctx.runQuery(
    internal.deckImports.preconstructedOutlineCache,
    { fileName },
  )
  return outline ? outlineFromCache(outline) : null
}

async function fetchAndCachePreconstructedOutline(
  ctx: ActionCtx,
  fileName: string,
  forceRefresh = false,
): Promise<PreconstructedDeckOutline> {
  if (!forceRefresh) {
    const cached = await cachedPreconstructedOutline(ctx, fileName)
    if (cached) return cached
  }
  const deck = mtgJsonEntries(await fetchMtgJsonDeck(ctx, fileName))
  const outline = { name: deck.name, cards: deck.entries }
  await ctx.runMutation(internal.deckImports.storePreconstructedOutline, {
    fileName,
    ...outline,
  })
  return outline
}

async function fetchMtgJsonDeck(ctx: ActionCtx, fileName: string): Promise<unknown> {
  const waitMs = await ctx.runMutation(internal.externalApiRateLimits.reserve, {
    bucket: "mtgjson:decks",
    intervalMs: 100,
  })
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
  const response = await fetch(`${MTGJSON_BASE_URL}/decks/${encodeURIComponent(fileName)}`, {
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new ConvexError({
      code: "precon_import_unavailable",
      message: "Official deck import is temporarily unavailable",
    })
  })
  if (!response.ok)
    throw new ConvexError({
      code: "precon_import_unavailable",
      message: `Official deck import is temporarily unavailable (${response.status})`,
    })
  return (await response.json()) as unknown
}

async function fetchAndCachePreconstructed(
  ctx: ActionCtx,
  fileName: string,
  refreshOutline = false,
): Promise<ResolvedPreconstructedDeck> {
  const deck = await fetchAndCachePreconstructedOutline(ctx, fileName, refreshOutline)
  const resolved = await resolveEntries(ctx, deck.cards)
  const result = {
    name: deck.name,
    cards: resolved.cards.map(cachedCard),
    unresolved: resolved.unresolved,
  }
  await ctx.runMutation(internal.deckImports.storeResolvedPreconstructed, {
    fileName,
    ...result,
  })
  return result
}

async function previewColdPreconstructed(
  ctx: ActionCtx,
  fileName: string,
): Promise<PreconstructedDeckOutline> {
  const claimId = crypto.randomUUID()
  let pollMs = 100

  while (true) {
    const claimed: boolean = await ctx.runMutation(
      internal.deckImports.claimColdPreconstructedFetch,
      { fileName, claimId },
    )
    if (claimed) {
      try {
        return await fetchAndCachePreconstructedOutline(ctx, fileName)
      } finally {
        await ctx.runMutation(internal.deckImports.releaseColdPreconstructedFetch, {
          fileName,
          claimId,
        })
      }
    }

    const status: {
      cached: Doc<"resolvedPreconstructedDecks"> | null
      outline: Doc<"preconstructedDeckOutlines"> | null
      leaseUntil: number | null
    } = await ctx.runQuery(internal.deckImports.coldPreconstructedFetchStatus, { fileName })
    if (status.cached) return outlineFromResolved(status.cached)
    if (status.outline) return outlineFromCache(status.outline)
    if (status.leaseUntil === null || status.leaseUntil <= Date.now()) continue

    await new Promise((resolve) => setTimeout(resolve, pollMs))
    pollMs = Math.min(pollMs * 2, PRECON_COLD_FETCH_POLL_MAX_MS)
  }
}

async function resolveColdPreconstructed(
  ctx: ActionCtx,
  fileName: string,
): Promise<ResolvedPreconstructedDeck> {
  const claimId = crypto.randomUUID()
  let pollMs = 100

  while (true) {
    const claimed: boolean = await ctx.runMutation(
      internal.deckImports.claimColdPreconstructedFetch,
      { fileName, claimId },
    )
    if (claimed) {
      try {
        return await fetchAndCachePreconstructed(ctx, fileName)
      } finally {
        await ctx.runMutation(internal.deckImports.releaseColdPreconstructedFetch, {
          fileName,
          claimId,
        })
      }
    }

    const status: {
      cached: Doc<"resolvedPreconstructedDecks"> | null
      outline: Doc<"preconstructedDeckOutlines"> | null
      leaseUntil: number | null
    } = await ctx.runQuery(internal.deckImports.coldPreconstructedFetchStatus, { fileName })
    if (status.cached) return cachedPreconstructedDeck(status.cached)
    if (status.leaseUntil === null || status.leaseUntil <= Date.now()) continue

    await new Promise((resolve) => setTimeout(resolve, pollMs))
    pollMs = Math.min(pollMs * 2, PRECON_COLD_FETCH_POLL_MAX_MS)
  }
}

export const refreshResolvedPreconstructed = internalAction({
  args: { fileName: v.string(), claimId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    try {
      await fetchAndCachePreconstructed(ctx, args.fileName, true)
    } finally {
      await ctx.runMutation(internal.deckImports.releaseResolvedPreconstructedRefresh, args)
    }
    return null
  },
})

export const searchPreconstructed = action({
  args: { query: v.string(), format: v.optional(v.string()) },
  handler: async (ctx, args): Promise<PreconstructedDeck[]> => {
    const query = args.query.trim().toLocaleLowerCase()
    const format = args.format?.trim().toLocaleLowerCase()
    if (query.length > 120) return []
    if (query.length < 2 && !format) return []
    const decks = await preconCatalog(ctx)
    return decks
      .filter((deck) => !format || preconstructedFormat(deck.type) === format)
      .filter(
        (deck) =>
          query.length < 2 ||
          [deck.name, deck.code, deck.type].some((value) =>
            value?.toLocaleLowerCase().includes(query),
          ),
      )
      .sort((left, right) => (right.releaseDate ?? "").localeCompare(left.releaseDate ?? ""))
      .slice(0, MAX_PRECON_RESULTS)
  },
})

export const previewPreconstructed = action({
  args: { fileName: v.string() },
  handler: async (ctx, args): Promise<PreconstructedDeckOutline> => {
    const fileName = normalizedPreconstructedFileName(args.fileName)
    const cached = await cachedPreconstructedOutline(ctx, fileName)
    if (cached) return cached
    if (!(await ctx.auth.getUserIdentity())) await assertGuestPreconstructedInCatalog(ctx, fileName)
    await limitDeckImport(ctx)
    return await previewColdPreconstructed(ctx, fileName)
  },
})

export const resolvePreconstructed = action({
  args: { fileName: v.string() },
  handler: async (ctx, args): Promise<ResolvedPreconstructedDeck> => {
    const fileName = normalizedPreconstructedFileName(args.fileName)
    const cached: Doc<"resolvedPreconstructedDecks"> | null = await ctx.runQuery(
      internal.deckImports.resolvedPreconstructedCache,
      { fileName },
    )
    if (cached && Date.now() - cached.fetchedAt < RESOLVED_PRECON_TTL_MS)
      return cachedPreconstructedDeck(cached)
    if (!(await ctx.auth.getUserIdentity())) await assertGuestPreconstructedInCatalog(ctx, fileName)
    if (cached) {
      const claimId = crypto.randomUUID()
      const claimed: boolean = await ctx.runMutation(
        internal.deckImports.claimResolvedPreconstructedRefresh,
        { fileName, claimId },
      )
      if (claimed)
        await ctx.scheduler.runAfter(0, internal.deckImports.refreshResolvedPreconstructed, {
          fileName,
          claimId,
        })
      return cachedPreconstructedDeck(cached)
    }
    await limitDeckImport(ctx)
    return await resolveColdPreconstructed(ctx, fileName)
  },
})

async function resolveGenericDeck(
  ctx: ActionCtx,
  game: ProviderGame,
  entries: DeckListEntry[],
): Promise<{ cards: GenericDeckCard[]; unresolved: string[] }> {
  const provider = integrationFor(game).capabilities.deckImport.provider
  const startedAt = Date.now()
  try {
    const resolved = await resolveGenericEntries(ctx, game, entries)
    const finishedAt = Date.now()
    await ctx.runMutation(internal.providerHealth.record, {
      game,
      provider,
      operation: "deck-resolution",
      status: resolved.unresolved.length > 0 ? "degraded" : "healthy",
      lastAttemptAt: finishedAt,
      ...(resolved.cards.length > resolved.unresolved.length ? { lastSuccessAt: finishedAt } : {}),
      responseMs: Math.max(0, finishedAt - startedAt),
      message: `${resolved.cards.length - resolved.unresolved.length} resolved, ${resolved.unresolved.length} unresolved`,
    })
    return resolved
  } catch (error) {
    const data = error instanceof ConvexError ? objectRecord(error.data) : null
    if (data?.code === "empty_deck_list" || data?.code === "deck_too_large") throw error
    const finishedAt = Date.now()
    await ctx.runMutation(internal.providerHealth.record, {
      game,
      provider,
      operation: "deck-resolution",
      status: "unavailable",
      lastAttemptAt: finishedAt,
      responseMs: Math.max(0, finishedAt - startedAt),
      message: error instanceof Error ? error.message : "Deck resolution failed",
    })
    throw error
  }
}

export const resolvePasted = action({
  args: { list: v.string(), game: v.optional(v.string()) },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { cards: ResolvedDeckCard[]; unresolved: string[]; invalidLines: string[] }
    | { cards: GenericDeckCard[]; unresolved: string[]; invalidLines: string[] }
  > => {
    await limitDeckImport(ctx)
    const game = assertGameSystem(args.game ?? "mtg")
    await requireActionCapability(ctx, game, "deckImport")
    if (isProviderGame(game)) {
      const parsed = parseGenericDeckList(args.list, game)
      const resolved = await resolveGenericDeck(ctx, game, parsed.entries)
      return { ...resolved, invalidLines: parsed.invalidLines }
    }
    const parsed = parsePastedDeckList(args.list)
    const resolved = await resolveEntries(ctx, parsed.entries)
    return { ...resolved, invalidLines: parsed.invalidLines }
  },
})

async function recordDeckSource<T>(
  ctx: ActionCtx,
  game: GameSystemId,
  source: DeckSource,
  load: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now()
  const record = async (status: "healthy" | "degraded" | "unavailable", message: string) => {
    const finishedAt = Date.now()
    await ctx.runMutation(internal.providerHealth.record, {
      game,
      provider: source,
      operation: "deck-link",
      status,
      lastAttemptAt: finishedAt,
      ...(status === "healthy" ? { lastSuccessAt: finishedAt } : {}),
      responseMs: Math.max(0, finishedAt - startedAt),
      message,
    })
  }
  try {
    const result = await load()
    await record("healthy", "Deck loaded")
    return result
  } catch (error) {
    const code = error instanceof ConvexError ? objectRecord(error.data)?.code : undefined
    await record(
      code === `${source}_invalid_deck` ? "degraded" : "unavailable",
      error instanceof Error ? error.message : "Deck link failed",
    )
    throw error
  }
}

type DeckLinkResult = {
  sourceName: string
  name: string
  format?: string
  author?: string
  sourceUrl: string
  unresolved: string[]
  invalidLines: string[]
} & ({ cards: ResolvedDeckCard[] } | { cards: GenericDeckCard[] })

export const resolveLink = action({
  args: { url: v.string(), game: v.string() },
  handler: async (ctx, args): Promise<DeckLinkResult> => {
    const game = assertGameSystem(args.game)
    if (!isProviderGame(game)) {
      const link = archidektDeckLink(args.url)
      await limitDeckImport(ctx)
      await requireActionCapability(ctx, game, "deckImport")
      const deck = await recordDeckSource(ctx, game, "archidekt", () => loadArchidektDeck(link))
      return { sourceName: "Archidekt", ...(await resolveArchidektDeck(ctx, link, deck)) }
    }
    const source = GAME_PROVIDERS[game].deckLink
    if (!source)
      throw new ConvexError({
        code: "deck_link_unsupported",
        message: "Deck links are not supported for this game",
      })
    const link = source.open(args.url)
    await limitDeckImport(ctx)
    await requireActionCapability(ctx, game, "deckImport")
    await source.throttle?.(ctx)
    const { entries, ...deck } = await recordDeckSource(ctx, game, source.source, link.load)
    const resolved = await resolveGenericDeck(ctx, game, entries)
    return { sourceName: source.sourceName, ...deck, sourceUrl: link.sourceUrl, ...resolved }
  },
})
