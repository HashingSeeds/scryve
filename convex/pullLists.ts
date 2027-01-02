import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { ConvexError, v } from "convex/values"

import { components } from "./_generated/api"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { mutation, query } from "./_generated/server"
import { loadSharedDeckByToken, saveVersionCards } from "./decks"
import { requireUser } from "./lib/auth"
import { DEFAULT_DECK_GAME } from "./lib/deckGames"
import { findDeckByKey } from "./lib/deckKeys"
import { SHARE_TOKEN, shareToken } from "./lib/deckShares"
import { nameSearchKey } from "./lib/games/cards"
import { MAX_DECK_CARDS, MAX_DECK_VERSIONS } from "./lib/policy"
import {
  applyDeckCardUpdates,
  DECK_UUID_PATTERN,
  MAX_ACTIVE_PULL_LISTS_PER_USER,
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
  MAX_PULL_LIST_TITLE_LENGTH,
  pullListDeckUpdateValidator,
  pullListImportQuantityValidator,
  pullListItemInputValidator,
  pullListPayloadBytes,
  pullListPulledCopyValidator,
  safeHttpsCardUrl,
  type PullListDeckCard,
  type PullListDeckUpdate,
  type PullListImportQuantity,
  type PullListItem,
  type PullListItemInput,
  type PullListPulledCopy,
} from "./lib/pullLists"
import { isSystemId } from "./lib/systems"
import { loadTradeOfferByToken } from "./tradeOffers"

const pullListRateLimiter = new RateLimiter(components.rateLimiter, {
  createPullList: { kind: "token bucket", rate: 30, period: HOUR, capacity: 15 },
  setPullListItem: { kind: "token bucket", rate: 180, period: MINUTE, capacity: 60 },
})

const MAX_ITEM_ID_LENGTH = 128
const MAX_CARD_NAME_LENGTH = 200
const MAX_FIELD_ID_LENGTH = 128
const MAX_SHORT_META_LENGTH = 32
const MAX_IMAGE_URL_LENGTH = 512
const MAX_SOURCE_DECK_KEY_LENGTH = 128
const MAX_IMPORT_OPERATION_ID_LENGTH = 128
const MAX_RECENT_IMPORT_OPS = 32

function optionalTrimmed(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, maxLength)
}

function optionalHttpsUrl(value: string | undefined): string | undefined {
  const trimmed = optionalTrimmed(value, MAX_IMAGE_URL_LENGTH)
  if (!trimmed || !trimmed.startsWith("https://")) return undefined
  return trimmed
}

const DECK_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

async function resolveServerDeckCard(
  ctx: MutationCtx,
  game: string,
  raw: PullListDeckCard,
): Promise<PullListDeckCard | null> {
  const name = raw.name.trim()
  const cardId = optionalTrimmed(raw.cardId, MAX_FIELD_ID_LENGTH)
  const printingId = optionalTrimmed(raw.printingId, MAX_FIELD_ID_LENGTH)
  let imageUrl = safeHttpsCardUrl(raw.imageUrl, MAX_IMAGE_URL_LENGTH)
  let smallImageUrl = safeHttpsCardUrl(raw.smallImageUrl, MAX_IMAGE_URL_LENGTH)
  if (game !== DEFAULT_DECK_GAME) {
    return {
      name,
      ...(cardId ? { cardId } : {}),
      ...(printingId ? { printingId } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    }
  }
  const pickUuid = (...values: (string | undefined)[]) =>
    values
      .map((v) => optionalTrimmed(v, MAX_FIELD_ID_LENGTH))
      .find((v) => v && DECK_UUID_PATTERN.test(v))
  let oracleId = pickUuid(raw.oracleId, cardId)
  let scryfallId = pickUuid(raw.scryfallId, printingId)
  if (!oracleId || !scryfallId) {
    const reference = scryfallId
      ? await ctx.db
          .query("cardReferences")
          .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", scryfallId!))
          .unique()
      : await ctx.db
          .query("cardReferences")
          .withIndex("by_name", (q) => q.eq("name", name))
          .first()
    if (reference) {
      if (!oracleId && DECK_UUID_PATTERN.test(reference.oracleId)) oracleId = reference.oracleId
      if (!scryfallId && DECK_UUID_PATTERN.test(reference.scryfallId))
        scryfallId = reference.scryfallId
      imageUrl ??= safeHttpsCardUrl(reference.imageUrl, MAX_IMAGE_URL_LENGTH)
      smallImageUrl ??= safeHttpsCardUrl(reference.smallImageUrl, MAX_IMAGE_URL_LENGTH)
    }
  }
  if (!oracleId || !scryfallId) return null
  return {
    name,
    cardId: oracleId,
    printingId: scryfallId,
    oracleId,
    scryfallId,
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
  }
}

function normalizePulledCopy(raw: PullListPulledCopy): PullListPulledCopy {
  const copyId = raw.copyId.trim()
  if (!copyId || copyId.length > MAX_FIELD_ID_LENGTH) {
    throw new ConvexError({ code: "invalid_pulled_copy", message: "Invalid pulled copy id" })
  }
  const name = optionalTrimmed(raw.name, MAX_CARD_NAME_LENGTH)
  const cardId = optionalTrimmed(raw.cardId, MAX_FIELD_ID_LENGTH)
  const printingId = optionalTrimmed(raw.printingId, MAX_FIELD_ID_LENGTH)
  const setCode = optionalTrimmed(raw.setCode, MAX_SHORT_META_LENGTH)
  const collectorNumber = optionalTrimmed(raw.collectorNumber, MAX_SHORT_META_LENGTH)
  const finish = optionalTrimmed(raw.finish, MAX_SHORT_META_LENGTH)
  const condition = optionalTrimmed(raw.condition, MAX_SHORT_META_LENGTH)
  const language = optionalTrimmed(raw.language, MAX_SHORT_META_LENGTH)
  const imageUrl = optionalHttpsUrl(raw.imageUrl)
  const smallImageUrl = optionalHttpsUrl(raw.smallImageUrl)
  return {
    copyId,
    ...(name ? { name } : {}),
    ...(cardId ? { cardId } : {}),
    ...(printingId ? { printingId } : {}),
    ...(setCode ? { setCode } : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(finish ? { finish } : {}),
    ...(condition ? { condition } : {}),
    ...(language ? { language } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
    ...(raw.replacement ? { replacement: true } : {}),
  }
}

function withPulledCount(item: PullListItem, nextPulled: number): PullListItem {
  if (!item.pulledCopies) return { ...item, pulled: nextPulled }
  const trimmed = item.pulledCopies.slice(0, nextPulled)
  if (trimmed.length === 0) {
    const { pulledCopies: _dropped, ...rest } = item
    return { ...rest, pulled: nextPulled }
  }
  return { ...item, pulled: nextPulled, pulledCopies: trimmed }
}

function assertPullListWithinByteBudget(
  doc: { title: string; game: string; sourceDeckKey?: string },
  items: readonly PullListItem[],
): void {
  const bytes = pullListPayloadBytes({
    title: doc.title,
    game: doc.game,
    ...(doc.sourceDeckKey ? { sourceDeckKey: doc.sourceDeckKey } : {}),
    items,
  })
  if (bytes > MAX_PULL_LIST_BYTES) {
    throw new ConvexError({
      code: "pull_list_too_large",
      message: "Pull list exceeds the maximum size limit",
    })
  }
}

function normalizeItems(inputs: readonly PullListItemInput[]): PullListItem[] {
  if (inputs.length === 0) {
    throw new ConvexError({
      code: "empty_pull_list",
      message: "Pull list must include at least one card",
    })
  }
  if (inputs.length > MAX_PULL_LIST_ITEMS) {
    throw new ConvexError({
      code: "pull_list_too_large",
      message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
    })
  }
  const seenIds = new Set<string>()
  return inputs.map((raw) => {
    const id = raw.id.trim()
    if (!id || id.length > MAX_ITEM_ID_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid item id" })
    }
    if (seenIds.has(id)) {
      throw new ConvexError({ code: "duplicate_pull_list_item", message: "Duplicate item id" })
    }
    seenIds.add(id)
    const name = raw.name.trim()
    if (!name || name.length > MAX_CARD_NAME_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid card name" })
    }
    if (
      !Number.isInteger(raw.quantity) ||
      raw.quantity < 1 ||
      raw.quantity > MAX_PULL_LIST_QUANTITY
    ) {
      throw new ConvexError({
        code: "invalid_pull_list_quantity",
        message: `Quantity must be between 1 and ${MAX_PULL_LIST_QUANTITY}`,
      })
    }
    const pulled = raw.pulled ?? 0
    if (!Number.isInteger(pulled) || pulled < 0 || pulled > raw.quantity) {
      throw new ConvexError({
        code: "invalid_pulled_count",
        message: "Pulled count must be between 0 and quantity",
      })
    }
    const cardId = optionalTrimmed(raw.cardId, MAX_FIELD_ID_LENGTH)
    const printingId = optionalTrimmed(raw.printingId, MAX_FIELD_ID_LENGTH)
    const setCode = optionalTrimmed(raw.setCode, MAX_SHORT_META_LENGTH)
    const collectorNumber = optionalTrimmed(raw.collectorNumber, MAX_SHORT_META_LENGTH)
    const condition = optionalTrimmed(raw.condition, MAX_SHORT_META_LENGTH)
    const imageUrl = optionalHttpsUrl(raw.imageUrl)
    const smallImageUrl = optionalHttpsUrl(raw.smallImageUrl)
    return {
      id,
      name,
      quantity: raw.quantity,
      pulled,
      ...(cardId ? { cardId } : {}),
      ...(printingId ? { printingId } : {}),
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(condition ? { condition } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    }
  })
}

async function generateUniqueToken(ctx: MutationCtx): Promise<string> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const token = shareToken()
    const [existingPullList, existingDeckShare] = await Promise.all([
      ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique(),
      ctx.db
        .query("deckShares")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique(),
    ])
    if (!existingPullList && !existingDeckShare) return token
  }
  throw new ConvexError({ code: "token_generation_failed", message: "Could not create link" })
}

async function loadPullListByToken(ctx: QueryCtx, token: string) {
  if (!SHARE_TOKEN.test(token)) return null
  const doc = await ctx.db
    .query("pullLists")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique()
  if (!doc) return null
  const identity = await ctx.auth.getUserIdentity()
  const viewer = identity
    ? await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
        .unique()
    : null
  const isOwner = Boolean(viewer && doc.ownerUserId === viewer._id)
  return {
    token: doc.token,
    title: doc.title,
    game: doc.game,
    ...(isOwner && doc.sourceDeckKey ? { sourceDeckKey: doc.sourceDeckKey } : {}),
    isOwner,
    items: doc.items,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

async function loadEditablePullList(ctx: MutationCtx, token: string) {
  if (!SHARE_TOKEN.test(token)) {
    throw new ConvexError({
      code: "pull_list_not_found",
      message: "This pull list is no longer available",
    })
  }
  const doc = await ctx.db
    .query("pullLists")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique()
  if (!doc) {
    throw new ConvexError({
      code: "pull_list_not_found",
      message: "This pull list is no longer available",
    })
  }
  if (!(await pullListRateLimiter.limit(ctx, "setPullListItem", { key: doc._id })).ok) {
    throw new ConvexError({
      code: "rate_limited",
      message: "Too many updates; try again in a moment",
    })
  }
  return doc
}

async function loadEditablePullListItem(ctx: MutationCtx, token: string, itemId: string) {
  const doc = await loadEditablePullList(ctx, token)
  const index = doc.items.findIndex((item) => item.id === itemId)
  if (index === -1) {
    throw new ConvexError({
      code: "pull_list_item_not_found",
      message: "Card not found on this pull list",
    })
  }
  return { doc, index, item: doc.items[index] }
}

export const create = mutation({
  args: {
    title: v.string(),
    game: v.string(),
    sourceDeckKey: v.optional(v.string()),
    items: v.array(pullListItemInputValidator),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!(await pullListRateLimiter.limit(ctx, "createPullList", { key: user._id })).ok) {
      throw new ConvexError({
        code: "rate_limited",
        message: "Too many pull lists created; try again later",
      })
    }
    const title = args.title.trim()
    if (!title || title.length > MAX_PULL_LIST_TITLE_LENGTH) {
      throw new ConvexError({
        code: "invalid_pull_list_title",
        message: "Pull list title is invalid",
      })
    }
    if (!isSystemId(args.game)) {
      throw new ConvexError({ code: "invalid_game", message: "Game system is invalid" })
    }
    const sourceDeckKey = optionalTrimmed(args.sourceDeckKey, MAX_SOURCE_DECK_KEY_LENGTH)
    const items = normalizeItems(args.items)
    assertPullListWithinByteBudget(
      {
        title,
        game: args.game,
        ...(sourceDeckKey ? { sourceDeckKey } : {}),
      },
      items,
    )

    const existing = await ctx.db
      .query("pullLists")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", user._id))
      .order("asc")
      .take(MAX_ACTIVE_PULL_LISTS_PER_USER + 1)
    if (existing.length >= MAX_ACTIVE_PULL_LISTS_PER_USER) {
      const overflow = existing.length - MAX_ACTIVE_PULL_LISTS_PER_USER + 1
      for (const oldest of existing.slice(0, overflow)) {
        const oldestImport = await ctx.db
          .query("pullListImports")
          .withIndex("by_owner_token", (q) =>
            q.eq("ownerUserId", user._id).eq("token", oldest.token),
          )
          .unique()
        if (oldestImport) await ctx.db.delete(oldestImport._id)
        await ctx.db.delete(oldest._id)
      }
    }

    const token = await generateUniqueToken(ctx)
    const now = Date.now()
    const id = await ctx.db.insert("pullLists", {
      ownerUserId: user._id,
      token,
      title,
      game: args.game,
      ...(sourceDeckKey ? { sourceDeckKey } : {}),
      items,
      createdAt: now,
      updatedAt: now,
    })
    return { token, id }
  },
})

export const resolveSharedLink = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!SHARE_TOKEN.test(args.token)) return { kind: "unavailable" as const }
    const pullList = await loadPullListByToken(ctx, args.token)
    if (pullList) return { kind: "pullList" as const, pullList }
    const deck = await loadSharedDeckByToken(ctx, args.token)
    if (deck) return { kind: "deck" as const, deck }
    const trade = await loadTradeOfferByToken(ctx, args.token)
    // why: clients that predate trades read any other kind as an unavailable link.
    if (trade) return { kind: "trade" as const, trade }
    return { kind: "unavailable" as const }
  },
})

/** why: sets an explicit pulled count for single-copy check/uncheck toggles so two devices toggling to the same state agree. */
export const setPulled = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    pulled: v.number(),
  },
  handler: async (ctx, args) => {
    const { doc, index, item } = await loadEditablePullListItem(ctx, args.token, args.itemId)
    if (!Number.isInteger(args.pulled) || args.pulled < 0 || args.pulled > item.quantity) {
      throw new ConvexError({
        code: "invalid_pulled_count",
        message: "Pulled count is out of range",
      })
    }
    if (
      item.pulled === args.pulled &&
      (!item.pulledCopies || item.pulledCopies.length <= args.pulled)
    ) {
      return { itemId: item.id, pulled: item.pulled }
    }
    const nextItems = doc.items.slice()
    if (item.offered && args.pulled === 0) {
      nextItems.splice(index, 1)
    } else {
      nextItems[index] = withPulledCount(item, args.pulled)
    }
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, pulled: args.pulled }
  },
})

/** why: applies an atomic delta on the server so concurrent + taps or scans from two devices accumulate instead of overwriting. */
export const adjustItemPulled = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    delta: v.number(),
  },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.delta) || args.delta === 0) {
      throw new ConvexError({
        code: "invalid_pulled_delta",
        message: "Pulled adjustment must be a non-zero integer",
      })
    }
    const { doc, index, item } = await loadEditablePullListItem(ctx, args.token, args.itemId)
    const nextPulled = Math.max(0, Math.min(item.quantity, item.pulled + args.delta))
    if (nextPulled === item.pulled) {
      return { itemId: item.id, pulled: item.pulled }
    }
    const nextItems = doc.items.slice()
    if (item.offered && nextPulled === 0) {
      nextItems.splice(index, 1)
    } else {
      nextItems[index] = withPulledCount(item, nextPulled)
    }
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, pulled: nextPulled }
  },
})

export const addOfferedItem = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    name: v.string(),
    cardId: v.optional(v.string()),
    copy: pullListPulledCopyValidator,
  },
  returns: v.object({
    itemId: v.string(),
    copyId: v.string(),
    added: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const doc = await loadEditablePullList(ctx, args.token)
    const itemId = args.itemId.trim()
    if (!itemId || itemId.length > MAX_ITEM_ID_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid item id" })
    }
    const name = args.name.trim()
    if (!name || name.length > MAX_CARD_NAME_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid card name" })
    }
    const cardId = optionalTrimmed(args.cardId, MAX_FIELD_ID_LENGTH)
    const { replacement: _dropReplacement, ...offeredCopy } = normalizePulledCopy(args.copy)

    const existing = doc.items.find((entry) => entry.id === itemId)
    if (existing) {
      if (
        existing.offered &&
        existing.pulledCopies?.some((entry) => entry.copyId === offeredCopy.copyId)
      ) {
        return { itemId, copyId: offeredCopy.copyId, added: true }
      }
      throw new ConvexError({ code: "duplicate_pull_list_item", message: "Duplicate item id" })
    }
    if (doc.items.length >= MAX_PULL_LIST_ITEMS) {
      throw new ConvexError({
        code: "pull_list_too_large",
        message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
      })
    }

    const offeredItem: PullListItem = {
      id: itemId,
      name,
      quantity: 1,
      pulled: 1,
      offered: true,
      ...(cardId ? { cardId } : {}),
      pulledCopies: [offeredCopy],
    }
    const nextItems = [...doc.items, offeredItem]
    assertPullListWithinByteBudget(doc, nextItems)
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId, copyId: offeredCopy.copyId, added: true }
  },
})

/** why: installed clients without replacement metadata resolve copies by printingId or fall back to item.name, so cross-card replacements require printingId. */
function assertReplacementIdentity(item: PullListItem, copy: PullListPulledCopy) {
  if (!copy.replacement || copy.printingId) return
  const copyName = copy.name ? nameSearchKey(copy.name) : undefined
  const sameName = !copyName || copyName === nameSearchKey(item.name)
  const sameCardId = !copy.cardId || !item.cardId || copy.cardId === item.cardId
  if (!sameName || !sameCardId) {
    throw new ConvexError({
      code: "invalid_pulled_copy",
      message: "Replacement copy for another card must include printingId",
    })
  }
}

export const recordPulledCopy = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    copy: pullListPulledCopyValidator,
  },
  returns: v.object({
    itemId: v.string(),
    pulled: v.number(),
    copyId: v.string(),
    recorded: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { doc, index, item } = await loadEditablePullListItem(ctx, args.token, args.itemId)
    const copy = normalizePulledCopy(args.copy)
    assertReplacementIdentity(item, copy)
    const existingCopies = item.pulledCopies ?? []
    if (existingCopies.some((entry) => entry.copyId === copy.copyId)) {
      return { itemId: item.id, pulled: item.pulled, copyId: copy.copyId, recorded: true }
    }
    if (item.pulled >= item.quantity) {
      return { itemId: item.id, pulled: item.pulled, copyId: copy.copyId, recorded: false }
    }
    const nextPulled = item.pulled + 1
    const nextItems = doc.items.slice()
    nextItems[index] = {
      ...item,
      pulled: nextPulled,
      pulledCopies: [...existingCopies, copy],
    }
    assertPullListWithinByteBudget(doc, nextItems)
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, pulled: nextPulled, copyId: copy.copyId, recorded: true }
  },
})

export const updatePulledCopy = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    copy: pullListPulledCopyValidator,
  },
  returns: v.object({
    itemId: v.string(),
    copyId: v.string(),
    updated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { doc, index, item } = await loadEditablePullListItem(ctx, args.token, args.itemId)
    const copy = normalizePulledCopy(args.copy)
    assertReplacementIdentity(item, copy)
    const existingCopies = item.pulledCopies ?? []
    const copyIndex = existingCopies.findIndex((entry) => entry.copyId === copy.copyId)
    if (copyIndex === -1) {
      return { itemId: item.id, copyId: copy.copyId, updated: false }
    }
    const nextCopies = existingCopies.slice()
    nextCopies[copyIndex] = copy
    const nextItems = doc.items.slice()
    nextItems[index] = { ...item, pulledCopies: nextCopies }
    assertPullListWithinByteBudget(doc, nextItems)
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, copyId: copy.copyId, updated: true }
  },
})

export const removePulledCopy = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    copyId: v.string(),
  },
  returns: v.object({
    itemId: v.string(),
    pulled: v.number(),
    copyId: v.string(),
    removed: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { doc, index, item } = await loadEditablePullListItem(ctx, args.token, args.itemId)
    const copyId = args.copyId.trim()
    if (!copyId || copyId.length > MAX_FIELD_ID_LENGTH) {
      throw new ConvexError({ code: "invalid_pulled_copy", message: "Invalid pulled copy id" })
    }
    const existingCopies = item.pulledCopies ?? []
    const copyIndex = existingCopies.findIndex((entry) => entry.copyId === copyId)
    if (copyIndex === -1) {
      return { itemId: item.id, pulled: item.pulled, copyId, removed: false }
    }
    const nextCopies = existingCopies.filter((_, currentIndex) => currentIndex !== copyIndex)
    const nextPulled =
      item.offered && nextCopies.length === 0 ? 0 : Math.max(nextCopies.length, item.pulled - 1)
    const nextItems = doc.items.slice()
    if (item.offered && nextCopies.length === 0) {
      nextItems.splice(index, 1)
    } else if (nextCopies.length === 0) {
      const { pulledCopies: _dropped, ...rest } = item
      nextItems[index] = { ...rest, pulled: nextPulled }
    } else {
      nextItems[index] = { ...item, pulled: nextPulled, pulledCopies: nextCopies }
    }
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, pulled: nextPulled, copyId, removed: true }
  },
})

export const revoke = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!SHARE_TOKEN.test(args.token)) {
      throw new ConvexError({ code: "pull_list_not_found", message: "Pull list not found" })
    }
    const doc = await ctx.db
      .query("pullLists")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique()
    if (!doc || doc.ownerUserId !== user._id) {
      throw new ConvexError({ code: "pull_list_not_found", message: "Pull list not found" })
    }
    const importRecord = await ctx.db
      .query("pullListImports")
      .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
      .unique()
    if (importRecord) await ctx.db.delete(importRecord._id)
    await ctx.db.delete(doc._id)
    return null
  },
})

export const myImportState = query({
  args: { token: v.string() },
  returns: v.object({ imported: v.array(pullListImportQuantityValidator) }),
  handler: async (ctx, args) => {
    if (!SHARE_TOKEN.test(args.token)) {
      return { imported: [] as PullListImportQuantity[] }
    }
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) {
      return { imported: [] as PullListImportQuantity[] }
    }
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique()
    if (!user) {
      return { imported: [] as PullListImportQuantity[] }
    }
    const doc = await ctx.db
      .query("pullListImports")
      .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
      .unique()
    return { imported: doc?.imported ?? [] }
  },
})

/** why: claims unimported pulled deltas atomically on the server with operationId idempotency so two signed-in devices or retries cannot double-import the same pull list. */
export const claimImport = mutation({
  args: {
    token: v.string(),
    operationId: v.string(),
    requests: v.array(
      v.object({
        itemId: v.string(),
        upToPulled: v.number(),
      }),
    ),
  },
  returns: v.object({
    operationId: v.string(),
    granted: v.array(pullListImportQuantityValidator),
    imported: v.array(pullListImportQuantityValidator),
  }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!SHARE_TOKEN.test(args.token)) {
      throw new ConvexError({
        code: "pull_list_not_found",
        message: "This pull list is no longer available",
      })
    }
    const operationId = args.operationId.trim()
    if (!operationId || operationId.length > MAX_IMPORT_OPERATION_ID_LENGTH) {
      throw new ConvexError({
        code: "invalid_operation_id",
        message: "Invalid import operation id",
      })
    }
    if (args.requests.length > MAX_PULL_LIST_ITEMS) {
      throw new ConvexError({
        code: "pull_list_too_large",
        message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
      })
    }

    const existing = await ctx.db
      .query("pullListImports")
      .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
      .unique()

    const replay = existing?.recentOps.find((op) => op.operationId === operationId)
    if (replay) {
      return {
        operationId,
        granted: replay.granted,
        imported: existing!.imported,
      }
    }

    const pullList = await ctx.db
      .query("pullLists")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique()
    if (!pullList) {
      throw new ConvexError({
        code: "pull_list_not_found",
        message: "This pull list is no longer available",
      })
    }
    if (pullList.ownerUserId !== user._id) {
      throw new ConvexError({
        code: "pull_list_not_owner",
        message: "Only the pull list owner can import found cards",
      })
    }

    const currentRecentOps = existing?.recentOps ?? []
    if (currentRecentOps.length >= MAX_RECENT_IMPORT_OPS) {
      throw new ConvexError({
        code: "pull_list_too_many_pending_imports",
        message: "Too many pending imports; finish syncing before importing again",
      })
    }

    const serverItems = new Map(pullList.items.map((item) => [item.id, item]))
    const importedByItem = new Map(
      (existing?.imported ?? []).map((entry) => [entry.itemId, entry.quantity]),
    )
    const requestedUpTo = new Map<string, number>()
    for (const request of args.requests) {
      if (!Number.isInteger(request.upToPulled) || request.upToPulled < 0) {
        throw new ConvexError({
          code: "invalid_pulled_count",
          message: "Requested pull count is invalid",
        })
      }
      const prev = requestedUpTo.get(request.itemId) ?? 0
      if (request.upToPulled > prev) requestedUpTo.set(request.itemId, request.upToPulled)
    }

    const granted: PullListImportQuantity[] = []
    for (const [itemId, upToPulled] of requestedUpTo) {
      const serverItem = serverItems.get(itemId)
      if (!serverItem) continue
      const target = Math.min(serverItem.pulled, upToPulled)
      const currentImported = importedByItem.get(itemId) ?? 0
      const delta = Math.max(0, target - currentImported)
      if (delta > 0) {
        importedByItem.set(itemId, currentImported + delta)
        granted.push({ itemId, quantity: delta })
      }
    }

    const nextImported: PullListImportQuantity[] = [...importedByItem.entries()]
      .filter(([, quantity]) => quantity > 0)
      .map(([itemId, quantity]) => ({ itemId, quantity }))
    const nextRecentOps = [...currentRecentOps, { operationId, granted }]
    const now = Date.now()

    if (existing) {
      await ctx.db.patch(existing._id, {
        imported: nextImported,
        recentOps: nextRecentOps,
        updatedAt: now,
      })
    } else {
      await ctx.db.insert("pullListImports", {
        ownerUserId: user._id,
        token: args.token,
        imported: nextImported,
        recentOps: nextRecentOps,
        updatedAt: now,
      })
    }

    return {
      operationId,
      granted,
      imported: nextImported,
    }
  },
})

export const ackImport = mutation({
  args: {
    token: v.string(),
    operationId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!SHARE_TOKEN.test(args.token)) return null
    const operationId = args.operationId.trim()
    if (!operationId || operationId.length > MAX_IMPORT_OPERATION_ID_LENGTH) {
      throw new ConvexError({
        code: "invalid_operation_id",
        message: "Invalid import operation id",
      })
    }
    const existing = await ctx.db
      .query("pullListImports")
      .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
      .unique()
    if (!existing) return null
    const nextRecentOps = existing.recentOps.filter((op) => op.operationId !== operationId)
    if (nextRecentOps.length === existing.recentOps.length) return null
    await ctx.db.patch(existing._id, {
      recentOps: nextRecentOps,
      updatedAt: Date.now(),
    })
    return null
  },
})

export const applyDeckListUpdates = mutation({
  args: {
    token: v.string(),
    updates: v.array(pullListDeckUpdateValidator),
  },
  returns: v.object({
    status: v.union(v.literal("updated"), v.literal("not_found")),
    appliedCount: v.number(),
    skippedCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const pullList = SHARE_TOKEN.test(args.token)
      ? await ctx.db
          .query("pullLists")
          .withIndex("by_token", (q) => q.eq("token", args.token))
          .unique()
      : null
    if (!pullList) {
      throw new ConvexError({
        code: "pull_list_not_found",
        message: "This pull list is no longer available",
      })
    }
    if (pullList.ownerUserId !== user._id) {
      throw new ConvexError({
        code: "pull_list_not_owner",
        message: "Only the pull list owner can update the source deck",
      })
    }
    if (args.updates.length > MAX_PULL_LIST_ITEMS) {
      throw new ConvexError({
        code: "pull_list_too_large",
        message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
      })
    }

    let totalRequested = 0
    for (const update of args.updates) {
      if (
        !Number.isInteger(update.quantity) ||
        update.quantity < 1 ||
        update.quantity > MAX_PULL_LIST_QUANTITY
      ) {
        throw new ConvexError({
          code: "invalid_pull_list_quantity",
          message: `Quantity must be between 1 and ${MAX_PULL_LIST_QUANTITY}`,
        })
      }
      const names =
        update.kind === "swap"
          ? [update.replace.name.trim(), update.withCard.name.trim()]
          : [update.card.name.trim()]
      if (names.some((name) => !name || name.length > MAX_CARD_NAME_LENGTH)) {
        throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid card name" })
      }
      totalRequested += update.quantity
    }

    const deck =
      pullList.sourceDeckKey && DECK_KEY_PATTERN.test(pullList.sourceDeckKey)
        ? await findDeckByKey(ctx, user._id, pullList.sourceDeckKey)
        : null
    const deckGame = deck?.game ?? DEFAULT_DECK_GAME
    if (
      !deck ||
      deck.archivedAt !== undefined ||
      deck.ownerUserId !== user._id ||
      deckGame !== pullList.game
    ) {
      return { status: "not_found" as const, appliedCount: 0, skippedCount: totalRequested }
    }
    if (args.updates.length === 0) {
      return { status: "updated" as const, appliedCount: 0, skippedCount: 0 }
    }

    const resolvedUpdates: PullListDeckUpdate[] = []
    let preSkippedCount = 0
    for (const update of args.updates) {
      const card = await resolveServerDeckCard(
        ctx,
        deckGame,
        update.kind === "swap" ? update.withCard : update.card,
      )
      if (!card) {
        preSkippedCount += update.quantity
        continue
      }
      if (update.kind === "swap") {
        const replaceCardId = optionalTrimmed(update.replace.cardId, MAX_FIELD_ID_LENGTH)
        const replacePrintingId = optionalTrimmed(update.replace.printingId, MAX_FIELD_ID_LENGTH)
        resolvedUpdates.push({
          kind: "swap",
          replace: {
            name: update.replace.name.trim(),
            ...(replaceCardId ? { cardId: replaceCardId } : {}),
            ...(replacePrintingId ? { printingId: replacePrintingId } : {}),
          },
          withCard: card,
          quantity: update.quantity,
        })
      } else {
        resolvedUpdates.push({ kind: "add", card, quantity: update.quantity })
      }
    }

    const versions = (
      await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_archived_at", (q) =>
          q.eq("deckId", deck._id).eq("archivedAt", undefined),
        )
        .take(MAX_DECK_VERSIONS * 4)
    ).sort((left, right) => left.versionNumber - right.versionNumber)
    const latestVersion = versions[versions.length - 1]
    const existingRows = latestVersion
      ? await ctx.db
          .query("deckCards")
          .withIndex("by_deck_version", (q) => q.eq("deckVersionId", latestVersion._id))
          .take(MAX_DECK_CARDS + 1)
      : []
    const existingCards = existingRows.map(
      ({ _id: _cardId, _creationTime: _created, deckVersionId: _versionId, ...card }) => card,
    )

    const result = applyDeckCardUpdates(existingCards, deckGame, resolvedUpdates)
    if (result.appliedCount > 0) {
      await saveVersionCards(ctx, deck, latestVersion?._id, result.cards)
    }
    return {
      status: "updated" as const,
      appliedCount: result.appliedCount,
      skippedCount: preSkippedCount + result.skippedCount,
    }
  },
})
