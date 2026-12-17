import { HOUR, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, type Infer, v } from "convex/values"

import { components } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { lookupCard } from "./cardCatalog"
import { assertDeckSize, saveVersionCards } from "./decks"
import { requireUser } from "./lib/auth"
import { suggestionCardIdentity } from "./lib/deckFingerprint"
import { DEFAULT_DECK_GAME, deckSections } from "./lib/deckGames"
import { versionFingerprint } from "./lib/deckKeys"
import { suggestionCard, sharedDeckVersion } from "./lib/deckShares"
import { GAME_PROVIDERS, isProviderGame } from "./lib/games/providers"
import { isBlockedBetween, publicUsernameFor } from "./lib/moderation"
import { MAX_DECK_CARDS } from "./lib/policy"

const limiter = new RateLimiter(components.rateLimiter, {
  suggestDeck: { kind: "fixed window", rate: 10, period: HOUR },
})

const PAGE = 20
const SCAN = 200

export const submit = mutation({
  args: { token: v.string(), fingerprint: v.string(), cards: v.array(suggestionCard) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const found = await sharedDeckVersion(ctx, args.token)
    if (!found || found.share.mode !== "suggest")
      throw new ConvexError({
        code: "shared_deck_not_found",
        message: "This deck is not accepting suggestions",
      })
    if (await isBlockedBetween(ctx, found.deck.ownerUserId, user._id))
      throw new ConvexError({ code: "shared_deck_not_found", message: "This deck is not shared" })
    const game = found.deck.game ?? DEFAULT_DECK_GAME
    if ((await versionFingerprint(ctx, found.version._id, game)) !== args.fingerprint)
      throw new ConvexError({
        code: "suggestion_stale",
        message: "This deck changed while you were editing; start your suggestion again",
      })
    assertDeckSize(args.cards, game)
    const cards = await catalogCards(ctx, game, found.deck.format, found.version._id, args.cards)
    if (!(await limiter.limit(ctx, "suggestDeck", { key: user._id })).ok)
      throw new ConvexError({
        code: "rate_limited",
        message: "Too many suggestions; try again later",
      })
    const earlier = await ctx.db
      .query("deckSuggestions")
      .withIndex("by_deckId_and_fromUserId_and_status", (q) =>
        q.eq("deckId", found.deck._id).eq("fromUserId", user._id).eq("status", "pending"),
      )
      .take(SCAN)
    for (const row of earlier) await ctx.db.patch(row._id, { status: "dismissed" })
    return {
      suggestionId: await ctx.db.insert("deckSuggestions", {
        deckId: found.deck._id,
        versionId: found.version._id,
        fingerprint: args.fingerprint,
        fromUserId: user._id,
        cards,
        status: "pending",
        createdAt: Date.now(),
      }),
    }
  },
})

type SuggestionCard = Infer<typeof suggestionCard>

function notInCatalog(card: SuggestionCard): never {
  throw new ConvexError({
    code: "card_not_in_catalog",
    message: `${card.name.slice(0, 80)} isn't in the card catalog`,
  })
}

async function catalogCards(
  ctx: QueryCtx,
  game: string,
  format: string,
  versionId: Id<"deckVersions">,
  cards: SuggestionCard[],
) {
  const base = await versionCards(ctx, versionId)
  const known = new Map(base.map((card) => [suggestionCardIdentity(card), card]))
  const sections = new Set([
    ...deckSections(game, format).map((section) => section.id),
    ...base.map((card) => card.section),
  ])
  const seeded = isProviderGame(game) ? GAME_PROVIDERS[game].catalog.seeded?.cards : undefined
  return await Promise.all(
    cards.map(async (card): Promise<SuggestionCard> => {
      const placedIn = card.section ?? card.board
      if (placedIn !== undefined && !sections.has(placedIn))
        throw new ConvexError({ code: "invalid_deck_section", message: "Deck section is invalid" })
      const placement = {
        quantity: card.quantity,
        ...(card.section === undefined ? {} : { section: card.section }),
        ...(card.board === undefined ? {} : { board: card.board }),
        ...(card.commanderColor === undefined ? {} : { commanderColor: card.commanderColor }),
      }
      const kept = known.get(suggestionCardIdentity(card))
      if (kept) {
        const { section: _, board: __, commanderColor: ___, ...rest } = kept
        return { ...rest, ...placement }
      }
      if (game === DEFAULT_DECK_GAME) {
        const reference = card.scryfallId
          ? await ctx.db
              .query("cardReferences")
              .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", card.scryfallId!))
              .unique()
          : null
        if (!reference || reference.oracleId !== card.oracleId) notInCatalog(card)
        return {
          oracleId: reference.oracleId,
          scryfallId: reference.scryfallId,
          name: reference.name,
          ...(reference.imageUrl ? { imageUrl: reference.imageUrl } : {}),
          ...(reference.smallImageUrl ? { smallImageUrl: reference.smallImageUrl } : {}),
          ...placement,
        }
      }
      const seededCard = seeded?.find((entry) => entry.cardId === card.cardId)
      const printing = seededCard?.printings.find((entry) => entry.printingId === card.printingId)
      const found = seededCard
        ? {
            identityNamespace: seededCard.identityNamespace,
            cardId: seededCard.cardId,
            name: seededCard.name,
            category: seededCard.category,
            printingId: (printing ?? seededCard.printings[0])?.printingId,
            providerCardId: (printing ?? seededCard.printings[0])?.providerCardId,
            imageUrl: (printing ?? seededCard.printings[0])?.faces[0]?.imageUrl,
            smallImageUrl: (printing ?? seededCard.printings[0])?.faces[0]?.smallImageUrl,
          }
        : (card.printingId && (await lookupCard(ctx, game, card.printingId))) ||
          (card.cardId && (await lookupCard(ctx, game, card.cardId))) ||
          null
      if (!found || found.cardId !== card.cardId) notInCatalog(card)
      return {
        game,
        identityNamespace: found.identityNamespace,
        cardId: found.cardId,
        name: found.name,
        ...(found.category ? { category: found.category } : {}),
        ...(found.printingId ? { printingId: found.printingId } : {}),
        ...(found.providerCardId ? { providerCardId: found.providerCardId } : {}),
        ...(found.imageUrl ? { imageUrl: found.imageUrl } : {}),
        ...(found.smallImageUrl ? { smallImageUrl: found.smallImageUrl } : {}),
        ...placement,
      }
    }),
  )
}

async function pendingFor(ctx: QueryCtx, deckId: Id<"decks">, limit: number) {
  const user = await requireUser(ctx)
  const deck = await ctx.db.get(deckId)
  if (!deck || deck.ownerUserId !== user._id) return []
  const rows = await ctx.db
    .query("deckSuggestions")
    .withIndex("by_deckId_and_status", (q) => q.eq("deckId", deckId).eq("status", "pending"))
    .take(SCAN)
  const visible = []
  for (const row of rows) {
    if (visible.length === limit) break
    if (!(await isBlockedBetween(ctx, user._id, row.fromUserId))) visible.push(row)
  }
  return visible
}

export const pendingCount = query({
  args: { deckId: v.id("decks") },
  handler: async (ctx, args) => (await pendingFor(ctx, args.deckId, SCAN)).length,
})

async function versionCards(ctx: QueryCtx, versionId: Id<"deckVersions">) {
  const cards = await ctx.db
    .query("deckCards")
    .withIndex("by_deck_version", (q) => q.eq("deckVersionId", versionId))
    .take(MAX_DECK_CARDS)
  return cards.map(({ _id: _, _creationTime: __, deckVersionId: ___, ...card }) => card)
}

export const list = query({
  args: { deckId: v.id("decks") },
  handler: async (ctx, args) => {
    const rows = await pendingFor(ctx, args.deckId, PAGE)
    const bases = new Map<Id<"deckVersions">, ReturnType<typeof versionCards>>()
    return await Promise.all(
      rows.map(async (row) => {
        const base = bases.get(row.versionId) ?? versionCards(ctx, row.versionId)
        bases.set(row.versionId, base)
        const from = await ctx.db.get(row.fromUserId)
        return {
          _id: row._id,
          cards: row.cards,
          createdAt: row.createdAt,
          from: from ? publicUsernameFor(from) : undefined,
          base: await base,
        }
      }),
    )
  },
})

export const setStatus = mutation({
  args: {
    suggestionId: v.id("deckSuggestions"),
    status: v.union(v.literal("applied"), v.literal("dismissed")),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const suggestion = await ctx.db.get(args.suggestionId)
    const deck = suggestion ? await ctx.db.get(suggestion.deckId) : null
    if (!suggestion || !deck || deck.ownerUserId !== user._id)
      throw new ConvexError({ code: "deck_not_found", message: "Deck not found" })
    if (suggestion.status !== "pending")
      throw new ConvexError({
        code: "suggestion_resolved",
        message: "This suggestion was already handled",
      })
    if (args.status === "applied") {
      const game = deck.game ?? DEFAULT_DECK_GAME
      if ((await versionFingerprint(ctx, suggestion.versionId, game)) !== suggestion.fingerprint)
        throw new ConvexError({
          code: "suggestion_stale",
          message: "The deck changed after this suggestion was sent; dismiss it instead",
        })
      await saveVersionCards(ctx, deck, suggestion.versionId, suggestion.cards)
    }
    await ctx.db.patch(args.suggestionId, { status: args.status })
  },
})
