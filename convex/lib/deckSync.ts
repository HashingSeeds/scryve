import { v, type Infer } from "convex/values"

import { DEFAULT_DECK_GAME } from "./deckGames"
import type { Doc, Id } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"

export const syncedDeckValidator = v.object({
  id: v.string(),
  deckKey: v.optional(v.string()),
  deckId: v.id("decks"),
  revision: v.number(),
  name: v.string(),
  format: v.string(),
  game: v.string(),
  note: v.string(),
  deleted: v.boolean(),
  createdAt: v.number(),
  updatedAt: v.number(),
})

export function syncedDeck(deck: Doc<"decks">): Infer<typeof syncedDeckValidator> {
  return {
    id: deck.syncId ?? deck._id,
    deckKey: deck.deckKey,
    deckId: deck._id,
    revision: deck.syncRevision ?? 0,
    name: deck.name,
    format: deck.format,
    game: deck.game ?? DEFAULT_DECK_GAME,
    note: deck.note ?? "",
    deleted: deck.archivedAt !== undefined,
    createdAt: deck.createdAt,
    updatedAt: deck.updatedAt,
  }
}

async function syncHead(ctx: QueryCtx, ownerUserId: Id<"users">) {
  return await ctx.db
    .query("syncHeads")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", ownerUserId))
    .unique()
}

export async function deckHead(ctx: QueryCtx, ownerUserId: Id<"users">) {
  return (await syncHead(ctx, ownerUserId))?.deckRevision ?? 0
}

// why: devices watch only the deck head and pull decks stamped past their cursor, so every write to a field `syncedDeck` returns goes through here or insertDeck.
export async function patchDeck(
  ctx: MutationCtx,
  deck: Pick<Doc<"decks">, "_id" | "ownerUserId">,
  fields: Partial<Doc<"decks">>,
) {
  await ctx.db.patch(deck._id, {
    ...fields,
    headRevision: await nextDeckRevision(ctx, deck.ownerUserId),
  })
}

export async function insertDeck(
  ctx: MutationCtx,
  fields: Omit<Doc<"decks">, "_id" | "_creationTime" | "headRevision">,
) {
  return await ctx.db.insert("decks", {
    ...fields,
    headRevision: await nextDeckRevision(ctx, fields.ownerUserId),
  })
}

async function nextDeckRevision(ctx: MutationCtx, ownerUserId: Id<"users">) {
  const head = await syncHead(ctx, ownerUserId)
  const deckRevision = (head?.deckRevision ?? 0) + 1
  if (head) await ctx.db.patch(head._id, { deckRevision })
  else await ctx.db.insert("syncHeads", { ownerUserId, revision: 0, liveRecords: 0, deckRevision })
  return deckRevision
}

export const syncedVersionValidator = v.object({
  deckId: v.id("decks"),
  versionId: v.id("deckVersions"),
  revision: v.number(),
  versionNumber: v.number(),
  name: v.string(),
  note: v.string(),
  fingerprint: v.string(),
  cardCount: v.number(),
  cardQuantity: v.number(),
  deleted: v.boolean(),
  updatedAt: v.number(),
})

export function syncedVersion(version: Doc<"deckVersions">) {
  return {
    deckId: version.deckId,
    versionId: version._id,
    revision: version.syncRevision ?? 0,
    versionNumber: version.versionNumber,
    name: version.name ?? "",
    note: version.note ?? "",
    fingerprint: version.fingerprint,
    cardCount: version.cardCount ?? 0,
    cardQuantity: version.cardQuantity ?? 0,
    deleted: version.archivedAt !== undefined,
    updatedAt: version.updatedAt ?? version.createdAt,
  }
}
