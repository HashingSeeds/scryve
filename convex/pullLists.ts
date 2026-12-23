import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { paginationOptsValidator, paginationResultValidator } from "convex/server"
import { ConvexError, v } from "convex/values"

import { components, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { internalMutation, mutation, query } from "./_generated/server"
import { loadSharedDeckByToken, saveVersionCards } from "./decks"
import { requireUser } from "./lib/auth"
import { DEFAULT_DECK_GAME } from "./lib/deckGames"
import { SHARE_TOKEN, shareToken } from "./lib/deckShares"
import { nameSearchKey } from "./lib/games/cards"
import { MAX_DECK_CARDS, MAX_DECK_VERSIONS } from "./lib/policy"
import {
  MAX_ACTIVE_PULL_LISTS_PER_USER,
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_COPIES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
  MAX_PULL_LIST_TITLE_LENGTH,
  hasValidPullListDeckChangeIds,
  planPullListItemImport,
  pullListImportQuantityValidator,
  pullListItemInputValidator,
  pullListPayloadBytes,
  pullListPulledCopyValidator,
  summarizePulledCopies,
  utf8ByteLength,
  type PullListImportQuantity,
  type PullListItem,
  type PullListItemInput,
  type PullListPulledCopy,
} from "./lib/pullLists"
import { isSystemId } from "./lib/systems"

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
const IMPORT_CLEANUP_BATCH_SIZE = 200
const IMPORT_CHUNK_CLEANUP_BATCH_SIZE = 50
const MAX_RECEIPT_CHUNK_BYTES = 128 * 1024
const MAX_RECEIPT_CHUNKS = 200
const MAX_IMPORTED_COPY_ROWS_PER_PULL_LIST = 10_000
const COPY_IO_CONCURRENCY = 50

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < items.length; index += limit) {
    const batch = items.slice(index, index + limit)
    results.push(...(await Promise.all(batch.map(fn))))
  }
  return results
}

async function deletePullListCopies(
  ctx: MutationCtx,
  pullListId: Id<"pullLists">,
): Promise<boolean> {
  const copies = await ctx.db
    .query("pullListCopies")
    .withIndex("by_pullListId", (q) => q.eq("pullListId", pullListId))
    .take(IMPORT_CLEANUP_BATCH_SIZE)
  for (const copy of copies) await ctx.db.delete(copy._id)
  return copies.length >= IMPORT_CLEANUP_BATCH_SIZE
}

function toPulledCopy(row: Doc<"pullListCopies">): PullListPulledCopy {
  return {
    id: row.copyId,
    ...(row.name ? { name: row.name } : {}),
    ...(row.cardId ? { cardId: row.cardId } : {}),
    ...(row.printingId ? { printingId: row.printingId } : {}),
    ...(row.setCode ? { setCode: row.setCode } : {}),
    ...(row.collectorNumber ? { collectorNumber: row.collectorNumber } : {}),
    ...(row.finish ? { finish: row.finish } : {}),
    ...(row.condition ? { condition: row.condition } : {}),
    ...(row.language ? { language: row.language } : {}),
    ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
    ...(row.smallImageUrl ? { smallImageUrl: row.smallImageUrl } : {}),
    ...(row.replacement ? { replacement: true } : {}),
  }
}

function toCopyRowFields(copy: PullListPulledCopy) {
  return {
    ...(copy.name ? { name: copy.name } : {}),
    ...(copy.cardId ? { cardId: copy.cardId } : {}),
    ...(copy.printingId ? { printingId: copy.printingId } : {}),
    ...(copy.setCode ? { setCode: copy.setCode } : {}),
    ...(copy.collectorNumber ? { collectorNumber: copy.collectorNumber } : {}),
    ...(copy.finish ? { finish: copy.finish } : {}),
    ...(copy.condition ? { condition: copy.condition } : {}),
    ...(copy.language ? { language: copy.language } : {}),
    ...(copy.imageUrl ? { imageUrl: copy.imageUrl } : {}),
    ...(copy.smallImageUrl ? { smallImageUrl: copy.smallImageUrl } : {}),
    ...(copy.replacement ? { replacement: true } : {}),
  }
}

function mergeLegacyAndTableCopies(
  item: PullListItem,
  rows: readonly Doc<"pullListCopies">[],
): PullListPulledCopy[] {
  const merged = [...(item.pulledCopies ?? [])]
  if (rows.length === 0) return merged
  const seen = new Set(merged.map((copy) => copy.id))
  for (const row of rows) {
    if (seen.has(row.copyId)) continue
    seen.add(row.copyId)
    merged.push(toPulledCopy(row))
  }
  return merged
}

async function loadItemCopyRows(
  ctx: QueryCtx | MutationCtx,
  pullListId: Id<"pullLists">,
  itemId: string,
): Promise<Doc<"pullListCopies">[]> {
  return ctx.db
    .query("pullListCopies")
    .withIndex("by_pullListId_and_itemId", (q) =>
      q.eq("pullListId", pullListId).eq("itemId", itemId),
    )
    .order("asc")
    .take(MAX_PULL_LIST_QUANTITY)
}

async function loadSpecificPullListItemsWithCopies(
  ctx: QueryCtx | MutationCtx,
  doc: Doc<"pullLists">,
  itemIds: ReadonlySet<string>,
): Promise<Map<string, PullListItem>> {
  const result = new Map<string, PullListItem>()
  const targets = doc.items.filter((item) => itemIds.has(item.id))
  if (!targets.some((item) => item.pulled > 0)) {
    for (const item of targets) result.set(item.id, item)
    return result
  }
  if (targets.length > 20) {
    const rows = await ctx.db
      .query("pullListCopies")
      .withIndex("by_pullListId", (q) => q.eq("pullListId", doc._id))
      .order("asc")
      .take(MAX_PULL_LIST_COPIES + 1)
    if (rows.length <= MAX_PULL_LIST_COPIES) {
      const rowsByItem = new Map<string, Doc<"pullListCopies">[]>()
      for (const row of rows) {
        if (!itemIds.has(row.itemId)) continue
        const list = rowsByItem.get(row.itemId)
        if (list) list.push(row)
        else rowsByItem.set(row.itemId, [row])
      }
      for (const item of targets) {
        const itemRows = rowsByItem.get(item.id)
        result.set(
          item.id,
          itemRows?.length
            ? { ...item, pulledCopies: mergeLegacyAndTableCopies(item, itemRows) }
            : item,
        )
      }
      return result
    }
  }
  const hydrated = await mapWithConcurrency(targets, COPY_IO_CONCURRENCY, async (item) => {
    if (item.pulled === 0) return item
    const itemRows = await loadItemCopyRows(ctx, doc._id, item.id)
    if (itemRows.length === 0) return item
    return { ...item, pulledCopies: mergeLegacyAndTableCopies(item, itemRows) }
  })
  for (const item of hydrated) result.set(item.id, item)
  return result
}

function splitGrantedIntoReceiptChunks(
  granted: readonly PullListImportQuantity[],
): PullListImportQuantity[][] {
  if (utf8ByteLength(JSON.stringify(granted)) <= MAX_RECEIPT_CHUNK_BYTES) {
    return []
  }
  const chunks: PullListImportQuantity[][] = []
  let current: PullListImportQuantity[] = []
  let currentBytes = 2

  const pushCurrent = () => {
    if (current.length > 0) {
      chunks.push(current)
      current = []
      currentBytes = 2
    }
  }

  for (const entry of granted) {
    const entryBytes = utf8ByteLength(JSON.stringify(entry))
    if (entryBytes <= MAX_RECEIPT_CHUNK_BYTES) {
      if (current.length > 0 && currentBytes + entryBytes + 1 > MAX_RECEIPT_CHUNK_BYTES) {
        pushCurrent()
      }
      current.push(entry)
      currentBytes += entryBytes + (current.length > 1 ? 1 : 0)
      continue
    }
    pushCurrent()
    const copies = entry.copies ?? []
    const manualQuantity = Math.max(0, entry.quantity - copies.length)
    let sliceCopies: PullListPulledCopy[] = []
    let isFirstSlice = true

    const flushSlice = () => {
      const qty = sliceCopies.length + (isFirstSlice ? manualQuantity : 0)
      if (qty <= 0) return
      chunks.push([
        {
          itemId: entry.itemId,
          quantity: qty,
          ...(entry.copyTracked ? { copyTracked: true } : {}),
          ...(sliceCopies.length > 0
            ? {
                copyIds: sliceCopies.map((copy) => copy.id),
                copies: sliceCopies,
              }
            : {}),
        },
      ])
      sliceCopies = []
      isFirstSlice = false
    }

    for (const copy of copies) {
      const candidateCopies = [...sliceCopies, copy]
      const candidate: PullListImportQuantity = {
        itemId: entry.itemId,
        quantity: candidateCopies.length + (isFirstSlice ? manualQuantity : 0),
        ...(entry.copyTracked ? { copyTracked: true } : {}),
        copyIds: candidateCopies.map((c) => c.id),
        copies: candidateCopies,
      }
      if (
        sliceCopies.length > 0 &&
        utf8ByteLength(JSON.stringify([candidate])) > MAX_RECEIPT_CHUNK_BYTES
      ) {
        flushSlice()
      }
      sliceCopies.push(copy)
    }
    flushSlice()
  }
  pushCurrent()
  return chunks
}

async function loadReceiptGranted(
  ctx: QueryCtx | MutationCtx,
  receipt: Doc<"pullListImportReceipts">,
): Promise<PullListImportQuantity[]> {
  if (!receipt.chunked) return receipt.granted
  const chunks = await ctx.db
    .query("pullListImportReceiptChunks")
    .withIndex("by_ownerUserId_and_token_and_operationId_and_chunkIndex", (q) =>
      q
        .eq("ownerUserId", receipt.ownerUserId)
        .eq("token", receipt.token)
        .eq("operationId", receipt.operationId),
    )
    .order("asc")
    .take(MAX_RECEIPT_CHUNKS)
  const merged: PullListImportQuantity[] = []
  const byItemId = new Map<string, PullListImportQuantity>()
  for (const chunk of chunks) {
    for (const slice of chunk.granted) {
      const existing = byItemId.get(slice.itemId)
      if (!existing) {
        const cloned: PullListImportQuantity = {
          itemId: slice.itemId,
          quantity: slice.quantity,
          ...(slice.copyTracked ? { copyTracked: true } : {}),
          ...(slice.copyIds ? { copyIds: [...slice.copyIds] } : {}),
          ...(slice.copies ? { copies: [...slice.copies] } : {}),
        }
        byItemId.set(slice.itemId, cloned)
        merged.push(cloned)
      } else {
        existing.quantity += slice.quantity
        if (slice.copyTracked) existing.copyTracked = true
        if (slice.copyIds?.length) {
          existing.copyIds = [...(existing.copyIds ?? []), ...slice.copyIds]
        }
        if (slice.copies?.length) {
          existing.copies = [...(existing.copies ?? []), ...slice.copies]
        }
      }
    }
  }
  return merged
}

async function deletePullListImportArtifacts(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  token: string,
): Promise<boolean> {
  const receipts = await ctx.db
    .query("pullListImportReceipts")
    .withIndex("by_ownerUserId_and_token", (q) =>
      q.eq("ownerUserId", ownerUserId).eq("token", token),
    )
    .take(IMPORT_CLEANUP_BATCH_SIZE)
  for (const receipt of receipts) await ctx.db.delete(receipt._id)
  if (receipts.length >= IMPORT_CLEANUP_BATCH_SIZE) return true

  const chunks = await ctx.db
    .query("pullListImportReceiptChunks")
    .withIndex("by_ownerUserId_and_token", (q) =>
      q.eq("ownerUserId", ownerUserId).eq("token", token),
    )
    .take(IMPORT_CHUNK_CLEANUP_BATCH_SIZE)
  for (const chunk of chunks) await ctx.db.delete(chunk._id)
  if (chunks.length >= IMPORT_CHUNK_CLEANUP_BATCH_SIZE) return true

  const copies = await ctx.db
    .query("pullListImportedCopies")
    .withIndex("by_ownerUserId_and_token", (q) =>
      q.eq("ownerUserId", ownerUserId).eq("token", token),
    )
    .take(IMPORT_CLEANUP_BATCH_SIZE)
  for (const copy of copies) await ctx.db.delete(copy._id)
  return copies.length >= IMPORT_CLEANUP_BATCH_SIZE
}

type TokenImportedCopyIndex = {
  byItem: Map<string, Set<string>>
  rows: Doc<"pullListImportedCopies">[]
  truncated: boolean
}

async function loadTokenImportedCopyMap(
  ctx: QueryCtx | MutationCtx,
  ownerUserId: Id<"users">,
  token: string,
): Promise<TokenImportedCopyIndex> {
  const rows = await ctx.db
    .query("pullListImportedCopies")
    .withIndex("by_ownerUserId_and_token", (q) =>
      q.eq("ownerUserId", ownerUserId).eq("token", token),
    )
    .order("desc")
    .take(MAX_IMPORTED_COPY_ROWS_PER_PULL_LIST + 1)
  const truncated = rows.length > MAX_IMPORTED_COPY_ROWS_PER_PULL_LIST
  const boundedRows = truncated ? rows.slice(0, MAX_IMPORTED_COPY_ROWS_PER_PULL_LIST) : rows
  const byItem = new Map<string, Set<string>>()
  for (const row of boundedRows) {
    const set = byItem.get(row.itemId)
    if (set) set.add(row.copyId)
    else byItem.set(row.itemId, new Set([row.copyId]))
  }
  return { byItem, rows: boundedRows, truncated }
}

async function knownLiveImportedCopyIds(
  ctx: QueryCtx | MutationCtx,
  ownerUserId: Id<"users">,
  token: string,
  item: PullListItem,
  importedIndex: TokenImportedCopyIndex,
  legacyCopyIds?: readonly string[],
): Promise<Set<string>> {
  const result = new Set<string>()
  const copies = item.pulledCopies ?? []
  if (copies.length === 0) return result
  const legacySet = legacyCopyIds ? new Set(legacyCopyIds) : undefined
  const itemSet = importedIndex.byItem.get(item.id)
  const missing: string[] = []
  for (const copy of copies) {
    if (legacySet?.has(copy.id) || itemSet?.has(copy.id)) {
      result.add(copy.id)
    } else if (importedIndex.truncated) {
      missing.push(copy.id)
    }
  }
  if (missing.length > 0) {
    const checks = await mapWithConcurrency(missing, COPY_IO_CONCURRENCY, async (copyId) => {
      const row = await ctx.db
        .query("pullListImportedCopies")
        .withIndex("by_ownerUserId_and_token_and_itemId_and_copyId", (q) =>
          q
            .eq("ownerUserId", ownerUserId)
            .eq("token", token)
            .eq("itemId", item.id)
            .eq("copyId", copyId),
        )
        .unique()
      return row ? copyId : undefined
    })
    for (const copyId of checks) {
      if (!copyId) continue
      result.add(copyId)
      let known = importedIndex.byItem.get(item.id)
      if (!known) {
        known = new Set()
        importedIndex.byItem.set(item.id, known)
      }
      known.add(copyId)
    }
  }
  return result
}

async function recordImportedCopyIds(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  token: string,
  itemId: string,
  copyIds: readonly string[],
  now: number,
  importedIndex: TokenImportedCopyIndex,
  alreadyCheckedMissing?: ReadonlySet<string>,
): Promise<number> {
  let itemSet = importedIndex.byItem.get(itemId)
  if (!itemSet) {
    itemSet = new Set()
    importedIndex.byItem.set(itemId, itemSet)
  }
  let inserted = 0
  for (const copyId of new Set(copyIds)) {
    if (itemSet.has(copyId)) continue
    if (importedIndex.truncated && !alreadyCheckedMissing?.has(copyId)) {
      const existing = await ctx.db
        .query("pullListImportedCopies")
        .withIndex("by_ownerUserId_and_token_and_itemId_and_copyId", (q) =>
          q
            .eq("ownerUserId", ownerUserId)
            .eq("token", token)
            .eq("itemId", itemId)
            .eq("copyId", copyId),
        )
        .unique()
      if (existing) {
        itemSet.add(copyId)
        continue
      }
    }
    await ctx.db.insert("pullListImportedCopies", {
      ownerUserId,
      token,
      itemId,
      copyId,
      importedAt: now,
    })
    itemSet.add(copyId)
    inserted += 1
  }
  return inserted
}

async function hydrateImportedState(
  ctx: QueryCtx | MutationCtx,
  ownerUserId: Id<"users">,
  token: string,
  entries: readonly PullListImportQuantity[],
  serverItems: ReadonlyMap<string, PullListItem>,
  precomputedLiveCopyIds?: ReadonlyMap<string, ReadonlySet<string>>,
  existingImportedIndex?: TokenImportedCopyIndex,
): Promise<PullListImportQuantity[]> {
  const needsLookup = entries.some((entry) => {
    if (precomputedLiveCopyIds?.has(entry.itemId)) return false
    const serverItem = serverItems.get(entry.itemId)
    return Boolean(serverItem?.pulledCopies?.length)
  })
  const importedIndex = needsLookup
    ? (existingImportedIndex ?? (await loadTokenImportedCopyMap(ctx, ownerUserId, token)))
    : undefined
  const hydrated: PullListImportQuantity[] = []
  for (const entry of entries) {
    const serverItem = serverItems.get(entry.itemId)
    const cached = precomputedLiveCopyIds?.get(entry.itemId)
    const liveCopyIds = cached
      ? [...cached]
      : serverItem && importedIndex
        ? [
            ...(await knownLiveImportedCopyIds(
              ctx,
              ownerUserId,
              token,
              serverItem,
              importedIndex,
              entry.copyIds,
            )),
          ]
        : []
    const copyTracked = Boolean(
      entry.copyTracked || entry.copyIds !== undefined || liveCopyIds.length > 0,
    )
    hydrated.push({
      itemId: entry.itemId,
      quantity: entry.quantity,
      ...(copyTracked ? { copyTracked: true } : {}),
      ...(liveCopyIds.length > 0 ? { copyIds: liveCopyIds } : {}),
    })
  }
  return hydrated
}

function optionalTrimmed(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, maxLength)
}

const ALLOWED_COPY_IMAGE_HOSTS = new Set([
  "cards.scryfall.io",
  "ygo-images.scryve.sow.care",
  "images.ygoprodeck.com",
  "assets.tcgdex.net",
  "assets.pokemon.com",
  "images.pokemontcg.io",
  "d2wlb52bya4y8z.cloudfront.net",
  "legendstory-production-s3-public.s3.amazonaws.com",
  "api.lorcana.ravensburger.com",
  "en.onepiece-cardgame.com",
  "map.rgpub.io",
  "www.konami.com",
  "tcgplayer-cdn.tcgplayer.com",
])

function optionalHttpsUrl(value: string | undefined): string | undefined {
  const trimmed = optionalTrimmed(value, MAX_IMAGE_URL_LENGTH)
  if (!trimmed || !trimmed.startsWith("https://")) return undefined
  return trimmed
}

function optionalCopyImageUrl(value: string | undefined): string | undefined {
  const trimmed = optionalHttpsUrl(value)
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
      return undefined
    }
    const host = parsed.hostname.toLowerCase()
    if (host === "storage.googleapis.com") {
      return parsed.pathname.startsWith("/fabmaster/") ? trimmed : undefined
    }
    if (!ALLOWED_COPY_IMAGE_HOSTS.has(host)) return undefined
    return trimmed
  } catch {
    return undefined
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
  const items = doc.items.map((item) => {
    const { pulledCopies, ...rest } = item
    if (!pulledCopies?.length) return rest
    return {
      ...rest,
      ...(rest.copySummary ? {} : { copySummary: summarizePulledCopies(pulledCopies) }),
    }
  })
  return {
    token: doc.token,
    title: doc.title,
    game: doc.game,
    ...(isOwner && doc.sourceDeckKey ? { sourceDeckKey: doc.sourceDeckKey } : {}),
    isOwner,
    items,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

function isReplacementOrRenamedCopy(item: PullListItem, copy: PullListPulledCopy): boolean {
  return Boolean(
    copy.replacement || (copy.name && nameSearchKey(copy.name) !== nameSearchKey(item.name)),
  )
}

function applyItemCopySummary(
  doc: { title: string; game: string; sourceDeckKey?: string; sourceDeckVersionId?: string },
  nextItems: PullListItem[],
  index: number,
  copies: readonly PullListPulledCopy[],
): void {
  const { copySummary: _prev, ...rest } = nextItems[index]
  const summary = summarizePulledCopies(copies)
  if (!summary) {
    nextItems[index] = rest
    return
  }
  const withSummary: PullListItem = { ...rest, copySummary: summary }
  nextItems[index] = withSummary
  if (
    pullListPayloadBytes({
      title: doc.title,
      game: doc.game,
      ...(doc.sourceDeckKey ? { sourceDeckKey: doc.sourceDeckKey } : {}),
      ...(doc.sourceDeckVersionId ? { sourceDeckVersionId: doc.sourceDeckVersionId } : {}),
      items: nextItems,
    }) > MAX_PULL_LIST_BYTES
  ) {
    nextItems[index] = rest
  }
}

function normalizePulledCopy(
  raw: PullListPulledCopy,
  parent?: Pick<PullListItem, "name" | "imageUrl" | "smallImageUrl">,
): PullListPulledCopy {
  const id = raw.id.trim()
  if (!id || id.length > MAX_ITEM_ID_LENGTH) {
    throw new ConvexError({ code: "invalid_pull_list_copy", message: "Invalid pulled copy id" })
  }
  const rawName = optionalTrimmed(raw.name, MAX_CARD_NAME_LENGTH)
  const name = rawName && rawName !== parent?.name ? rawName : undefined
  const cardId = optionalTrimmed(raw.cardId, MAX_FIELD_ID_LENGTH)
  const printingId = optionalTrimmed(raw.printingId, MAX_FIELD_ID_LENGTH)
  const setCode = optionalTrimmed(raw.setCode, MAX_SHORT_META_LENGTH)
  const collectorNumber = optionalTrimmed(raw.collectorNumber, MAX_SHORT_META_LENGTH)
  const finish = optionalTrimmed(raw.finish, MAX_SHORT_META_LENGTH)
  const condition = optionalTrimmed(raw.condition, MAX_SHORT_META_LENGTH)
  const language = optionalTrimmed(raw.language, MAX_SHORT_META_LENGTH)
  const rawImageUrl = optionalCopyImageUrl(raw.imageUrl)
  const rawSmallImageUrl = optionalCopyImageUrl(raw.smallImageUrl)
  const imageUrl = rawImageUrl && rawImageUrl !== parent?.imageUrl ? rawImageUrl : undefined
  const smallImageUrl =
    rawSmallImageUrl && rawSmallImageUrl !== parent?.smallImageUrl ? rawSmallImageUrl : undefined
  return {
    id,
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

function rebuildSingletonOfferedItemHeader(
  item: PullListItem,
  soleCopy: PullListPulledCopy,
  quantity: number,
  pulled: number,
): { item: PullListItem; normalizedCopy: PullListPulledCopy } {
  const sameCard = !soleCopy.name || nameSearchKey(soleCopy.name) === nameSearchKey(item.name)
  const samePrinting =
    sameCard &&
    (!soleCopy.printingId || soleCopy.printingId === item.printingId) &&
    (!soleCopy.setCode || soleCopy.setCode === item.setCode) &&
    (!soleCopy.collectorNumber || soleCopy.collectorNumber === item.collectorNumber)
  const confirmedSamePrinting =
    samePrinting &&
    ((Boolean(soleCopy.printingId) && soleCopy.printingId === item.printingId) ||
      (Boolean(soleCopy.setCode) &&
        soleCopy.setCode === item.setCode &&
        Boolean(soleCopy.collectorNumber) &&
        soleCopy.collectorNumber === item.collectorNumber) ||
      (!soleCopy.printingId &&
        !soleCopy.setCode &&
        !soleCopy.collectorNumber &&
        !item.printingId &&
        !item.setCode &&
        !item.collectorNumber))
  const normalizedFlat = normalizePulledCopy({
    ...soleCopy,
    name: soleCopy.name ?? item.name,
    cardId: soleCopy.cardId ?? (confirmedSamePrinting ? item.cardId : undefined),
    imageUrl: soleCopy.imageUrl ?? (samePrinting ? item.imageUrl : undefined),
    smallImageUrl: soleCopy.smallImageUrl ?? (samePrinting ? item.smallImageUrl : undefined),
    replacement: undefined,
  })
  const updatedItemBase: PullListItem = {
    id: item.id,
    name: normalizedFlat.name ?? item.name,
    quantity,
    pulled,
    offered: true,
    ...(normalizedFlat.cardId ? { cardId: normalizedFlat.cardId } : {}),
    ...(normalizedFlat.printingId ? { printingId: normalizedFlat.printingId } : {}),
    ...(normalizedFlat.setCode ? { setCode: normalizedFlat.setCode } : {}),
    ...(normalizedFlat.collectorNumber ? { collectorNumber: normalizedFlat.collectorNumber } : {}),
    ...(normalizedFlat.condition ? { condition: normalizedFlat.condition } : {}),
    ...(normalizedFlat.imageUrl ? { imageUrl: normalizedFlat.imageUrl } : {}),
    ...(normalizedFlat.smallImageUrl ? { smallImageUrl: normalizedFlat.smallImageUrl } : {}),
  }
  const normalizedCopy = normalizePulledCopy(normalizedFlat, updatedItemBase)
  return { item: updatedItemBase, normalizedCopy }
}

function rebuildSingletonOfferedItem(
  item: PullListItem,
  soleCopy: PullListPulledCopy,
  quantity: number,
  pulled: number,
): PullListItem {
  const rebuilt = rebuildSingletonOfferedItemHeader(item, soleCopy, quantity, pulled)
  return { ...rebuilt.item, pulledCopies: [rebuilt.normalizedCopy] }
}

async function trimItemPulledCopies(
  ctx: MutationCtx,
  pullListId: Id<"pullLists">,
  item: PullListItem,
  nextPulled: number,
  nextQuantity = item.quantity,
): Promise<{ item: PullListItem; copies: PullListPulledCopy[] }> {
  const legacyCopies = item.pulledCopies ?? []
  const tableRows = await loadItemCopyRows(ctx, pullListId, item.id)
  const keptLegacy = legacyCopies.slice(0, nextPulled)
  const keptLegacyIds = new Set(keptLegacy.map((copy) => copy.id))
  const uniqueTableRows = tableRows.filter((row) => !keptLegacyIds.has(row.copyId))
  const duplicateTableRows = tableRows.filter((row) => keptLegacyIds.has(row.copyId))
  const remainingTableBudget = Math.max(0, nextPulled - keptLegacy.length)
  const keptTableRows = uniqueTableRows.slice(0, remainingTableBudget)
  const deletedTableRows = [...duplicateTableRows, ...uniqueTableRows.slice(remainingTableBudget)]
  for (const row of deletedTableRows) await ctx.db.delete(row._id)

  if (item.offered && keptLegacy.length + keptTableRows.length === 1) {
    if (keptTableRows.length === 1) {
      const soleRow = keptTableRows[0]
      const rebuilt = rebuildSingletonOfferedItemHeader(
        item,
        toPulledCopy(soleRow),
        nextQuantity,
        nextPulled,
      )
      await ctx.db.replace(soleRow._id, {
        ownerUserId: soleRow.ownerUserId,
        pullListId: soleRow.pullListId,
        itemId: soleRow.itemId,
        copyId: soleRow.copyId,
        createdAt: soleRow.createdAt,
        ...toCopyRowFields(rebuilt.normalizedCopy),
      })
      return { item: rebuilt.item, copies: [rebuilt.normalizedCopy] }
    }
    const rebuilt = rebuildSingletonOfferedItem(item, keptLegacy[0], nextQuantity, nextPulled)
    return { item: rebuilt, copies: rebuilt.pulledCopies ?? [] }
  }

  const { pulledCopies: _prev, ...rest } = item
  const finalItem: PullListItem = {
    ...rest,
    quantity: nextQuantity,
    pulled: nextPulled,
    ...(keptLegacy.length > 0 ? { pulledCopies: keptLegacy } : {}),
  }
  return {
    item: finalItem,
    copies: [...keptLegacy, ...keptTableRows.map(toPulledCopy)],
  }
}

function assertPullListWithinBytes(
  doc: { title: string; game: string; sourceDeckKey?: string; sourceDeckVersionId?: string },
  items: PullListItem[],
) {
  const measure = () =>
    pullListPayloadBytes({
      title: doc.title,
      game: doc.game,
      ...(doc.sourceDeckKey ? { sourceDeckKey: doc.sourceDeckKey } : {}),
      ...(doc.sourceDeckVersionId ? { sourceDeckVersionId: doc.sourceDeckVersionId } : {}),
      items,
    })
  if (measure() <= MAX_PULL_LIST_BYTES) return
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (!items[index].copySummary) continue
    const { copySummary: _removed, ...rest } = items[index]
    items[index] = rest
    if (measure() <= MAX_PULL_LIST_BYTES) return
  }
  throw new ConvexError({
    code: "pull_list_too_large",
    message: "Pull list exceeds the maximum size limit",
  })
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
    sourceDeckVersionId: v.optional(v.id("deckVersions")),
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
    let sourceDeckVersionId: Id<"deckVersions"> | undefined
    if (args.sourceDeckVersionId !== undefined) {
      if (!sourceDeckKey) {
        throw new ConvexError({
          code: "invalid_source_deck_version",
          message: "Deck version requires a source deck",
        })
      }
      const version = await ctx.db.get(args.sourceDeckVersionId)
      const deck =
        version && version.archivedAt === undefined ? await ctx.db.get(version.deckId) : null
      if (
        !version ||
        !deck ||
        deck.ownerUserId !== user._id ||
        deck.archivedAt !== undefined ||
        deck.deckKey !== sourceDeckKey
      ) {
        throw new ConvexError({
          code: "invalid_source_deck_version",
          message: "Deck version not found",
        })
      }
      sourceDeckVersionId = version._id
    }
    const items = normalizeItems(args.items)
    const bytes = pullListPayloadBytes({
      title,
      game: args.game,
      ...(sourceDeckKey ? { sourceDeckKey } : {}),
      ...(sourceDeckVersionId ? { sourceDeckVersionId } : {}),
      items,
    })
    if (bytes > MAX_PULL_LIST_BYTES) {
      throw new ConvexError({
        code: "pull_list_too_large",
        message: "Pull list exceeds the maximum size limit",
      })
    }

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
        if (await deletePullListImportArtifacts(ctx, user._id, oldest.token)) {
          await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListImportHistory, {
            ownerUserId: user._id,
            token: oldest.token,
          })
        }
        if (await deletePullListCopies(ctx, oldest._id)) {
          await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListCopies, {
            pullListId: oldest._id,
          })
        }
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
      ...(sourceDeckVersionId ? { sourceDeckVersionId } : {}),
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
    return { kind: "unavailable" as const }
  },
})

export const itemCopies = query({
  args: { token: v.string(), itemId: v.string() },
  returns: v.array(pullListPulledCopyValidator),
  handler: async (ctx, args) => {
    if (!SHARE_TOKEN.test(args.token)) return []
    const doc = await ctx.db
      .query("pullLists")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique()
    if (!doc) return []
    const item = doc.items.find((entry) => entry.id === args.itemId)
    if (!item || item.pulled === 0) return []
    const rows = await loadItemCopyRows(ctx, doc._id, item.id)
    return mergeLegacyAndTableCopies(item, rows)
  },
})

const pulledCopyPageItemValidator = v.object({
  itemId: v.string(),
  copy: pullListPulledCopyValidator,
})

export const listPulledCopies = query({
  args: {
    token: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(pulledCopyPageItemValidator),
  handler: async (ctx, args) => {
    if (!SHARE_TOKEN.test(args.token)) {
      return { page: [], isDone: true, continueCursor: "" }
    }
    const doc = await ctx.db
      .query("pullLists")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique()
    if (!doc) {
      return { page: [], isDone: true, continueCursor: "" }
    }
    const page = await ctx.db
      .query("pullListCopies")
      .withIndex("by_pullListId", (q) => q.eq("pullListId", doc._id))
      .order("asc")
      .paginate(args.paginationOpts)
    const entries: { itemId: string; copy: PullListPulledCopy }[] = []
    const seen = new Set<string>()
    if (!args.paginationOpts.cursor) {
      for (const item of doc.items) {
        for (const copy of item.pulledCopies ?? []) {
          const key = `${item.id}\u0000${copy.id}`
          if (seen.has(key)) continue
          seen.add(key)
          entries.push({ itemId: item.id, copy })
        }
      }
    }
    for (const row of page.page) {
      const key = `${row.itemId}\u0000${row.copyId}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({ itemId: row.itemId, copy: toPulledCopy(row) })
    }
    return {
      ...page,
      page: entries,
    }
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
    if (item.pulled === args.pulled) {
      return { itemId: item.id, pulled: item.pulled }
    }
    const nextItems = doc.items.slice()
    if (item.offered && args.pulled === 0) {
      const tableRows = await loadItemCopyRows(ctx, doc._id, item.id)
      for (const row of tableRows) await ctx.db.delete(row._id)
      nextItems.splice(index, 1)
    } else {
      const nextQuantity = item.offered ? args.pulled : item.quantity
      const trimmed = await trimItemPulledCopies(ctx, doc._id, item, args.pulled, nextQuantity)
      nextItems[index] = trimmed.item
      assertPullListWithinBytes(doc, nextItems)
      applyItemCopySummary(doc, nextItems, index, trimmed.copies)
    }
    assertPullListWithinBytes(doc, nextItems)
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
      const tableRows = await loadItemCopyRows(ctx, doc._id, item.id)
      for (const row of tableRows) await ctx.db.delete(row._id)
      nextItems.splice(index, 1)
    } else {
      const nextQuantity = item.offered && nextPulled < item.quantity ? nextPulled : item.quantity
      const trimmed = await trimItemPulledCopies(ctx, doc._id, item, nextPulled, nextQuantity)
      nextItems[index] = trimmed.item
      assertPullListWithinBytes(doc, nextItems)
      applyItemCopySummary(doc, nextItems, index, trimmed.copies)
    }
    assertPullListWithinBytes(doc, nextItems)
    await ctx.db.patch(doc._id, {
      items: nextItems,
      updatedAt: Date.now(),
    })
    return { itemId: item.id, pulled: nextPulled }
  },
})

export const recordPulledCopy = mutation({
  args: {
    token: v.string(),
    mode: v.union(v.literal("match"), v.literal("replace"), v.literal("add")),
    itemId: v.string(),
    name: v.optional(v.string()),
    copy: pullListPulledCopyValidator,
  },
  returns: v.object({
    status: v.union(v.literal("recorded"), v.literal("full")),
    itemId: v.string(),
    pulled: v.number(),
  }),
  handler: async (ctx, args) => {
    const doc = await loadEditablePullList(ctx, args.token)
    const itemId = args.itemId.trim()
    if (!itemId || itemId.length > MAX_ITEM_ID_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid item id" })
    }
    const copyId = args.copy.id.trim()
    if (!copyId || copyId.length > MAX_ITEM_ID_LENGTH) {
      throw new ConvexError({ code: "invalid_pull_list_copy", message: "Invalid pulled copy id" })
    }

    const index = doc.items.findIndex((item) => item.id === itemId)
    const nextItems = doc.items.slice()
    const totalPulled = doc.items.reduce((sum, entry) => sum + entry.pulled, 0)
    const now = Date.now()

    const hasCopyAlready = async (item: PullListItem) => {
      if (item.pulledCopies?.some((entry) => entry.id === copyId)) return true
      const row = await ctx.db
        .query("pullListCopies")
        .withIndex("by_pullListId_and_itemId_and_copyId", (q) =>
          q.eq("pullListId", doc._id).eq("itemId", item.id).eq("copyId", copyId),
        )
        .unique()
      return Boolean(row)
    }

    const assertUnderCopyLimit = async () => {
      if (totalPulled < MAX_PULL_LIST_COPIES) return
      const existingCopyRows = await ctx.db
        .query("pullListCopies")
        .withIndex("by_pullListId", (q) => q.eq("pullListId", doc._id))
        .take(MAX_PULL_LIST_COPIES)
      const legacyCopyCount = doc.items.reduce(
        (sum, entry) => sum + (entry.pulledCopies?.length ?? 0),
        0,
      )
      if (existingCopyRows.length + legacyCopyCount >= MAX_PULL_LIST_COPIES) {
        throw new ConvexError({
          code: "pull_list_too_large",
          message: `Pull list cannot exceed ${MAX_PULL_LIST_COPIES} copies`,
        })
      }
    }

    if (args.mode === "add") {
      if (index !== -1) {
        const existing = doc.items[index]
        if (!existing.offered) {
          throw new ConvexError({
            code: "invalid_pull_list_item",
            message: "Cannot add offered copy to a requested item",
          })
        }
        if (await hasCopyAlready(existing)) {
          return { status: "recorded" as const, itemId: existing.id, pulled: existing.pulled }
        }
        if (existing.quantity >= MAX_PULL_LIST_QUANTITY) {
          return { status: "full" as const, itemId: existing.id, pulled: existing.pulled }
        }
        await assertUnderCopyLimit()
        const existingCopies = mergeLegacyAndTableCopies(
          existing,
          await loadItemCopyRows(ctx, doc._id, existing.id),
        )
        const normalizedCopy = normalizePulledCopy(
          { ...args.copy, replacement: undefined },
          existing,
        )
        const nextQuantity = Math.min(MAX_PULL_LIST_QUANTITY, existing.quantity + 1)
        const nextPulled = Math.min(
          nextQuantity,
          Math.max(existing.pulled + 1, existingCopies.length + 1),
        )
        nextItems[index] = {
          ...existing,
          quantity: nextQuantity,
          pulled: nextPulled,
        }
        applyItemCopySummary(doc, nextItems, index, [...existingCopies, normalizedCopy])
        await ctx.db.insert("pullListCopies", {
          ownerUserId: doc.ownerUserId,
          pullListId: doc._id,
          itemId: existing.id,
          copyId: normalizedCopy.id,
          ...toCopyRowFields(normalizedCopy),
          createdAt: now,
        })
        await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
        return { status: "recorded" as const, itemId: existing.id, pulled: nextPulled }
      }

      if (doc.items.length >= MAX_PULL_LIST_ITEMS) {
        throw new ConvexError({
          code: "pull_list_too_large",
          message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
        })
      }
      await assertUnderCopyLimit()
      const name = optionalTrimmed(args.name ?? args.copy.name, MAX_CARD_NAME_LENGTH)
      if (!name) {
        throw new ConvexError({ code: "invalid_pull_list_item", message: "Invalid card name" })
      }
      const rawCopy = normalizePulledCopy({ ...args.copy, name, replacement: undefined })
      const newItemBase: PullListItem = {
        id: itemId,
        name,
        quantity: 1,
        pulled: 1,
        offered: true,
        ...(rawCopy.cardId ? { cardId: rawCopy.cardId } : {}),
        ...(rawCopy.printingId ? { printingId: rawCopy.printingId } : {}),
        ...(rawCopy.setCode ? { setCode: rawCopy.setCode } : {}),
        ...(rawCopy.collectorNumber ? { collectorNumber: rawCopy.collectorNumber } : {}),
        ...(rawCopy.condition ? { condition: rawCopy.condition } : {}),
        ...(rawCopy.imageUrl ? { imageUrl: rawCopy.imageUrl } : {}),
        ...(rawCopy.smallImageUrl ? { smallImageUrl: rawCopy.smallImageUrl } : {}),
      }
      const normalizedCopy = normalizePulledCopy(
        { ...args.copy, name, replacement: undefined },
        newItemBase,
      )
      nextItems.push(newItemBase)
      assertPullListWithinBytes(doc, nextItems)
      applyItemCopySummary(doc, nextItems, nextItems.length - 1, [normalizedCopy])
      await ctx.db.insert("pullListCopies", {
        ownerUserId: doc.ownerUserId,
        pullListId: doc._id,
        itemId,
        copyId: normalizedCopy.id,
        ...toCopyRowFields(normalizedCopy),
        createdAt: now,
      })
      await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
      return { status: "recorded" as const, itemId, pulled: 1 }
    }

    if (index === -1) {
      throw new ConvexError({
        code: "pull_list_item_not_found",
        message: "Card not found on this pull list",
      })
    }
    const item = doc.items[index]
    if (await hasCopyAlready(item)) {
      return { status: "recorded" as const, itemId: item.id, pulled: item.pulled }
    }
    if (item.pulled >= item.quantity) {
      return { status: "full" as const, itemId: item.id, pulled: item.pulled }
    }
    await assertUnderCopyLimit()
    const existingCopies = mergeLegacyAndTableCopies(
      item,
      await loadItemCopyRows(ctx, doc._id, item.id),
    )
    const normalizedCopy = normalizePulledCopy(
      {
        ...args.copy,
        ...(args.mode === "replace" ? { replacement: true } : {}),
      },
      item,
    )
    const nextPulled = Math.min(item.quantity, Math.max(item.pulled + 1, existingCopies.length + 1))
    nextItems[index] = {
      ...item,
      pulled: nextPulled,
    }
    applyItemCopySummary(doc, nextItems, index, [...existingCopies, normalizedCopy])
    await ctx.db.insert("pullListCopies", {
      ownerUserId: doc.ownerUserId,
      pullListId: doc._id,
      itemId: item.id,
      copyId: normalizedCopy.id,
      ...toCopyRowFields(normalizedCopy),
      createdAt: now,
    })
    await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
    return { status: "recorded" as const, itemId: item.id, pulled: nextPulled }
  },
})

export const updatePulledCopy = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    copyId: v.string(),
    patch: pullListPulledCopyValidator.omit("id"),
  },
  returns: v.object({ updated: v.boolean() }),
  handler: async (ctx, args) => {
    const doc = await loadEditablePullList(ctx, args.token)
    const index = doc.items.findIndex((item) => item.id === args.itemId)
    if (index === -1) return { updated: false }
    const item = doc.items[index]
    const copyRow = await ctx.db
      .query("pullListCopies")
      .withIndex("by_pullListId_and_itemId_and_copyId", (q) =>
        q.eq("pullListId", doc._id).eq("itemId", args.itemId).eq("copyId", args.copyId),
      )
      .unique()
    const legacyCopies = item.pulledCopies
    const legacyIndex = legacyCopies
      ? legacyCopies.findIndex((entry) => entry.id === args.copyId)
      : -1
    if (!copyRow && legacyIndex === -1) return { updated: false }

    const existingCopy = copyRow ? toPulledCopy(copyRow) : legacyCopies![legacyIndex]
    const nameChanged = Boolean(
      args.patch.name &&
      nameSearchKey(args.patch.name) !== nameSearchKey(existingCopy.name ?? item.name),
    )
    const cardIdChanged = Boolean(args.patch.cardId && args.patch.cardId !== existingCopy.cardId)
    const identityChanged = nameChanged || cardIdChanged
    const printingIdChanged = Boolean(
      args.patch.printingId && args.patch.printingId !== existingCopy.printingId,
    )
    const setCodeChanged = Boolean(
      args.patch.setCode && args.patch.setCode !== existingCopy.setCode,
    )
    const collectorNumberChanged = Boolean(
      args.patch.collectorNumber && args.patch.collectorNumber !== existingCopy.collectorNumber,
    )
    const setOrCollectorChanged = setCodeChanged || collectorNumberChanged
    const nextName = args.patch.name ?? existingCopy.name
    const nextCardId = args.patch.cardId ?? (nameChanged ? undefined : existingCopy.cardId)
    const nextPrintingId =
      args.patch.printingId ??
      (identityChanged || setOrCollectorChanged ? undefined : existingCopy.printingId)
    const nextSetCode =
      args.patch.setCode ??
      (identityChanged || printingIdChanged ? undefined : existingCopy.setCode)
    const nextCollectorNumber =
      args.patch.collectorNumber ??
      (identityChanged || printingIdChanged || setCodeChanged
        ? undefined
        : existingCopy.collectorNumber)
    const sameParentPrinting =
      (!nextName || nameSearchKey(nextName) === nameSearchKey(item.name)) &&
      (!cardIdChanged || (item.cardId !== undefined && nextCardId === item.cardId)) &&
      (!nextCardId || !item.cardId || nextCardId === item.cardId) &&
      (!nextPrintingId || nextPrintingId === item.printingId) &&
      (!nextSetCode || nextSetCode === item.setCode) &&
      (!nextCollectorNumber || nextCollectorNumber === item.collectorNumber)
    const printingChanged = Boolean(identityChanged || printingIdChanged || setOrCollectorChanged)
    const mergedRaw: PullListPulledCopy = {
      id: existingCopy.id,
      name: nextName,
      cardId: nextCardId,
      printingId: nextPrintingId,
      setCode: nextSetCode,
      collectorNumber: nextCollectorNumber,
      finish: args.patch.finish ?? existingCopy.finish,
      condition: args.patch.condition ?? existingCopy.condition,
      language: args.patch.language ?? existingCopy.language,
      imageUrl:
        args.patch.imageUrl ??
        (printingChanged ? undefined : existingCopy.imageUrl) ??
        (item.offered && sameParentPrinting ? item.imageUrl : undefined),
      smallImageUrl:
        args.patch.smallImageUrl ??
        (printingChanged ? undefined : existingCopy.smallImageUrl) ??
        (item.offered && sameParentPrinting ? item.smallImageUrl : undefined),
      replacement:
        args.patch.replacement !== undefined ? args.patch.replacement : existingCopy.replacement,
    }

    const now = Date.now()
    const itemTableRows = await loadItemCopyRows(ctx, doc._id, item.id)
    const allCurrentCopies = mergeLegacyAndTableCopies(item, itemTableRows)
    const totalCopies = allCurrentCopies.length

    if (item.offered && totalCopies === 1) {
      const rebuilt = rebuildSingletonOfferedItemHeader(item, mergedRaw, item.quantity, item.pulled)
      const nextItems = doc.items.slice()
      if (copyRow) {
        nextItems[index] = rebuilt.item
        assertPullListWithinBytes(doc, nextItems)
        applyItemCopySummary(doc, nextItems, index, [rebuilt.normalizedCopy])
        await ctx.db.replace(copyRow._id, {
          ownerUserId: copyRow.ownerUserId,
          pullListId: copyRow.pullListId,
          itemId: copyRow.itemId,
          copyId: copyRow.copyId,
          createdAt: copyRow.createdAt,
          ...toCopyRowFields(rebuilt.normalizedCopy),
        })
        await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
      } else {
        nextItems[index] = { ...rebuilt.item, pulledCopies: [rebuilt.normalizedCopy] }
        assertPullListWithinBytes(doc, nextItems)
        applyItemCopySummary(doc, nextItems, index, [rebuilt.normalizedCopy])
        await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
      }
      return { updated: true }
    }

    const normalizedCopy = normalizePulledCopy(mergedRaw, item)
    const nextAllCopies = allCurrentCopies.map((entry) =>
      entry.id === normalizedCopy.id ? normalizedCopy : entry,
    )
    const nextItems = doc.items.slice()
    if (copyRow) {
      await ctx.db.replace(copyRow._id, {
        ownerUserId: copyRow.ownerUserId,
        pullListId: copyRow.pullListId,
        itemId: copyRow.itemId,
        copyId: copyRow.copyId,
        createdAt: copyRow.createdAt,
        ...toCopyRowFields(normalizedCopy),
      })
      applyItemCopySummary(doc, nextItems, index, nextAllCopies)
      await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
      return { updated: true }
    }

    const nextLegacyCopies = legacyCopies!.slice()
    nextLegacyCopies[legacyIndex] = normalizedCopy
    nextItems[index] = { ...item, pulledCopies: nextLegacyCopies }
    assertPullListWithinBytes(doc, nextItems)
    applyItemCopySummary(doc, nextItems, index, nextAllCopies)
    await ctx.db.patch(doc._id, { items: nextItems, updatedAt: now })
    return { updated: true }
  },
})

export const removePulledCopy = mutation({
  args: {
    token: v.string(),
    itemId: v.string(),
    copyId: v.string(),
  },
  returns: v.object({
    removed: v.boolean(),
    pulled: v.number(),
  }),
  handler: async (ctx, args) => {
    const doc = await loadEditablePullList(ctx, args.token)
    const index = doc.items.findIndex((item) => item.id === args.itemId)
    if (index === -1) return { removed: false, pulled: 0 }
    const item = doc.items[index]
    const copyRow = await ctx.db
      .query("pullListCopies")
      .withIndex("by_pullListId_and_itemId_and_copyId", (q) =>
        q.eq("pullListId", doc._id).eq("itemId", args.itemId).eq("copyId", args.copyId),
      )
      .unique()
    const legacyCopies = item.pulledCopies
    const legacyIndex = legacyCopies
      ? legacyCopies.findIndex((entry) => entry.id === args.copyId)
      : -1
    if (!copyRow && legacyIndex === -1) return { removed: false, pulled: item.pulled }

    if (copyRow) await ctx.db.delete(copyRow._id)
    const nextLegacyCopies = legacyCopies ? legacyCopies.slice() : []
    if (legacyIndex !== -1) nextLegacyCopies.splice(legacyIndex, 1)

    const nextPulled = Math.max(0, item.pulled - 1)
    const nextItems = doc.items.slice()
    if (item.offered) {
      const nextQuantity = Math.max(0, item.quantity - 1)
      if (nextQuantity === 0 || nextPulled === 0) {
        const remainingRows = await loadItemCopyRows(ctx, doc._id, item.id)
        for (const row of remainingRows) {
          if (!copyRow || row._id !== copyRow._id) await ctx.db.delete(row._id)
        }
        nextItems.splice(index, 1)
      } else {
        const remainingTableRows = (await loadItemCopyRows(ctx, doc._id, item.id)).filter(
          (row) => !copyRow || row._id !== copyRow._id,
        )
        const nextItemDraft: PullListItem = {
          ...item,
          ...(nextLegacyCopies.length > 0
            ? { pulledCopies: nextLegacyCopies }
            : { pulledCopies: undefined }),
        }
        const remainingCopies = mergeLegacyAndTableCopies(nextItemDraft, remainingTableRows)
        if (remainingCopies.length === 1) {
          if (nextLegacyCopies.length === 0 && remainingTableRows.length === 1) {
            const soleRow = remainingTableRows[0]
            const rebuilt = rebuildSingletonOfferedItemHeader(
              item,
              toPulledCopy(soleRow),
              nextQuantity,
              Math.min(nextPulled, nextQuantity),
            )
            await ctx.db.replace(soleRow._id, {
              ownerUserId: soleRow.ownerUserId,
              pullListId: soleRow.pullListId,
              itemId: soleRow.itemId,
              copyId: soleRow.copyId,
              createdAt: soleRow.createdAt,
              ...toCopyRowFields(rebuilt.normalizedCopy),
            })
            nextItems[index] = rebuilt.item
            assertPullListWithinBytes(doc, nextItems)
            applyItemCopySummary(doc, nextItems, index, [rebuilt.normalizedCopy])
          } else {
            const rebuilt = rebuildSingletonOfferedItem(
              item,
              remainingCopies[0],
              nextQuantity,
              Math.min(nextPulled, nextQuantity),
            )
            nextItems[index] = rebuilt
            assertPullListWithinBytes(doc, nextItems)
            applyItemCopySummary(doc, nextItems, index, rebuilt.pulledCopies ?? [])
          }
        } else {
          const { pulledCopies: _prev, ...rest } = item
          nextItems[index] = {
            ...rest,
            quantity: nextQuantity,
            pulled: Math.min(nextPulled, nextQuantity),
            ...(nextLegacyCopies.length > 0 ? { pulledCopies: nextLegacyCopies } : {}),
          }
          assertPullListWithinBytes(doc, nextItems)
          applyItemCopySummary(doc, nextItems, index, remainingCopies)
        }
      }
    } else {
      const remainingTableRows = (await loadItemCopyRows(ctx, doc._id, item.id)).filter(
        (row) => !copyRow || row._id !== copyRow._id,
      )
      const { pulledCopies: _prev, ...rest } = item
      nextItems[index] = {
        ...rest,
        pulled: nextPulled,
        ...(nextLegacyCopies.length > 0 ? { pulledCopies: nextLegacyCopies } : {}),
      }
      assertPullListWithinBytes(doc, nextItems)
      applyItemCopySummary(
        doc,
        nextItems,
        index,
        mergeLegacyAndTableCopies(nextItems[index], remainingTableRows),
      )
    }
    assertPullListWithinBytes(doc, nextItems)
    await ctx.db.patch(doc._id, { items: nextItems, updatedAt: Date.now() })
    return { removed: true, pulled: nextPulled }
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
    if (await deletePullListImportArtifacts(ctx, user._id, args.token)) {
      await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListImportHistory, {
        ownerUserId: user._id,
        token: args.token,
      })
    }
    if (await deletePullListCopies(ctx, doc._id)) {
      await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListCopies, {
        pullListId: doc._id,
      })
    }
    await ctx.db.delete(doc._id)
    return null
  },
})

export const cleanupPullListCopies = internalMutation({
  args: {
    pullListId: v.id("pullLists"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await deletePullListCopies(ctx, args.pullListId)) {
      await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListCopies, args)
    }
    return null
  },
})

export const cleanupPullListImportHistory = internalMutation({
  args: {
    ownerUserId: v.id("users"),
    token: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await deletePullListImportArtifacts(ctx, args.ownerUserId, args.token)) {
      await ctx.scheduler.runAfter(0, internal.pullLists.cleanupPullListImportHistory, args)
    }
    return null
  },
})

export const myImportState = query({
  args: { token: v.string() },
  returns: v.object({
    imported: v.array(pullListImportQuantityValidator),
    unimportedCount: v.optional(v.number()),
  }),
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
    const [doc, pullList] = await Promise.all([
      ctx.db
        .query("pullListImports")
        .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
        .unique(),
      ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", args.token))
        .unique(),
    ])
    const isOwner = Boolean(pullList && pullList.ownerUserId === user._id)
    if (!doc) {
      const unimportedCount = isOwner
        ? pullList!.items.reduce((sum, item) => sum + item.pulled, 0)
        : 0
      return {
        imported: [] as PullListImportQuantity[],
        ...(unimportedCount > 0 ? { unimportedCount } : {}),
      }
    }
    const relevantItemIds = new Set<string>([
      ...doc.imported.map((entry) => entry.itemId),
      ...(isOwner ? pullList!.items.filter((item) => item.pulled > 0).map((item) => item.id) : []),
    ])
    const [serverItems, importedIndex] = await Promise.all([
      pullList
        ? loadSpecificPullListItemsWithCopies(ctx, pullList, relevantItemIds)
        : Promise.resolve(new Map<string, PullListItem>()),
      loadTokenImportedCopyMap(ctx, user._id, args.token),
    ])
    const imported = await hydrateImportedState(
      ctx,
      user._id,
      args.token,
      doc.imported,
      serverItems,
      undefined,
      importedIndex,
    )
    let unimportedCount = 0
    if (isOwner) {
      const importedByItem = new Map(imported.map((entry) => [entry.itemId, entry]))
      for (const baseItem of pullList!.items) {
        if (baseItem.pulled <= 0) continue
        const serverItem = serverItems.get(baseItem.id) ?? baseItem
        const entry = importedByItem.get(baseItem.id)
        const importedCount = entry?.quantity ?? 0
        const knownCopyIds = entry
          ? entry.copyTracked
            ? new Set(entry.copyIds ?? [])
            : undefined
          : await knownLiveImportedCopyIds(ctx, user._id, args.token, serverItem, importedIndex)
        const plan = planPullListItemImport({
          item: serverItem,
          upToPulled: serverItem.pulled,
          importedCount,
          knownCopyIds: knownCopyIds ?? (importedCount === 0 ? new Set() : undefined),
        })
        unimportedCount += plan.delta
      }
    }
    return {
      imported,
      ...(unimportedCount > 0 ? { unimportedCount } : {}),
    }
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
    supportsCopyGrants: v.optional(v.boolean()),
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

    const [existing, existingReceipt] = await Promise.all([
      ctx.db
        .query("pullListImports")
        .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
        .unique(),
      ctx.db
        .query("pullListImportReceipts")
        .withIndex("by_ownerUserId_and_token_and_operationId", (q) =>
          q.eq("ownerUserId", user._id).eq("token", args.token).eq("operationId", operationId),
        )
        .unique(),
    ])

    const legacyReplay = existing?.recentOps.find((op) => op.operationId === operationId)
    if (existingReceipt || legacyReplay) {
      const pullList = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", args.token))
        .unique()
      const importedItemIds = new Set((existing?.imported ?? []).map((entry) => entry.itemId))
      const serverItems = pullList
        ? await loadSpecificPullListItemsWithCopies(ctx, pullList, importedItemIds)
        : new Map<string, PullListItem>()
      const [granted, imported] = await Promise.all([
        existingReceipt
          ? loadReceiptGranted(ctx, existingReceipt)
          : Promise.resolve(legacyReplay!.granted),
        existing
          ? hydrateImportedState(ctx, user._id, args.token, existing.imported, serverItems)
          : Promise.resolve([] as PullListImportQuantity[]),
      ])
      return {
        operationId,
        granted,
        imported,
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

    const currentLegacyOps = existing?.recentOps ?? []
    const pendingReceipts = await ctx.db
      .query("pullListImportReceipts")
      .withIndex("by_ownerUserId_and_token", (q) =>
        q.eq("ownerUserId", user._id).eq("token", args.token),
      )
      .take(MAX_RECENT_IMPORT_OPS)
    if (pendingReceipts.length + currentLegacyOps.length >= MAX_RECENT_IMPORT_OPS) {
      throw new ConvexError({
        code: "pull_list_too_many_pending_imports",
        message: "Too many pending imports; finish syncing before importing again",
      })
    }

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

    const relevantItemIds = new Set<string>([
      ...requestedUpTo.keys(),
      ...(existing?.imported ?? []).map((entry) => entry.itemId),
    ])
    const [serverItems, importedIndex] = await Promise.all([
      loadSpecificPullListItemsWithCopies(ctx, pullList, relevantItemIds),
      loadTokenImportedCopyMap(ctx, user._id, args.token),
    ])
    const importedByItem = new Map(
      (existing?.imported ?? []).map((entry) => [
        entry.itemId,
        {
          quantity: entry.quantity,
          copyTracked: Boolean(entry.copyTracked || entry.copyIds !== undefined),
          legacyCopyIds: entry.copyIds,
        },
      ]),
    )

    const supportsCopyGrants = args.supportsCopyGrants === true
    const now = Date.now()
    const granted: PullListImportQuantity[] = []
    const liveImportedByItem = new Map<string, Set<string>>()
    for (const [itemId, upToPulled] of requestedUpTo) {
      const serverItem = serverItems.get(itemId)
      if (!serverItem) continue
      const currentEntry = importedByItem.get(itemId)
      const currentImported = currentEntry?.quantity ?? 0
      const liveImportedCopyIds = await knownLiveImportedCopyIds(
        ctx,
        user._id,
        args.token,
        serverItem,
        importedIndex,
        currentEntry?.legacyCopyIds,
      )
      const isCopyTracked =
        Boolean(currentEntry?.copyTracked) || liveImportedCopyIds.size > 0 || currentImported === 0
      const allCopies = serverItem.pulledCopies ?? []
      const compatibleCopies = supportsCopyGrants
        ? allCopies
        : allCopies.filter((copy) => !isReplacementOrRenamedCopy(serverItem, copy))
      const filteredOutCount = allCopies.length - compatibleCopies.length
      let planItem = serverItem
      let planUpToPulled = upToPulled
      let planImportedCount = currentImported
      let planKnownCopyIds: ReadonlySet<string> | undefined = isCopyTracked
        ? liveImportedCopyIds
        : undefined
      if (filteredOutCount > 0) {
        const manualCount = Math.max(0, serverItem.pulled - allCopies.length)
        const compatiblePulled = manualCount + compatibleCopies.length
        const compatibleIdSet = new Set(compatibleCopies.map((copy) => copy.id))
        let importedExcludedCount = 0
        const filteredKnown = new Set<string>()
        for (const copyId of liveImportedCopyIds) {
          if (compatibleIdSet.has(copyId)) filteredKnown.add(copyId)
          else importedExcludedCount += 1
        }
        planItem = {
          ...serverItem,
          pulled: compatiblePulled,
          pulledCopies: compatibleCopies,
        }
        planUpToPulled = Math.min(upToPulled, compatiblePulled)
        planImportedCount = Math.max(0, currentImported - importedExcludedCount)
        planKnownCopyIds = isCopyTracked ? filteredKnown : undefined
      }
      const plan = planPullListItemImport({
        item: planItem,
        upToPulled: planUpToPulled,
        importedCount: planImportedCount,
        knownCopyIds: planKnownCopyIds,
      })
      if (plan.delta > 0) {
        const grantedCopies = plan.copies.map((copy) => ({
          ...copy,
          name: copy.name ?? serverItem.name,
        }))
        const grantedCopyIds = grantedCopies.map((copy) => copy.id)
        const copyIdsToRecord = [
          ...(currentEntry?.legacyCopyIds ?? []),
          ...plan.inferredLegacyCopyIds,
          ...grantedCopyIds,
        ]
        if (copyIdsToRecord.length > 0) {
          await recordImportedCopyIds(
            ctx,
            user._id,
            args.token,
            itemId,
            copyIdsToRecord,
            now,
            importedIndex,
            new Set(grantedCopyIds),
          )
        }
        const nextLiveCopyIds = new Set(liveImportedCopyIds)
        for (const copyId of [...plan.inferredLegacyCopyIds, ...grantedCopyIds]) {
          nextLiveCopyIds.add(copyId)
        }
        liveImportedByItem.set(itemId, nextLiveCopyIds)
        importedByItem.set(itemId, {
          quantity: currentImported + plan.delta,
          copyTracked: true,
          legacyCopyIds: undefined,
        })
        granted.push({
          itemId,
          quantity: plan.delta,
          ...(grantedCopyIds.length > 0 ? { copyIds: grantedCopyIds, copies: grantedCopies } : {}),
        })
      } else {
        liveImportedByItem.set(itemId, liveImportedCopyIds)
      }
    }

    const storedImported: PullListImportQuantity[] = []
    for (const [itemId, entry] of importedByItem.entries()) {
      if (entry.quantity <= 0) continue
      if (entry.legacyCopyIds && entry.legacyCopyIds.length > 0) {
        await recordImportedCopyIds(
          ctx,
          user._id,
          args.token,
          itemId,
          entry.legacyCopyIds,
          now,
          importedIndex,
        )
      }
      if (!serverItems.has(itemId)) continue
      storedImported.push({
        itemId,
        quantity: entry.quantity,
        ...(entry.copyTracked ? { copyTracked: true } : {}),
      })
    }

    if (existing) {
      await ctx.db.patch(existing._id, {
        imported: storedImported,
        recentOps: currentLegacyOps,
        updatedAt: now,
      })
    } else {
      await ctx.db.insert("pullListImports", {
        ownerUserId: user._id,
        token: args.token,
        imported: storedImported,
        recentOps: [],
        updatedAt: now,
      })
    }
    const receiptChunks = splitGrantedIntoReceiptChunks(granted)
    if (receiptChunks.length > 0) {
      await ctx.db.insert("pullListImportReceipts", {
        ownerUserId: user._id,
        token: args.token,
        operationId,
        granted: [],
        chunked: true,
        createdAt: now,
      })
      for (let chunkIndex = 0; chunkIndex < receiptChunks.length; chunkIndex += 1) {
        await ctx.db.insert("pullListImportReceiptChunks", {
          ownerUserId: user._id,
          token: args.token,
          operationId,
          chunkIndex,
          granted: receiptChunks[chunkIndex],
          createdAt: now,
        })
      }
    } else {
      await ctx.db.insert("pullListImportReceipts", {
        ownerUserId: user._id,
        token: args.token,
        operationId,
        granted,
        createdAt: now,
      })
    }

    const imported = await hydrateImportedState(
      ctx,
      user._id,
      args.token,
      storedImported,
      serverItems,
      liveImportedByItem,
      importedIndex,
    )
    return {
      operationId,
      granted,
      imported,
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
    const receipt = await ctx.db
      .query("pullListImportReceipts")
      .withIndex("by_ownerUserId_and_token_and_operationId", (q) =>
        q.eq("ownerUserId", user._id).eq("token", args.token).eq("operationId", operationId),
      )
      .unique()
    if (receipt) await ctx.db.delete(receipt._id)
    const receiptChunks = await ctx.db
      .query("pullListImportReceiptChunks")
      .withIndex("by_ownerUserId_and_token_and_operationId_and_chunkIndex", (q) =>
        q.eq("ownerUserId", user._id).eq("token", args.token).eq("operationId", operationId),
      )
      .take(MAX_RECEIPT_CHUNKS)
    for (const chunk of receiptChunks) await ctx.db.delete(chunk._id)

    const existing = await ctx.db
      .query("pullListImports")
      .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
      .unique()
    if (!existing) return null
    const nextRecentOps = existing.recentOps.filter((op) => op.operationId !== operationId)
    const currentDeckOps = existing.appliedDeckOps ?? []
    const nextDeckOps = currentDeckOps.filter((op) => op.operationId !== operationId)
    if (
      nextRecentOps.length === existing.recentOps.length &&
      nextDeckOps.length === currentDeckOps.length
    ) {
      return null
    }
    await ctx.db.patch(existing._id, {
      recentOps: nextRecentOps,
      ...(existing.appliedDeckOps !== undefined ? { appliedDeckOps: nextDeckOps } : {}),
      updatedAt: Date.now(),
    })
    return null
  },
})

const pullListDeckChangeValidator = v.object({
  kind: v.union(v.literal("add"), v.literal("replace")),
  name: v.string(),
  quantity: v.number(),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  replacedName: v.optional(v.string()),
  replacedCardId: v.optional(v.string()),
  replacedPrintingId: v.optional(v.string()),
})

export const applyDeckListUpdates = mutation({
  args: {
    token: v.string(),
    operationId: v.optional(v.string()),
    changes: v.array(pullListDeckChangeValidator),
  },
  returns: v.object({
    status: v.union(v.literal("updated"), v.literal("not_found")),
    appliedCount: v.number(),
    skippedCount: v.number(),
    skippedIndexes: v.optional(v.array(v.number())),
  }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    if (!SHARE_TOKEN.test(args.token)) {
      throw new ConvexError({
        code: "pull_list_not_found",
        message: "This pull list is no longer available",
      })
    }
    const operationId = args.operationId?.trim()
    if (
      args.operationId !== undefined &&
      (!operationId || operationId.length > MAX_IMPORT_OPERATION_ID_LENGTH)
    ) {
      throw new ConvexError({
        code: "invalid_operation_id",
        message: "Invalid import operation id",
      })
    }
    if (args.changes.length > MAX_PULL_LIST_ITEMS) {
      throw new ConvexError({
        code: "pull_list_too_large",
        message: `Pull list cannot exceed ${MAX_PULL_LIST_ITEMS} items`,
      })
    }

    const existingImport = operationId
      ? await ctx.db
          .query("pullListImports")
          .withIndex("by_owner_token", (q) => q.eq("ownerUserId", user._id).eq("token", args.token))
          .unique()
      : null
    const replay = operationId
      ? existingImport?.appliedDeckOps?.find((op) => op.operationId === operationId)
      : undefined
    if (replay) {
      return {
        status: replay.status,
        appliedCount: replay.appliedCount,
        skippedCount: replay.skippedCount,
        ...(replay.skippedIndexes?.length ? { skippedIndexes: replay.skippedIndexes } : {}),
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
        message: "Only the pull list owner can update this deck",
      })
    }

    const currentDeckOps = existingImport?.appliedDeckOps ?? []
    if (operationId && currentDeckOps.length >= MAX_RECENT_IMPORT_OPS) {
      throw new ConvexError({
        code: "pull_list_too_many_pending_imports",
        message: "Too many pending imports; finish syncing before importing again",
      })
    }

    const recordDeckOp = async (result: {
      status: "updated" | "not_found"
      appliedCount: number
      skippedCount: number
      skippedIndexes?: number[]
    }) => {
      const normalizedResult = {
        status: result.status,
        appliedCount: result.appliedCount,
        skippedCount: result.skippedCount,
        ...(result.skippedIndexes?.length ? { skippedIndexes: result.skippedIndexes } : {}),
      }
      if (!operationId || normalizedResult.status !== "updated") return normalizedResult
      const now = Date.now()
      const nextDeckOps = [
        ...currentDeckOps.filter((op) => op.operationId !== operationId),
        { operationId, ...normalizedResult },
      ]
      if (existingImport) {
        await ctx.db.patch(existingImport._id, {
          appliedDeckOps: nextDeckOps,
          updatedAt: now,
        })
      } else {
        await ctx.db.insert("pullListImports", {
          ownerUserId: user._id,
          token: args.token,
          imported: [],
          recentOps: [],
          appliedDeckOps: nextDeckOps,
          updatedAt: now,
        })
      }
      return normalizedResult
    }

    if (args.changes.length === 0) {
      return recordDeckOp({ status: "updated", appliedCount: 0, skippedCount: 0 })
    }
    if (!pullList.sourceDeckKey) {
      return recordDeckOp({
        status: "not_found",
        appliedCount: 0,
        skippedCount: args.changes.length,
      })
    }

    const candidateDecks = await ctx.db
      .query("decks")
      .withIndex("by_owner_and_deck_key", (q) =>
        q.eq("ownerUserId", user._id).eq("deckKey", pullList.sourceDeckKey!),
      )
      .take(10)
    const deck = candidateDecks.find((candidate) => candidate.archivedAt === undefined)
    if (!deck) {
      return recordDeckOp({
        status: "not_found",
        appliedCount: 0,
        skippedCount: args.changes.length,
      })
    }

    const game = deck.game ?? DEFAULT_DECK_GAME
    let targetVersion: Doc<"deckVersions"> | undefined
    if (pullList.sourceDeckVersionId) {
      const bound = await ctx.db.get(pullList.sourceDeckVersionId)
      if (!bound || bound.deckId !== deck._id || bound.archivedAt !== undefined) {
        return recordDeckOp({
          status: "not_found",
          appliedCount: 0,
          skippedCount: args.changes.length,
        })
      }
      targetVersion = bound
    } else {
      const versions = (
        await ctx.db
          .query("deckVersions")
          .withIndex("by_deck_and_archived_at", (q) =>
            q.eq("deckId", deck._id).eq("archivedAt", undefined),
          )
          .take(MAX_DECK_VERSIONS * 4)
      ).sort((left, right) => left.versionNumber - right.versionNumber)
      targetVersion = versions[versions.length - 1]
    }
    const existingRows = targetVersion
      ? await ctx.db
          .query("deckCards")
          .withIndex("by_deck_version", (q) => q.eq("deckVersionId", targetVersion._id))
          .take(MAX_DECK_CARDS + 1)
      : []

    type MutableDeckCard = Parameters<typeof saveVersionCards>[3][number]

    const nextCards: MutableDeckCard[] = existingRows
      .slice(0, MAX_DECK_CARDS)
      .map(({ _id: _, _creationTime: __, deckVersionId: ___, ...card }) => ({ ...card }))

    let appliedCount = 0
    let skippedCount = 0
    const skippedIndexes: number[] = []

    const findMatchingCardIndex = (
      section: string,
      entry: { name: string; cardId?: string; printingId?: string },
      cutByIdx?: ReadonlyMap<number, number>,
    ) => {
      const targetPrinting = entry.printingId
      const targetCard = entry.cardId
      const targetKey = nameSearchKey(entry.name)
      return nextCards.findIndex((row, idx) => {
        if (cutByIdx && row.quantity - (cutByIdx.get(idx) ?? 0) <= 0) return false
        const rowSection = row.section ?? row.board ?? "main"
        if (rowSection !== section) return false
        const rowPrinting = row.printingId ?? row.scryfallId
        if (targetPrinting || rowPrinting) {
          return Boolean(targetPrinting && rowPrinting && rowPrinting === targetPrinting)
        }
        const rowCard = row.cardId ?? row.oracleId
        if (targetCard || rowCard) {
          return Boolean(targetCard && rowCard && rowCard === targetCard)
        }
        return nameSearchKey(row.name) === targetKey
      })
    }

    const upsertCard = (
      section: string,
      board: "main" | "sideboard" | "commander" | undefined,
      entry: {
        name: string
        quantity: number
        cardId?: string
        printingId?: string
        imageUrl?: string
        smallImageUrl?: string
      },
    ) => {
      const matchIndex = findMatchingCardIndex(section, entry)
      if (matchIndex !== -1) {
        const existing = nextCards[matchIndex]
        nextCards[matchIndex] = {
          ...existing,
          quantity: Math.min(999, existing.quantity + entry.quantity),
        }
        return
      }
      const isMtg = game === DEFAULT_DECK_GAME
      nextCards.push({
        game,
        ...(entry.cardId ? { cardId: entry.cardId } : {}),
        ...(entry.printingId
          ? { printingId: entry.printingId, providerCardId: entry.printingId }
          : {}),
        ...(isMtg && entry.cardId ? { oracleId: entry.cardId } : {}),
        ...(isMtg && entry.printingId ? { scryfallId: entry.printingId } : {}),
        section,
        ...(board
          ? { board }
          : section === "sideboard"
            ? { board: "sideboard" }
            : { board: "main" }),
        name: entry.name,
        ...(entry.imageUrl ? { imageUrl: entry.imageUrl } : {}),
        ...(entry.smallImageUrl ? { smallImageUrl: entry.smallImageUrl } : {}),
        quantity: Math.min(999, entry.quantity),
      })
    }

    for (let changeIndex = 0; changeIndex < args.changes.length; changeIndex += 1) {
      const raw = args.changes[changeIndex]
      const name = optionalTrimmed(raw.name, MAX_CARD_NAME_LENGTH)
      const quantity = Math.floor(raw.quantity)
      const cardId = optionalTrimmed(raw.cardId, MAX_FIELD_ID_LENGTH)
      const printingId = optionalTrimmed(raw.printingId, MAX_FIELD_ID_LENGTH)
      const imageUrl = optionalHttpsUrl(raw.imageUrl)
      const smallImageUrl = optionalHttpsUrl(raw.smallImageUrl)
      if (!name || !Number.isInteger(quantity) || quantity < 1) {
        skippedCount += 1
        skippedIndexes.push(changeIndex)
        continue
      }
      if (!hasValidPullListDeckChangeIds(game, { cardId, printingId })) {
        skippedCount += 1
        skippedIndexes.push(changeIndex)
        continue
      }

      if (raw.kind === "replace") {
        const replacedPrinting = optionalTrimmed(raw.replacedPrintingId, MAX_FIELD_ID_LENGTH)
        const replacedCard = optionalTrimmed(raw.replacedCardId, MAX_FIELD_ID_LENGTH)
        const replacedKey = raw.replacedName ? nameSearchKey(raw.replacedName) : ""
        const indices = nextCards.map((_, idx) => idx)
        const orderedIndices = [
          ...indices.filter(
            (idx) => (nextCards[idx].section ?? nextCards[idx].board) !== "commander",
          ),
          ...indices.filter(
            (idx) => (nextCards[idx].section ?? nextCards[idx].board) === "commander",
          ),
        ]
        const matchedIndices: number[] = []
        const seen = new Set<number>()
        const collect = (predicate: (idx: number) => boolean) => {
          for (const idx of orderedIndices) {
            if (!seen.has(idx) && predicate(idx)) {
              seen.add(idx)
              matchedIndices.push(idx)
            }
          }
        }
        if (replacedPrinting) {
          collect(
            (idx) => (nextCards[idx].printingId ?? nextCards[idx].scryfallId) === replacedPrinting,
          )
        }
        if (replacedCard) {
          collect((idx) => (nextCards[idx].cardId ?? nextCards[idx].oracleId) === replacedCard)
        }
        if (replacedKey) {
          collect((idx) => {
            if (nameSearchKey(nextCards[idx].name) !== replacedKey) return false
            const rowCardId = nextCards[idx].cardId ?? nextCards[idx].oracleId
            if (replacedCard && rowCardId && rowCardId !== replacedCard) return false
            return true
          })
        }

        const plannedCuts: {
          idx: number
          cut: number
          section: string
          board: "main" | "sideboard" | "commander" | undefined
        }[] = []
        let remainingToCut = quantity
        for (const idx of matchedIndices) {
          if (remainingToCut <= 0) break
          const row = nextCards[idx]
          if (row.quantity <= 0) continue
          const cut = Math.min(row.quantity, remainingToCut)
          remainingToCut -= cut
          plannedCuts.push({
            idx,
            cut,
            section: row.section ?? row.board ?? "main",
            board: row.board,
          })
        }

        if (remainingToCut > 0) {
          skippedCount += 1
          skippedIndexes.push(changeIndex)
          continue
        }

        const sectionInserts = new Map<
          string,
          {
            section: string
            board: "main" | "sideboard" | "commander" | undefined
            quantity: number
          }
        >()
        const cutByIdx = new Map<number, number>()
        let removedRows = 0
        for (const plan of plannedCuts) {
          cutByIdx.set(plan.idx, (cutByIdx.get(plan.idx) ?? 0) + plan.cut)
          if (nextCards[plan.idx].quantity <= plan.cut) removedRows += 1
          const existing = sectionInserts.get(plan.section)
          if (existing) existing.quantity += plan.cut
          else
            sectionInserts.set(plan.section, {
              section: plan.section,
              board: plan.board,
              quantity: plan.cut,
            })
        }

        let addedRows = 0
        let exceedsCapacity = false
        for (const insert of sectionInserts.values()) {
          if (insert.quantity > 999) {
            exceedsCapacity = true
            break
          }
          const matchIndex = findMatchingCardIndex(
            insert.section,
            { name, cardId, printingId },
            cutByIdx,
          )
          if (matchIndex !== -1) {
            const remainingExisting =
              nextCards[matchIndex].quantity - (cutByIdx.get(matchIndex) ?? 0)
            if (remainingExisting + insert.quantity > 999) {
              exceedsCapacity = true
              break
            }
          } else {
            addedRows += 1
          }
        }
        if (!exceedsCapacity && nextCards.length - removedRows + addedRows > MAX_DECK_CARDS) {
          exceedsCapacity = true
        }
        if (exceedsCapacity) {
          skippedCount += 1
          skippedIndexes.push(changeIndex)
          continue
        }

        for (const plan of [...plannedCuts].sort((a, b) => b.idx - a.idx)) {
          const row = nextCards[plan.idx]
          if (row.quantity <= plan.cut) {
            nextCards.splice(plan.idx, 1)
          } else {
            nextCards[plan.idx] = { ...row, quantity: row.quantity - plan.cut }
          }
        }

        for (const insert of sectionInserts.values()) {
          upsertCard(insert.section, insert.board, {
            name,
            quantity: insert.quantity,
            cardId,
            printingId,
            imageUrl,
            smallImageUrl,
          })
        }
        appliedCount += 1
        continue
      }

      const existingAddIndex = findMatchingCardIndex("main", { name, cardId, printingId })
      if (existingAddIndex !== -1) {
        if (nextCards[existingAddIndex].quantity + quantity > 999) {
          skippedCount += 1
          skippedIndexes.push(changeIndex)
          continue
        }
      } else if (quantity > 999 || nextCards.length >= MAX_DECK_CARDS) {
        skippedCount += 1
        skippedIndexes.push(changeIndex)
        continue
      }

      upsertCard("main", "main", {
        name,
        quantity,
        cardId,
        printingId,
        imageUrl,
        smallImageUrl,
      })
      appliedCount += 1
    }

    if (appliedCount > 0) {
      await saveVersionCards(ctx, deck, targetVersion?._id, nextCards)
    }

    return recordDeckOp({
      status: "updated",
      appliedCount,
      skippedCount,
      skippedIndexes,
    })
  },
})
