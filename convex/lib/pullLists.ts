import { type Infer, v } from "convex/values"

import { DEFAULT_DECK_GAME } from "./deckGames"
import { nameSearchKey } from "./games/cards"
import { MAX_DECK_CARDS } from "./policy"

export const MAX_PULL_LIST_ITEMS = 300
export const MAX_PULL_LIST_TITLE_LENGTH = 120
export const MAX_PULL_LIST_QUANTITY = 999
export const MAX_ACTIVE_PULL_LISTS_PER_USER = 50
export const MAX_PULL_LIST_BYTES = 128 * 1024
export const ACCOUNT_DELETION_PULL_LIST_BATCH_SIZE = 20
export const ACCOUNT_DELETION_IMPORT_RECEIPT_BATCH_SIZE = 10

export const pullListImportQuantityValidator = v.object({
  itemId: v.string(),
  quantity: v.number(),
})

export type PullListImportQuantity = Infer<typeof pullListImportQuantityValidator>

export const pullListPulledCopyValidator = v.object({
  copyId: v.string(),
  name: v.optional(v.string()),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  finish: v.optional(v.string()),
  condition: v.optional(v.string()),
  language: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  replacement: v.optional(v.boolean()),
})

export type PullListPulledCopy = Infer<typeof pullListPulledCopyValidator>

export const pullListItemValidator = v.object({
  id: v.string(),
  name: v.string(),
  quantity: v.number(),
  pulled: v.number(),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  setCode: v.optional(v.string()),
  collectorNumber: v.optional(v.string()),
  condition: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
  pulledCopies: v.optional(v.array(pullListPulledCopyValidator)),
  offered: v.optional(v.boolean()),
})

export const pullListItemInputValidator = pullListItemValidator
  .omit("pulled", "pulledCopies", "offered")
  .extend({
    pulled: v.optional(v.number()),
  })

export type PullListItem = Infer<typeof pullListItemValidator>
export type PullListItemInput = Infer<typeof pullListItemInputValidator>

export function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index += 1
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

export function pullListPayloadBytes(payload: {
  title: string
  game: string
  sourceDeckKey?: string
  items: readonly (PullListItemInput | PullListItem)[]
}): number {
  return utf8ByteLength(JSON.stringify(payload))
}

export const DECK_UUID_PATTERN = /^[0-9a-f-]{36}$/i

export function safeHttpsCardUrl(value: string | undefined, maxLength = 512): string | undefined {
  const trimmed = value?.trim().slice(0, maxLength)
  if (!trimmed || !trimmed.startsWith("https://")) return undefined
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? trimmed
      : undefined
  } catch {
    return undefined
  }
}

export const pullListDeckCardValidator = v.object({
  name: v.string(),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  oracleId: v.optional(v.string()),
  scryfallId: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  smallImageUrl: v.optional(v.string()),
})

export const pullListDeckReplaceTargetValidator = v.object({
  name: v.string(),
  cardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
})

export const pullListDeckUpdateValidator = v.union(
  v.object({
    kind: v.literal("swap"),
    replace: pullListDeckReplaceTargetValidator,
    withCard: pullListDeckCardValidator,
    quantity: v.number(),
  }),
  v.object({
    kind: v.literal("add"),
    card: pullListDeckCardValidator,
    quantity: v.number(),
  }),
)

export type PullListDeckCard = Infer<typeof pullListDeckCardValidator>
export type PullListDeckReplaceTarget = Infer<typeof pullListDeckReplaceTargetValidator>
export type PullListDeckUpdate = Infer<typeof pullListDeckUpdateValidator>

export type MutableDeckCard = {
  game?: string
  identityNamespace?: string
  cardId?: string
  providerCardId?: string
  printingId?: string
  section?: string
  entryKind?: string
  originalReference?: string
  category?: string
  oracleId?: string
  scryfallId?: string
  name: string
  imageUrl?: string
  smallImageUrl?: string
  quantity: number
  board?: "main" | "sideboard" | "commander"
  commanderColor?: "W" | "U" | "B" | "R" | "G"
}

function deckCardMatchKey(card: MutableDeckCard): string {
  const section = card.section ?? card.board ?? "main"
  const identity =
    card.printingId ??
    card.providerCardId ??
    card.scryfallId ??
    card.cardId ??
    card.oracleId ??
    card.originalReference ??
    nameSearchKey(card.name)
  return `${section}:${identity.toLowerCase()}`
}

function buildDeckEntry(game: string, card: PullListDeckCard, section: string): MutableDeckCard {
  const name = card.name.trim()
  const isMagic = game === DEFAULT_DECK_GAME
  const cardId = card.cardId ?? card.oracleId
  const printingId = card.printingId ?? card.scryfallId
  const board = isMagic
    ? section === "commander" || section === "sideboard"
      ? section
      : "main"
    : undefined
  return {
    game,
    name,
    section,
    quantity: 1,
    ...(cardId ? { cardId } : {}),
    ...(printingId ? { printingId } : {}),
    ...(isMagic && card.oracleId ? { oracleId: card.oracleId } : {}),
    ...(isMagic && card.scryfallId ? { scryfallId: card.scryfallId } : {}),
    ...(!isMagic && !cardId && !printingId ? { originalReference: name } : {}),
    ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
    ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
    ...(board ? { board } : {}),
  }
}

type WorkingDeckCard = { card: MutableDeckCard; remainingOriginal: number }

function findReplaceMatchIndex(
  entries: readonly WorkingDeckCard[],
  target: PullListDeckReplaceTarget,
): number {
  const pick = (predicate: (card: MutableDeckCard) => boolean) => {
    let fallback = -1
    for (let i = 0; i < entries.length; i += 1) {
      const { card, remainingOriginal } = entries[i]
      if (remainingOriginal <= 0 || card.quantity <= 0 || !predicate(card)) continue
      if ((card.section ?? card.board ?? "main") === "main") return i
      if (fallback === -1) fallback = i
    }
    return fallback
  }
  const printing = target.printingId?.toLowerCase()
  if (printing) {
    const idx = pick((c) => (c.printingId ?? c.scryfallId)?.toLowerCase() === printing)
    if (idx !== -1) return idx
  }
  const cardId = target.cardId?.toLowerCase()
  if (cardId) {
    const idx = pick((c) => (c.cardId ?? c.oracleId)?.toLowerCase() === cardId)
    if (idx !== -1) return idx
  }
  const nameKey = nameSearchKey(target.name)
  return nameKey ? pick((c) => nameSearchKey(c.name) === nameKey) : -1
}

function insertOrMergeCard(entries: WorkingDeckCard[], card: MutableDeckCard): boolean {
  const key = deckCardMatchKey(card)
  const dest = entries.findIndex((entry) => deckCardMatchKey(entry.card) === key)
  if (dest !== -1) {
    if (entries[dest].card.quantity >= MAX_PULL_LIST_QUANTITY) return false
    entries[dest] = {
      ...entries[dest],
      card: { ...entries[dest].card, quantity: entries[dest].card.quantity + 1 },
    }
    return true
  }
  if (entries.length >= MAX_DECK_CARDS) return false
  entries.push({ card, remainingOriginal: 0 })
  return true
}

export function applyDeckCardUpdates(
  existingCards: readonly MutableDeckCard[],
  game: string,
  updates: readonly PullListDeckUpdate[],
): { cards: MutableDeckCard[]; appliedCount: number; skippedCount: number } {
  const entries: WorkingDeckCard[] = existingCards.map((card) => ({
    card: { ...card },
    remainingOriginal: card.quantity,
  }))
  let appliedCount = 0
  let skippedCount = 0

  for (const update of updates) {
    const copies = Math.max(0, Math.floor(update.quantity))
    for (let copy = 0; copy < copies; copy += 1) {
      if (update.kind === "add") {
        if (insertOrMergeCard(entries, buildDeckEntry(game, update.card, "main"))) appliedCount += 1
        else skippedCount += 1
        continue
      }
      const matchIndex = findReplaceMatchIndex(entries, update.replace)
      if (matchIndex === -1) {
        skippedCount += 1
        continue
      }
      const matched = entries[matchIndex]
      const nextCard = buildDeckEntry(
        game,
        update.withCard,
        matched.card.section ?? matched.card.board ?? "main",
      )
      const nextKey = deckCardMatchKey(nextCard)
      const dest = entries.findIndex((entry) => deckCardMatchKey(entry.card) === nextKey)
      if (
        (dest !== -1 &&
          dest !== matchIndex &&
          entries[dest].card.quantity >= MAX_PULL_LIST_QUANTITY) ||
        (dest === -1 && matched.card.quantity > 1 && entries.length >= MAX_DECK_CARDS)
      ) {
        skippedCount += 1
        continue
      }
      if (matched.card.quantity > 1) {
        entries[matchIndex] = {
          card: { ...matched.card, quantity: matched.card.quantity - 1 },
          remainingOriginal: matched.remainingOriginal - 1,
        }
      } else {
        entries.splice(matchIndex, 1)
      }
      insertOrMergeCard(entries, nextCard)
      appliedCount += 1
    }
  }

  return { cards: entries.map((entry) => entry.card), appliedCount, skippedCount }
}
