import { type Infer, v } from "convex/values"

export const MAX_PULL_LIST_ITEMS = 300
export const MAX_PULL_LIST_TITLE_LENGTH = 120
export const MAX_PULL_LIST_QUANTITY = 999
export const MAX_ACTIVE_PULL_LISTS_PER_USER = 50
export const MAX_PULL_LIST_BYTES = 128 * 1024
export const ACCOUNT_DELETION_PULL_LIST_BATCH_SIZE = 20
export const ACCOUNT_DELETION_IMPORT_RECEIPT_BATCH_SIZE = 10

export const pullListPulledCopyValidator = v.object({
  id: v.string(),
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

export const pullListImportQuantityValidator = v.object({
  itemId: v.string(),
  quantity: v.number(),
  manualQuantity: v.optional(v.number()),
  copyIds: v.optional(v.array(v.string())),
  copies: v.optional(v.array(pullListPulledCopyValidator)),
})

export type PullListImportQuantity = Infer<typeof pullListImportQuantityValidator>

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
  offered: v.optional(v.boolean()),
  pulledCopies: v.optional(v.array(pullListPulledCopyValidator)),
})

export const pullListItemInputValidator = pullListItemValidator
  .omit("pulled", "offered", "pulledCopies")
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
  items: readonly (PullListItem | PullListItemInput)[]
}): number {
  return utf8ByteLength(JSON.stringify(payload))
}

export function planPullListItemImport(args: {
  item: PullListItem
  upToPulled: number
  importedCount: number
  importedManualCount?: number
  knownCopyIds?: ReadonlySet<string>
}): {
  delta: number
  manualDelta: number
  copies: PullListPulledCopy[]
  inferredLegacyCopyIds: string[]
} {
  const { item, upToPulled, importedCount, importedManualCount, knownCopyIds } = args
  const target = Math.min(item.pulled, Math.max(0, Math.floor(upToPulled)))
  const allCopies = item.pulledCopies ?? []
  if (knownCopyIds !== undefined) {
    const availableCopies = allCopies.filter((copy) => !knownCopyIds.has(copy.id))
    const presentImportedCopies = allCopies.length - availableCopies.length
    const importedManual =
      importedManualCount !== undefined
        ? Math.max(0, Math.floor(importedManualCount))
        : Math.max(0, importedCount - knownCopyIds.size)
    const unscannedNow = Math.max(0, target - allCopies.length)
    const presentImportedManual = Math.min(unscannedNow, importedManual)
    const unimportedManual = unscannedNow - presentImportedManual
    const maxForTarget = Math.max(0, target - presentImportedCopies - presentImportedManual)
    const delta = Math.min(maxForTarget, availableCopies.length + unimportedManual)
    const copies = availableCopies.slice(0, delta)
    return {
      delta,
      manualDelta: Math.max(0, delta - copies.length),
      copies,
      inferredLegacyCopyIds: [],
    }
  }
  const delta = Math.max(0, target - importedCount)
  if (delta <= 0) return { delta: 0, manualDelta: 0, copies: [], inferredLegacyCopyIds: [] }
  const unscanned = Math.max(0, item.pulled - allCopies.length)
  const skip = Math.min(allCopies.length, Math.max(0, importedCount - unscanned))
  const copies = allCopies.slice(skip, skip + delta)
  return {
    delta,
    manualDelta: Math.max(0, delta - copies.length),
    copies,
    inferredLegacyCopyIds: allCopies.slice(0, skip).map((copy) => copy.id),
  }
}
