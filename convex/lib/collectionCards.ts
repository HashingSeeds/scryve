import { DEFAULT_DECK_GAME } from "./deckGames"
import { normalizeCardName } from "./games/cards"
import type { Id } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"

export type OwnedCardDelta = {
  game: string
  nameKey: string
  name: string
  delta: number
}

export type CollectionRecordLike =
  | {
      type: "collectionEntry"
      game: string
      name: string
      quantity: number
      deletedAt?: number
    }
  | { type: "binder"; deletedAt?: number }

export function collectionCardDeltas(
  changes: readonly { previous?: CollectionRecordLike | null; next: CollectionRecordLike }[],
): OwnedCardDelta[] {
  const deltas = new Map<string, OwnedCardDelta>()
  const add = (record: CollectionRecordLike, sign: 1 | -1) => {
    if (record.type !== "collectionEntry" || record.deletedAt !== undefined) return
    const nameKey = normalizeCardName(record.name)
    if (!nameKey) return
    const key = `${record.game}\u0000${nameKey}`
    const current = deltas.get(key)
    if (current) {
      current.delta += sign * record.quantity
      if (sign === 1) current.name = record.name.trim()
    } else {
      deltas.set(key, {
        game: record.game,
        nameKey,
        name: record.name.trim(),
        delta: sign * record.quantity,
      })
    }
  }
  for (const { previous, next } of changes) {
    if (previous) add(previous, -1)
    add(next, 1)
  }
  return [...deltas.values()].filter((delta) => delta.delta !== 0)
}

async function magicCardMetadata(ctx: QueryCtx, nameKey: string) {
  const card = await ctx.db
    .query("magicCardIndex")
    .withIndex("by_name_key", (q) => q.eq("nameKey", nameKey))
    .first()
  if (!card) return {}
  return {
    ...(card.manaValue === undefined ? {} : { manaValue: card.manaValue }),
    ...(card.typeLine === undefined ? {} : { typeLine: card.typeLine }),
    ...(card.colorIdentity === undefined ? {} : { colorIdentity: card.colorIdentity }),
  }
}

export async function applyCollectionCardDelta(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  delta: OwnedCardDelta,
) {
  const existing = await ctx.db
    .query("collectionCards")
    .withIndex("by_owner_and_game_and_name_key", (q) =>
      q.eq("ownerUserId", ownerUserId).eq("game", delta.game).eq("nameKey", delta.nameKey),
    )
    .unique()
  const quantity = (existing?.quantity ?? 0) + delta.delta
  if (quantity <= 0) {
    if (existing) await ctx.db.delete(existing._id)
    return
  }
  const now = Date.now()
  if (existing) {
    const metadata =
      delta.game === DEFAULT_DECK_GAME && existing.typeLine === undefined
        ? await magicCardMetadata(ctx, delta.nameKey)
        : undefined
    await ctx.db.patch(existing._id, { quantity, updatedAt: now, ...(metadata ?? {}) })
    return
  }
  const metadata =
    delta.game === DEFAULT_DECK_GAME ? await magicCardMetadata(ctx, delta.nameKey) : undefined
  await ctx.db.insert("collectionCards", {
    ownerUserId,
    game: delta.game,
    nameKey: delta.nameKey,
    name: delta.name,
    quantity,
    ...metadata,
    updatedAt: now,
  })
}

export async function applyCollectionCardChanges(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  changes: readonly { previous?: CollectionRecordLike | null; next: CollectionRecordLike }[],
) {
  for (const delta of collectionCardDeltas(changes)) {
    await applyCollectionCardDelta(ctx, ownerUserId, delta)
  }
}
