import { ConvexError, v, type Infer } from "convex/values"

import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server"
import { action, internalMutation, internalQuery, query } from "./_generated/server"
import { actionCapabilityEnabled, requireActionCapability } from "./lib/actionCapabilities"
import { cardImageCandidates } from "./lib/cardImageFallback"
import { fetchCardNameCatalog, isCatalogName } from "./lib/cardNameCatalog"
import { limitCardLookup } from "./lib/deckRateLimits"
import {
  nameSearchKey,
  rankByName,
  type CardCatalog,
  type CatalogCard,
  type NormalizedCard,
} from "./lib/games/cards"
import { normalizeScryfallCatalogCard } from "./lib/games/magic"
import { pokemonCardByReference } from "./lib/games/pokemon"
import { GAME_PROVIDERS, isProviderGame } from "./lib/games/providers"
import {
  assertGameSystem,
  integrationFor,
  requireReleasedCapability,
  type GameSystemId,
} from "./lib/integrations"
import { lookupKey } from "./lib/pastedDeckList"
import { SCRYFALL_COLLECTION_SIZE } from "./lib/policy"
import {
  type CardReference,
  fetchScryfall,
  normalizeScryfallCard,
  objectRecord,
  officialRulings,
} from "./lib/scryfall"
import {
  fetchScryfallCollection,
  resolveScryfallCards,
  type ScryfallCardLookup,
} from "./lib/scryfallCards"

const MAX_SEARCH_RESULTS = 20
const SCRYFALL_SYNTAX = /[:=<>!"()]|(^|\s)-|(^|\s)(and|or)(\s|$)/i
const MAX_CATALOG_QUERY_LENGTH = 120

function catalogWithoutImages(card: CatalogCard): CatalogCard {
  const { imageUrl: _imageUrl, smallImageUrl: _smallImageUrl, ...cardWithoutImages } = card
  return {
    ...cardWithoutImages,
    faces: card.faces.map((face) => {
      const { imageUrl: _faceImage, smallImageUrl: _faceSmallImage, ...faceWithoutImages } = face
      return faceWithoutImages
    }),
  }
}

function catalogResult(card: NormalizedCard, includeImages = true): CatalogCard {
  const printing = card.printings[0]
  const face = printing?.faces[0]
  const result: CatalogCard = {
    game: card.game,
    identityNamespace: card.identityNamespace,
    cardId: card.cardId,
    name: card.name,
    category: card.category,
    facets: card.facets,
    providerCardId: printing?.providerCardId,
    printingId: printing?.printingId,
    setCode: printing?.setCode,
    collectorNumber: printing?.collectorNumber,
    rarity: printing?.rarity,
    typeLabel: printing?.typeLabel,
    text: face?.text,
    imageUrl: face?.imageUrl,
    smallImageUrl: face?.smallImageUrl,
    faces: printing?.faces ?? [],
  }
  return includeImages ? result : catalogWithoutImages(result)
}

function hasCatalogImage(card: CatalogCard) {
  return Boolean(
    card.imageUrl ??
    card.smallImageUrl ??
    card.faces.find((face) => face.imageUrl !== undefined || face.smallImageUrl !== undefined),
  )
}

function cachedCardUsable(
  catalog: CardCatalog,
  card: CatalogCard,
  cardId: string,
  includeImages: boolean,
) {
  return (
    (catalog.cachedCardComplete?.(card) ?? true) &&
    (!includeImages || catalog.seeded?.owns(cardId) === true || hasCatalogImage(card))
  )
}

function responseStatus(error: unknown) {
  if (typeof error !== "object" || error === null || !("response" in error)) return undefined
  const response = error.response
  return response instanceof Response ? response.status : undefined
}

async function recordHealth(
  ctx: ActionCtx,
  input: {
    game: GameSystemId
    provider: string
    operation: string
    startedAt: number
    status: "healthy" | "degraded" | "unavailable"
    httpStatus?: number
    message: string
  },
) {
  const finishedAt = Date.now()
  await ctx.runMutation(internal.providerHealth.record, {
    game: input.game,
    provider: input.provider,
    operation: input.operation,
    status: input.status,
    lastAttemptAt: finishedAt,
    ...(input.status === "healthy" ? { lastSuccessAt: finishedAt } : {}),
    responseMs: Math.max(0, finishedAt - input.startedAt),
    ...(input.httpStatus === undefined ? {} : { httpStatus: input.httpStatus }),
    message: input.message,
  })
}

function scryfallSearchFailed(status: number): never {
  throw new ConvexError({
    code: "scryfall_unavailable",
    message: `Card search is temporarily unavailable (${status})`,
  })
}

type ScryfallOrder = "name" | "edhrec"

async function scryfallSearchData(
  ctx: ActionCtx,
  query: string,
  order: ScryfallOrder = "name",
  page = 1,
): Promise<{ data: unknown[]; total: number; hasMore: boolean }> {
  const path = `/cards/search?q=${encodeURIComponent(query)}&unique=cards&order=${order}${page > 1 ? `&page=${page}` : ""}`
  const response = await fetchScryfall(ctx, path)
  if (response.status === 404) return { data: [], total: 0, hasMore: false }
  if (!response.ok) scryfallSearchFailed(response.status)
  const payload = objectRecord((await response.json()) as unknown)
  const data: unknown[] = Array.isArray(payload?.data) ? payload.data : []
  return {
    data,
    total: typeof payload?.total_cards === "number" ? payload.total_cards : data.length,
    hasMore: payload?.has_more === true,
  }
}

const scryfallWords = (query: string) =>
  query
    .replace(/[^\s()]*[:<>=]+(?:"[^"]*"|[^\s()]*)/g, " ")
    .replace(/[()"]|(?:^|\s)(?:and|or)(?=\s|$)/gi, " ")
    .trim()

function printedName(card: unknown) {
  const record = objectRecord(card)
  const name = record?.printed_name ?? record?.name
  return typeof name === "string" ? name : ""
}

const oracleId = (card: unknown) => {
  const id = objectRecord(card)?.oracle_id
  return typeof id === "string" ? id : undefined
}

async function englishPrintings(ctx: ActionCtx, cards: unknown[]): Promise<unknown[]> {
  const oracleIds = [...new Set(cards.flatMap((card) => oracleId(card) ?? []))]
  if (!oracleIds.length) return []
  const response = await fetchScryfall(ctx, "/cards/collection", {
    method: "POST",
    body: JSON.stringify({ identifiers: oracleIds.map((oracle_id) => ({ oracle_id })) }),
  })
  if (!response.ok) scryfallSearchFailed(response.status)
  const payload = objectRecord((await response.json()) as unknown)
  const data: unknown[] = Array.isArray(payload?.data) ? payload.data : []
  const order = new Map(oracleIds.map((id, index) => [id, index]))
  const rank = (card: unknown) => order.get(oracleId(card) ?? "") ?? oracleIds.length
  return data.sort((a, b) => rank(a) - rank(b))
}

async function searchScryfall(
  ctx: ActionCtx,
  query: string,
  deviceId: string | undefined,
  { order, page = 1 }: { order?: ScryfallOrder; page?: number } = {},
): Promise<{ cards: CardReference[]; total: number; hasMore: boolean }> {
  if (query.length > 1024)
    throw new ConvexError({
      code: "query_too_long",
      message: "Choose fewer filters or shorten your search.",
    })
  if (query.length < 2) return { cards: [], total: 0, hasMore: false }
  await requireActionCapability(ctx, "mtg", "cardCatalog")
  await limitCardLookup(ctx, deviceId)
  const words = scryfallWords(query)
  let found: Awaited<ReturnType<typeof scryfallSearchData>>
  try {
    found = await scryfallSearchData(ctx, query, order, page)
  } catch (error) {
    if (!(error instanceof ConvexError) || SCRYFALL_SYNTAX.test(query)) throw error
    const saved: CardReference[] = await ctx
      .runQuery(internal.cards.searchSaved, { query })
      .catch(() => [])
    if (!saved.length || page > 1) throw error
    return { cards: saved, total: saved.length, hasMore: false }
  }
  if (!found.data.length && page === 1 && !/\blang:/i.test(query) && /[^\p{ASCII}]/u.test(words)) {
    const printed = await scryfallSearchData(ctx, `(${query}) lang:any`)
    const data = await englishPrintings(
      ctx,
      rankByName(printed.data, words, printedName).slice(0, MAX_SEARCH_RESULTS),
    )
    found = { data, total: data.length, hasMore: false }
  }
  const cards = found.data
    .map(normalizeScryfallCard)
    .filter((card): card is CardReference => card !== null)
  const result = { cards, total: found.total, hasMore: found.hasMore }
  if (page > 1) return result
  if (cards.length > 0)
    await ctx.runMutation(internal.cards.cacheMany, { cards: cards.slice(0, MAX_SEARCH_RESULTS) })
  const catalogCards = found.data
    .map(normalizeScryfallCatalogCard)
    .filter((card): card is NormalizedCard => card !== null)
    .slice(0, MAX_SEARCH_RESULTS)
  if (catalogCards.length > 0)
    await ctx.runMutation(internal.cardCatalog.cacheMany, { cards: catalogCards })
  return result
}

export const searchPage = action({
  args: { query: v.string(), page: v.number(), deviceId: v.optional(v.string()) },
  handler: async (
    ctx,
    { query, page, deviceId },
  ): Promise<{ cards: CardReference[]; total: number; hasMore: boolean }> =>
    await searchScryfall(ctx, query.trim(), deviceId, {
      order: scryfallWords(query) ? "name" : "edhrec",
      page,
    }),
})

export const search = action({
  args: { query: v.string(), game: v.optional(v.string()), deviceId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CardReference[] | CatalogCard[]> => {
    const query = args.query.trim()
    const game = assertGameSystem(args.game ?? "mtg")
    if (!isProviderGame(game))
      return (await searchScryfall(ctx, query, args.deviceId)).cards.slice(0, MAX_SEARCH_RESULTS)
    if (query.length < 2 || query.length > MAX_CATALOG_QUERY_LENGTH) return []
    await requireActionCapability(ctx, game, "cardCatalog")
    const includeImages = await actionCapabilityEnabled(ctx, game, "images")
    const cached: CatalogCard[] = await ctx.runQuery(internal.cardCatalog.searchCached, {
      game,
      query,
      limit: MAX_SEARCH_RESULTS,
    })
    const catalog = GAME_PROVIDERS[game].catalog
    const key = nameSearchKey(query)
    const seeded = key
      ? (catalog.seeded?.cards ?? [])
          .filter((card) => nameSearchKey(card.name).includes(key))
          .map((card) => catalogResult(card, includeImages))
      : []
    const withSeeded = (cards: CatalogCard[]) => {
      if (!seeded.length) return cards
      const ids = new Set(seeded.map((card) => card.cardId))
      return rankByName(
        [...seeded, ...cards.filter((card) => !ids.has(card.cardId))],
        query,
        (card) => card.name,
      ).slice(0, MAX_SEARCH_RESULTS)
    }
    const providerCached = cached.filter((card) => !catalog.seeded?.owns(card.cardId))
    if (
      catalog.bulk ||
      (providerCached.length > 0 && (!includeImages || providerCached.every(hasCatalogImage)))
    )
      return withSeeded(
        includeImages ? providerCached : providerCached.map((card) => catalogWithoutImages(card)),
      )
    const searchProvider = async () => {
      await limitCardLookup(ctx, args.deviceId)
      const provider = integrationFor(game).capabilities.cardCatalog.provider
      const startedAt = Date.now()
      try {
        const result = await catalog.search(ctx, query, includeImages)
        if (result.cards.length > 0)
          await ctx.runMutation(internal.cardCatalog.cacheMany, { cards: result.cards })
        await recordHealth(ctx, {
          game,
          provider,
          operation: "card-search",
          startedAt,
          status: "healthy",
          httpStatus: result.status,
          message: `${result.cards.length} cards normalized`,
        })
        return withSeeded(result.cards.map((card) => catalogResult(card, includeImages)))
      } catch (error) {
        await recordHealth(ctx, {
          game,
          provider,
          operation: "card-search",
          startedAt,
          status: "unavailable",
          ...(responseStatus(error) === undefined ? {} : { httpStatus: responseStatus(error) }),
          message: error instanceof Error ? error.message : "Provider search failed",
        })
        throw new ConvexError({
          code: "card_provider_unavailable",
          message: "Card search is temporarily unavailable",
        })
      }
    }
    if (!seeded.length) return await searchProvider()
    return await searchProvider().catch(() => withSeeded([]))
  },
})

export const keywordAbilities = action({
  args: { deviceId: v.optional(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, args): Promise<string[]> => {
    await requireActionCapability(ctx, "mtg", "cardCatalog")
    await limitCardLookup(ctx, args.deviceId)
    const response = await fetchScryfall(ctx, "/catalog/keyword-abilities")
    if (!response.ok)
      throw new ConvexError({
        code: "scryfall_unavailable",
        message: "Keyword abilities are temporarily unavailable",
      })
    const payload = objectRecord((await response.json()) as unknown)
    const data = payload?.data
    if (
      payload?.object !== "catalog" ||
      !Array.isArray(data) ||
      data.length === 0 ||
      data.length > 1024 ||
      !data.every(
        (keyword): keyword is string =>
          typeof keyword === "string" &&
          keyword.trim().length > 0 &&
          keyword.length <= 100 &&
          !/[\r\n]/.test(keyword),
      )
    )
      throw new ConvexError({
        code: "scryfall_invalid_response",
        message: "Invalid keyword abilities response",
      })
    return [...new Set(data)]
  },
})

const CARD_NAME_CATALOG_MAX_AGE_MS = 86_400_000
const CARD_NAME_CATALOG_REFRESH_CLAIM_MS = 120_000
const MAX_CACHED_PRINTINGS_PER_NAME = 8

const cardNameCatalogValidator = v.object({
  names: v.string(),
  alternateNames: v.string(),
  fetchedAt: v.number(),
})
type CardNameCatalog = Infer<typeof cardNameCatalogValidator>

export const cachedNameCatalog = internalQuery({
  args: { game: v.string() },
  handler: async (ctx, { game }) =>
    await ctx.db
      .query("cardNameCatalogs")
      .withIndex("by_game", (q) => q.eq("game", game))
      .unique(),
})

export const storeNameCatalog = internalMutation({
  args: { game: v.string(), names: v.string(), alternateNames: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("cardNameCatalogs")
      .withIndex("by_game", (q) => q.eq("game", args.game))
      .unique()
    const value = { ...args, fetchedAt: Date.now() }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("cardNameCatalogs", value)
    return null
  },
})

export const claimNameCatalogRefresh = internalMutation({
  args: { game: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { game }) => {
    const cached = await ctx.db
      .query("cardNameCatalogs")
      .withIndex("by_game", (q) => q.eq("game", game))
      .unique()
    const now = Date.now()
    if (!cached || now - cached.fetchedAt < CARD_NAME_CATALOG_MAX_AGE_MS) return false
    if (cached.refreshingUntil !== undefined && cached.refreshingUntil > now) return false
    await ctx.db.patch(cached._id, { refreshingUntil: now + CARD_NAME_CATALOG_REFRESH_CLAIM_MS })
    return true
  },
})

export const cardNameCatalog = action({
  args: { deviceId: v.optional(v.string()) },
  returns: cardNameCatalogValidator,
  handler: async (ctx, args): Promise<CardNameCatalog> => {
    await requireActionCapability(ctx, "mtg", "cardCatalog")
    const cached: Doc<"cardNameCatalogs"> | null = await ctx.runQuery(
      internal.cards.cachedNameCatalog,
      { game: "mtg" },
    )
    if (cached) {
      const copy = {
        names: cached.names,
        alternateNames: cached.alternateNames,
        fetchedAt: cached.fetchedAt,
      }
      if (Date.now() - cached.fetchedAt < CARD_NAME_CATALOG_MAX_AGE_MS) return copy
      const claimed: boolean = await ctx.runMutation(internal.cards.claimNameCatalogRefresh, {
        game: "mtg",
      })
      if (!claimed) return copy
    }
    try {
      await limitCardLookup(ctx, args.deviceId)
      const catalog = await fetchCardNameCatalog(async (path) => {
        const response = await fetchScryfall(ctx, path)
        if (!response.ok)
          throw new ConvexError({
            code: "scryfall_unavailable",
            message: "Card names are temporarily unavailable",
          })
        return objectRecord((await response.json()) as unknown)
      })
      await ctx.runMutation(internal.cards.storeNameCatalog, { game: "mtg", ...catalog })
      return { ...catalog, fetchedAt: Date.now() }
    } catch (error) {
      if (cached)
        return {
          names: cached.names,
          alternateNames: cached.alternateNames,
          fetchedAt: cached.fetchedAt,
        }
      throw error
    }
  },
})

export const byCatalogId = action({
  args: { game: v.string(), cardId: v.string(), deviceId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CatalogCard> => {
    const game = assertGameSystem(args.game)
    await requireActionCapability(ctx, game, "cardCatalog")
    const includeImages = await actionCapabilityEnabled(ctx, game, "images")
    const cardId = args.cardId.trim()
    if (!cardId || cardId.length > 200)
      throw new ConvexError({ code: "invalid_card_identifier", message: "Invalid card identifier" })
    const cached: CatalogCard | null = await ctx.runQuery(internal.cardCatalog.lookupCached, {
      game,
      cardId,
    })
    const catalog = isProviderGame(game) ? GAME_PROVIDERS[game].catalog : undefined
    if (
      cached &&
      (!catalog || catalog.bulk || cachedCardUsable(catalog, cached, cardId, includeImages))
    )
      return includeImages ? cached : catalogWithoutImages(cached)
    if (catalog?.bulk) throw new ConvexError({ code: "card_not_found", message: "Card not found" })
    await limitCardLookup(ctx, args.deviceId)
    if (!catalog) {
      const response = await fetchScryfall(ctx, `/cards/${encodeURIComponent(cardId)}`)
      if (response.status === 404)
        throw new ConvexError({ code: "card_not_found", message: "Card not found" })
      if (!response.ok)
        throw new ConvexError({ code: "scryfall_unavailable", message: "Card lookup failed" })
      const card = normalizeScryfallCatalogCard((await response.json()) as unknown)
      if (!card)
        throw new ConvexError({
          code: "scryfall_invalid_response",
          message: "Invalid card response",
        })
      await ctx.runMutation(internal.cardCatalog.cacheMany, { cards: [card] })
      return catalogResult(card, includeImages)
    }
    if (catalog.seeded?.owns(cardId))
      throw new ConvexError({ code: "card_not_found", message: catalog.seeded.missing })
    const provider = integrationFor(game).capabilities.cardCatalog.provider
    const startedAt = Date.now()
    const result = await (async () => {
      try {
        return await catalog.byId(ctx, cardId, includeImages)
      } catch (error) {
        await recordHealth(ctx, {
          game,
          provider,
          operation: "card-lookup",
          startedAt,
          status: "unavailable",
          ...(responseStatus(error) === undefined ? {} : { httpStatus: responseStatus(error) }),
          message: error instanceof Error ? error.message : "Provider lookup failed",
        })
        throw new ConvexError({
          code: "card_provider_unavailable",
          message: "Card lookup is temporarily unavailable",
        })
      }
    })()
    const card = result.cards[0]
    await recordHealth(ctx, {
      game,
      provider,
      operation: "card-lookup",
      startedAt,
      status: "healthy",
      httpStatus: result.status,
      message: card ? "Card normalized" : "Card not found",
    })
    if (!card) throw new ConvexError({ code: "card_not_found", message: "Card not found" })
    await ctx.runMutation(internal.cardCatalog.cacheMany, { cards: result.cards })
    return catalogResult(card, includeImages)
  },
})

export const byPokemonReference = action({
  args: { name: v.string(), originalReference: v.string(), deviceId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CatalogCard> => {
    await requireActionCapability(ctx, "pokemon", "cardCatalog")
    const includeImages = await actionCapabilityEnabled(ctx, "pokemon", "images")
    const name = args.name.trim()
    const originalReference = args.originalReference.trim()
    if (!name || name.length > 200 || !originalReference || originalReference.length > 80)
      throw new ConvexError({ code: "invalid_card_identifier", message: "Invalid card reference" })
    await limitCardLookup(ctx, args.deviceId)
    const startedAt = Date.now()
    const result = await (async () => {
      try {
        return await pokemonCardByReference(ctx, name, originalReference, includeImages)
      } catch (error) {
        await recordHealth(ctx, {
          game: "pokemon",
          provider: "tcgdex",
          operation: "card-reference-lookup",
          startedAt,
          status: "unavailable",
          ...(responseStatus(error) === undefined ? {} : { httpStatus: responseStatus(error) }),
          message: error instanceof Error ? error.message : "Provider reference lookup failed",
        })
        throw new ConvexError({
          code: "card_provider_unavailable",
          message: "Card lookup is temporarily unavailable",
        })
      }
    })()
    const card = result.cards[0]
    await recordHealth(ctx, {
      game: "pokemon",
      provider: "tcgdex",
      operation: "card-reference-lookup",
      startedAt,
      status: "healthy",
      httpStatus: result.status,
      message: card ? "Card reference normalized" : "Card not found",
    })
    if (!card) throw new ConvexError({ code: "card_not_found", message: "Card not found" })
    await ctx.runMutation(internal.cardCatalog.cacheMany, { cards: result.cards })
    return catalogResult(card, includeImages)
  },
})

function isCompleteReference(cached: Doc<"cardReferences">) {
  return cached.setName !== undefined
}

function freshCommanderFloor(minUpdatedAt?: number) {
  const now = Date.now()
  const base = now - 24 * 60 * 60 * 1000
  return minUpdatedAt !== undefined && Number.isFinite(minUpdatedAt)
    ? Math.max(base, Math.min(minUpdatedAt, now))
    : base
}

function isFreshCommanderReference(
  card: Pick<
    CardReference,
    | "name"
    | "commanderEligibility"
    | "commanderLegality"
    | "pauperCommanderLegality"
    | "colorIdentity"
    | "keywords"
    | "faceDetails"
  >,
  updatedAt: number,
  minUpdatedAt?: number,
) {
  return (
    card.commanderEligibility !== undefined &&
    card.commanderLegality !== undefined &&
    card.pauperCommanderLegality !== undefined &&
    card.colorIdentity !== undefined &&
    card.keywords !== undefined &&
    (!card.name.includes(" // ") || card.faceDetails !== undefined) &&
    updatedAt >= freshCommanderFloor(minUpdatedAt)
  )
}

function toCardReference(cached: Doc<"cardReferences">): CardReference {
  const { _id: _, _creationTime: __, updatedAt: ___, ...reference } = cached
  return {
    ...reference,
    ...(reference.commanderEligibility !== undefined
      ? { commanderRulesUpdatedAt: new Date(cached.updatedAt).toISOString() }
      : {}),
  }
}

export const byId = action({
  args: {
    scryfallId: v.string(),
    deviceId: v.optional(v.string()),
    minUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<CardReference> => {
    if (!/^[0-9a-f-]{36}$/i.test(args.scryfallId))
      throw new ConvexError({ code: "invalid_card_identifier", message: "Invalid card identifier" })
    const cached: Doc<"cardReferences"> | null = await ctx.runQuery(internal.cards.cachedById, {
      scryfallId: args.scryfallId,
    })
    if (
      cached &&
      isCompleteReference(cached) &&
      isFreshCommanderReference(cached, cached.updatedAt, args.minUpdatedAt)
    )
      return toCardReference(cached)
    try {
      await limitCardLookup(ctx, args.deviceId)
      const response = await fetchScryfall(ctx, `/cards/${encodeURIComponent(args.scryfallId)}`)
      if (response.status === 404)
        throw new ConvexError({ code: "card_not_found", message: "Card not found" })
      if (!response.ok)
        throw new ConvexError({
          code: "scryfall_unavailable",
          message: `Card lookup is temporarily unavailable (${response.status})`,
        })
      const card = normalizeScryfallCard((await response.json()) as unknown)
      if (!card)
        throw new ConvexError({
          code: "scryfall_invalid_response",
          message: "Card service returned an invalid response",
        })
      await ctx.runMutation(internal.cards.cache, card)
      return card
    } catch (cause) {
      if (cached && isCompleteReference(cached)) return toCardReference(cached)
      throw cause
    }
  },
})

export const rulings = action({
  args: { scryfallId: v.string(), deviceId: v.optional(v.string()) },
  returns: v.array(v.object({ publishedAt: v.string(), comment: v.string() })),
  handler: async (ctx, args) => {
    if (!/^[0-9a-f-]{36}$/i.test(args.scryfallId))
      throw new ConvexError({ code: "invalid_card_identifier", message: "Invalid card identifier" })
    await limitCardLookup(ctx, args.deviceId)
    const response = await fetchScryfall(
      ctx,
      `/cards/${encodeURIComponent(args.scryfallId)}/rulings`,
    )
    if (response.status === 404)
      throw new ConvexError({ code: "card_not_found", message: "Card not found" })
    if (!response.ok)
      throw new ConvexError({
        code: "scryfall_unavailable",
        message: `Card rulings are temporarily unavailable (${response.status})`,
      })
    const official = officialRulings((await response.json()) as unknown)
    if (!official)
      throw new ConvexError({
        code: "scryfall_invalid_response",
        message: "Card service returned an invalid response",
      })
    return official
  },
})

const cardDetailsValidator = v.object({
  commanderEligibility: v.optional(
    v.union(v.literal("eligible"), v.literal("ineligible"), v.literal("color-choice")),
  ),
  commanderLegality: v.optional(v.string()),
  pauperCommanderLegality: v.optional(v.string()),
  commanderRulesUpdatedAt: v.optional(v.string()),
  colorIdentity: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  manaCost: v.optional(v.string()),
  typeLine: v.optional(v.string()),
  oracleText: v.optional(v.string()),
  keywords: v.optional(v.string()),
  faceDetails: v.optional(v.string()),
  facets: v.optional(v.string()),
  setName: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  rarity: v.optional(v.string()),
  power: v.optional(v.string()),
})

type CardDetails = Infer<typeof cardDetailsValidator>

const MAX_DETAILS_BATCH = 400

const detailsBatchItemValidator = v.object({
  key: v.string(),
  scryfallId: v.optional(v.string()),
  catalogCardId: v.optional(v.string()),
})

function toCardDetails(reference: CardReference): CardDetails {
  return {
    ...(reference.imageUrl !== undefined ? { imageUrl: reference.imageUrl } : {}),
    ...(reference.smallImageUrl !== undefined ? { smallImageUrl: reference.smallImageUrl } : {}),
    ...(reference.manaCost !== undefined ? { manaCost: reference.manaCost } : {}),
    ...(reference.typeLine !== undefined ? { typeLine: reference.typeLine } : {}),
    ...(reference.oracleText !== undefined ? { oracleText: reference.oracleText } : {}),
    ...(reference.keywords !== undefined ? { keywords: reference.keywords } : {}),
    ...(reference.faceDetails !== undefined ? { faceDetails: reference.faceDetails } : {}),
    ...(reference.setName !== undefined ? { setName: reference.setName } : {}),
    ...(reference.collectorNumber !== undefined
      ? { collectorNumber: reference.collectorNumber }
      : {}),
    ...(reference.rarity !== undefined ? { rarity: reference.rarity } : {}),
    ...(reference.power !== undefined ? { power: reference.power } : {}),
    ...(reference.commanderEligibility !== undefined
      ? { commanderEligibility: reference.commanderEligibility }
      : {}),
    ...(reference.commanderLegality !== undefined
      ? { commanderLegality: reference.commanderLegality }
      : {}),
    ...(reference.pauperCommanderLegality !== undefined
      ? { pauperCommanderLegality: reference.pauperCommanderLegality }
      : {}),
    ...(reference.commanderRulesUpdatedAt !== undefined
      ? { commanderRulesUpdatedAt: reference.commanderRulesUpdatedAt }
      : {}),
    ...(reference.colorIdentity !== undefined ? { colorIdentity: reference.colorIdentity } : {}),
  }
}

export const detailsBatch = query({
  args: { game: v.string(), items: v.array(detailsBatchItemValidator) },
  returns: v.array(v.object({ key: v.string(), details: cardDetailsValidator })),
  handler: async (ctx, args) => {
    const game = assertGameSystem(args.game)
    await requireReleasedCapability(ctx, game, "cardCatalog")
    if (args.items.length > MAX_DETAILS_BATCH)
      throw new ConvexError({
        code: "details_batch_too_large",
        message: "Too many cards requested at once",
      })
    const found: { key: string; details: CardDetails }[] = []
    for (const item of args.items) {
      if (!item.key) continue
      const scryfallId = item.scryfallId
      if (scryfallId) {
        const cached = await ctx.db
          .query("cardReferences")
          .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", scryfallId))
          .unique()
        if (cached && isCompleteReference(cached)) {
          found.push({
            key: item.key,
            details: toCardDetails(toCardReference(cached)),
          })
        }
        continue
      }
      if (item.catalogCardId) {
        const cached: CatalogCard | null = await ctx.runQuery(internal.cardCatalog.lookupCached, {
          game,
          cardId: item.catalogCardId,
        })
        if (!cached) continue
        found.push({
          key: item.key,
          details: {
            ...(cached.imageUrl !== undefined ? { imageUrl: cached.imageUrl } : {}),
            ...(cached.smallImageUrl !== undefined ? { smallImageUrl: cached.smallImageUrl } : {}),
            ...(cached.typeLabel !== undefined ? { typeLine: cached.typeLabel } : {}),
            ...(cached.text !== undefined ? { oracleText: cached.text } : {}),
            ...(cached.setCode !== undefined ? { setName: cached.setCode } : {}),
            ...(cached.collectorNumber !== undefined
              ? { collectorNumber: cached.collectorNumber }
              : {}),
            ...(cached.rarity !== undefined ? { rarity: cached.rarity } : {}),
            facets: JSON.stringify(cached.facets),
          },
        })
      }
    }
    return found
  },
})

export const searchSaved = internalQuery({
  args: { query: v.string() },
  handler: async (ctx, args): Promise<CardReference[]> => {
    const words = args.query.split(/\s+/).map(nameSearchKey).filter(Boolean)
    const cards = await ctx.db
      .query("gameCards")
      .withSearchIndex("search_name", (search) =>
        search.search("name", args.query).eq("game", "mtg"),
      )
      .take(MAX_SEARCH_RESULTS * 4)
    const matching = cards.filter((card) =>
      words.every((word) => nameSearchKey(card.name).includes(word)),
    )
    const references = await Promise.all(
      matching.map(async (card) => {
        const printings = await ctx.db
          .query("cardPrintings")
          .withIndex("by_game_card_id", (q) => q.eq("gameCardId", card._id))
          .take(MAX_CACHED_PRINTINGS_PER_NAME)
        for (const printing of printings) {
          const reference = await ctx.db
            .query("cardReferences")
            .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", printing.printingId))
            .unique()
          if (reference) return reference
        }
        return null
      }),
    )
    return references
      .flatMap((reference) => (reference ? [toCardReference(reference)] : []))
      .slice(0, MAX_SEARCH_RESULTS)
  },
})

export const cachedById = internalQuery({
  args: { scryfallId: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("cardReferences")
      .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", args.scryfallId))
      .unique(),
})

const cardReferenceValidator = v.object({
  commanderEligibility: v.optional(
    v.union(v.literal("eligible"), v.literal("ineligible"), v.literal("color-choice")),
  ),
  commanderLegality: v.optional(v.string()),
  pauperCommanderLegality: v.optional(v.string()),
  commanderRulesUpdatedAt: v.optional(v.string()),
  colorIdentity: v.optional(v.string()),
  scryfallId: v.string(),
  oracleId: v.string(),
  name: v.string(),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  manaCost: v.optional(v.string()),
  typeLine: v.optional(v.string()),
  oracleText: v.optional(v.string()),
  keywords: v.optional(v.string()),
  faceDetails: v.optional(v.string()),
  setName: v.optional(v.string()),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  rarity: v.optional(v.string()),
  power: v.optional(v.string()),
})

async function upsertCardReference(ctx: MutationCtx, card: CardReference) {
  const existing = await ctx.db
    .query("cardReferences")
    .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", card.scryfallId))
    .unique()
  const { commanderRulesUpdatedAt: _, ...reference } = card
  const value = { ...reference, updatedAt: Date.now() }
  if (existing) {
    await ctx.db.patch(existing._id, value)
    return existing._id
  }
  return await ctx.db.insert("cardReferences", value)
}

export const cache = internalMutation({
  args: cardReferenceValidator.fields,
  handler: async (ctx, args) => await upsertCardReference(ctx, args),
})

export const cacheMany = internalMutation({
  args: { cards: v.array(cardReferenceValidator) },
  handler: async (ctx, args) => {
    for (const card of args.cards) await upsertCardReference(ctx, card)
    return null
  },
})

export const cachedImageFallbacks = internalQuery({
  args: { scryfallId: v.string() },
  handler: async (ctx, { scryfallId }) => {
    const reference = await ctx.db
      .query("cardReferences")
      .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", scryfallId))
      .unique()
    if (!reference) return null
    const fallbacks = await ctx.db
      .query("scryfallImageFallbacks")
      .withIndex("by_oracle_id", (q) => q.eq("oracleId", reference.oracleId))
      .unique()
    return { oracleId: reference.oracleId, fallbacks }
  },
})

export const cacheImageFallbacks = internalMutation({
  args: { oracleId: v.string(), urls: v.array(v.string()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("scryfallImageFallbacks")
      .withIndex("by_oracle_id", (q) => q.eq("oracleId", args.oracleId))
      .unique()
    const value = { ...args, fetchedAt: Date.now() }
    if (existing) await ctx.db.replace(existing._id, value)
    else await ctx.db.insert("scryfallImageFallbacks", value)
    return null
  },
})

export const imageFallbacks = action({
  args: { game: v.string(), cardId: v.string(), deviceId: v.optional(v.string()) },
  handler: async (ctx, { game: gameId, cardId, deviceId }) => {
    const game = assertGameSystem(gameId)
    await requireActionCapability(ctx, game, "images")
    await requireActionCapability(ctx, game, "cardCatalog")
    if (!cardId.trim() || cardId.length > 200)
      throw new ConvexError({ code: "invalid_card_identifier", message: "Invalid card identifier" })
    await limitCardLookup(ctx, deviceId)
    return [...new Set(await cardImageCandidates(ctx, game, cardId.trim()))]
  },
})

const MAX_CACHED_PRINTINGS_PER_LOOKUP = 32

function samePrinting(card: Doc<"cardReferences">, lookup: ScryfallCardLookup) {
  const same = (cached: string | undefined, wanted: string | undefined) =>
    wanted === undefined || cached?.toLowerCase() === wanted.toLowerCase()
  return same(card.setCode, lookup.setCode) && same(card.collectorNumber, lookup.collectorNumber)
}

async function cachedLookup(ctx: QueryCtx, lookup: ScryfallCardLookup) {
  const { scryfallId } = lookup
  if (scryfallId) {
    const card = await ctx.db
      .query("cardReferences")
      .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", scryfallId.toLowerCase()))
      .unique()
    return card && isCompleteReference(card) ? card : undefined
  }
  const limit = lookup.setCode ? MAX_CACHED_PRINTINGS_PER_LOOKUP : MAX_CACHED_PRINTINGS_PER_NAME
  const matches = (card: Doc<"cardReferences">) =>
    isCompleteReference(card) && samePrinting(card, lookup)
  const named = await ctx.db
    .query("cardReferences")
    .withIndex("by_name", (q) => q.eq("name", lookup.name))
    .take(limit)
  const hit = named.find(matches)
  if (hit || lookup.name.includes(" // ")) return hit
  /** why: Arena and MTGO exports name a two-part card by its front face, but the cache stores the full name. */
  const twoPart = await ctx.db
    .query("cardReferences")
    .withIndex("by_name", (q) =>
      q.gte("name", `${lookup.name} // `).lt("name", `${lookup.name} //!`),
    )
    .take(limit)
  return twoPart.find(matches)
}

export const cachedLookups = internalQuery({
  args: {
    lookups: v.array(
      v.object({
        name: v.string(),
        scryfallId: v.optional(v.string()),
        setCode: v.optional(v.string()),
        collectorNumber: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { lookups }) => {
    const found: { key: string; card: CardReference }[] = []
    for (const lookup of lookups) {
      const card = await cachedLookup(ctx, lookup)
      if (card) found.push({ key: lookupKey(lookup), card: toCardReference(card) })
    }
    return found
  },
})

export const byNames = action({
  args: { names: v.array(v.string()), deviceId: v.optional(v.string()) },
  returns: v.object({ cards: v.array(cardReferenceValidator), lookupFailed: v.boolean() }),
  handler: async (ctx, args): Promise<{ cards: CardReference[]; lookupFailed: boolean }> => {
    const names = [...new Set(args.names.filter(isCatalogName))]
    if (!names.length) return { cards: [], lookupFailed: false }
    if (names.length > SCRYFALL_COLLECTION_SIZE)
      throw new ConvexError({ code: "too_many_names", message: "Look up fewer cards at once." })
    await requireActionCapability(ctx, "mtg", "cardCatalog")
    const { found, failure } = await resolveScryfallCards(
      ctx,
      names.map((name) => ({ name })),
      { beforeFetch: () => limitCardLookup(ctx, args.deviceId) },
    )
    const cards = [...new Map([...found.values()].map((card) => [card.scryfallId, card])).values()]
    if (failure && !cards.length) throw failure
    return { cards, lookupFailed: failure !== undefined }
  },
})

export const byIds = action({
  args: {
    scryfallIds: v.array(v.string()),
    deviceId: v.optional(v.string()),
    minUpdatedAt: v.optional(v.number()),
  },
  returns: v.array(v.object({ scryfallId: v.string(), details: cardDetailsValidator })),
  handler: async (ctx, args): Promise<{ scryfallId: string; details: CardDetails }[]> => {
    const ids = [
      ...new Set(
        args.scryfallIds
          .map((id) => id.trim().toLowerCase())
          .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
      ),
    ]
    if (!ids.length) return []
    if (ids.length > SCRYFALL_COLLECTION_SIZE)
      throw new ConvexError({ code: "too_many_ids", message: "Look up fewer cards at once." })
    await requireActionCapability(ctx, "mtg", "cardCatalog")
    const cached: { key: string; card: CardReference }[] = await ctx.runQuery(
      internal.cards.cachedLookups,
      { lookups: ids.map((scryfallId) => ({ name: scryfallId, scryfallId })) },
    )
    const freshById = new Map<string, CardReference>()
    for (const { card } of cached) {
      if (
        isFreshCommanderReference(
          card,
          Date.parse(card.commanderRulesUpdatedAt ?? ""),
          args.minUpdatedAt,
        )
      ) {
        freshById.set(card.scryfallId.toLowerCase(), card)
      }
    }
    const staleIds = ids.filter((id) => !freshById.has(id))
    const fetchedById = new Map<string, CardReference>()
    if (staleIds.length > 0) {
      await limitCardLookup(ctx, args.deviceId)
      const fetched = await fetchScryfallCollection(
        ctx,
        staleIds.map((scryfallId) => ({ name: scryfallId, scryfallId })),
      )
      if (fetched.length > 0) await ctx.runMutation(internal.cards.cacheMany, { cards: fetched })
      for (const card of fetched) fetchedById.set(card.scryfallId.toLowerCase(), card)
    }
    const results: { scryfallId: string; details: CardDetails }[] = []
    for (const id of ids) {
      const card = fetchedById.get(id) ?? freshById.get(id)
      if (card) results.push({ scryfallId: card.scryfallId, details: toCardDetails(card) })
    }
    return results
  },
})
