import { ConvexError, v } from "convex/values"

import { DEFAULT_DECK_GAME } from "./deckGames"
import { versionFingerprint } from "./deckKeys"
import { deckHasPartners, deckStartingValue } from "./deckStartingValue"
import { deckIdentityOf, type DeckLabel } from "./opponentDecks"
import { MAX_DECK_VERSIONS } from "./policy"
import type { Doc, Id } from "../_generated/dataModel"
import type { QueryCtx } from "../_generated/server"

export const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/
export const SHARED_DECK_KEY = /^shared-[0-9a-f]{32}$/

export const suggestionCard = v.object({
  game: v.optional(v.string()),
  identityNamespace: v.optional(v.string()),
  cardId: v.optional(v.string()),
  providerCardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  section: v.optional(v.string()),
  entryKind: v.optional(v.string()),
  originalReference: v.optional(v.string()),
  category: v.optional(v.string()),
  oracleId: v.optional(v.string()),
  scryfallId: v.optional(v.string()),
  commanderColor: v.optional(
    v.union(v.literal("W"), v.literal("U"), v.literal("B"), v.literal("R"), v.literal("G")),
  ),
  name: v.string(),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  quantity: v.number(),
  board: v.optional(v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander"))),
})

export const suggestionCardIdentity = (card: {
  scryfallId?: string
  printingId?: string
  cardId?: string
  providerCardId?: string
  originalReference?: string
}) =>
  card.scryfallId ?? card.printingId ?? card.cardId ?? card.providerCardId ?? card.originalReference

export const shareMode = v.union(v.literal("view"), v.literal("suggest"))

export const isSharedDeckKey = (key: string | undefined): key is string =>
  key !== undefined && SHARED_DECK_KEY.test(key)

/** why: results travel to opponents with the deck key, so the key is a hash that cannot open the link. */
export async function sharedDeckKey(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"))
  return `shared-${hex.join("").slice(0, 32)}`
}

export async function sharedDeckVersion(ctx: QueryCtx, token: string) {
  if (!SHARE_TOKEN.test(token)) return null
  const link = await ctx.db
    .query("deckShares")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique()
  if (!link) return null
  const deck = await ctx.db.get(link.deckId)
  if (!deck || deck.archivedAt !== undefined) return null
  const versions = await ctx.db
    .query("deckVersions")
    .withIndex("by_deck_and_archived_at", (q) =>
      q.eq("deckId", deck._id).eq("archivedAt", undefined),
    )
    .take(MAX_DECK_VERSIONS * 4)
  const version =
    versions.find((candidate) => candidate._id === deck.bringingVersionId) ??
    versions.reduce<Doc<"deckVersions"> | undefined>(
      (latest, candidate) =>
        !latest || candidate.versionNumber > latest.versionNumber ? candidate : latest,
      undefined,
    )
  return version ? { deck, version, share: link } : null
}

export type SharedSeatDeck =
  | { kind: "owned"; deck: Doc<"decks">; version: Doc<"deckVersions"> }
  | {
      kind: "shared"
      deckKey: string
      deckFingerprint: string
      deckLabel: DeckLabel
      startingValue?: number
      deckPartners?: true
    }

/** why: another player's seat copies only the share's key, list and label, so the owner's ids, deck key and stats never reach the game. The owner plays their own deck. */
export async function sharedSeatDeck(
  ctx: QueryCtx,
  token: string,
  userId: Id<"users">,
  [system, format]: readonly [string, string | undefined],
): Promise<SharedSeatDeck> {
  const shared = await sharedDeckVersion(ctx, token)
  if (!shared)
    throw new ConvexError({
      code: "shared_deck_not_found",
      message: "This deck is no longer shared",
    })
  const { deck, version } = shared
  if ((deck.game ?? DEFAULT_DECK_GAME) !== system)
    throw new ConvexError({
      code: "deck_system_mismatch",
      message: "This deck belongs to another game system",
    })
  if (deck.format !== format)
    throw new ConvexError({
      code: "deck_format_mismatch",
      message: "Choose a deck matching the lobby format",
    })
  if (deck.ownerUserId === userId) return { kind: "owned", deck, version }
  const deckKey = await sharedDeckKey(token)
  const deckFingerprint = await versionFingerprint(ctx, version._id, system)
  const identity = await deckIdentityOf(ctx, version._id, system, format)
  const startingValue = await deckStartingValue(ctx, version._id, system, format)
  const deckPartners = await deckHasPartners(ctx, version._id, system, format)
  return {
    kind: "shared",
    deckKey,
    deckFingerprint,
    deckLabel: {
      deckKey,
      fingerprint: deckFingerprint,
      name: deck.name,
      ...(identity ? { identity } : {}),
    },
    ...(startingValue === undefined ? {} : { startingValue }),
    ...(deckPartners ? { deckPartners: true } : {}),
  }
}
