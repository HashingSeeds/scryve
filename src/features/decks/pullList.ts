import { useSyncExternalStore } from "react"
import { Platform, Share } from "react-native"
import * as Clipboard from "expo-clipboard"
import { randomUUID } from "expo-crypto"

import { readPublicCloudConfig } from "@/features/auth/config"
import {
  normalizePrintingName,
  resolveCardPrintings,
  type ResolvedCardPrinting,
} from "@/features/collection/cardPricing"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import {
  addCardsToDeck,
  addCollectionCards,
  currentCollectionScope,
  subscribeCollection,
  type AddCollectionCardInput,
} from "@/features/collection/collectionStore"
import { computeDeckOwnership, type DeckOwnershipItem } from "@/features/collection/deckOwnership"
import {
  type CollectionGame,
  type SystemCommerceCapabilities,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import {
  deductToBuyQuantities,
  type ToBuyDeduction,
  type ToBuyEntry,
} from "@/features/collection/toBuyStore"
import type { DeckCard } from "@/features/decks/deckCards"
import { loadGuestDecks, saveGuestDeck } from "@/features/decks/guestDeck"
import { shareUrl } from "@/features/decks/shareLinks"
import { formatCopies, formatList, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { onStorageClear } from "@/utils/storage"

import {
  CONDITION_MULTIPLIERS,
  type CardCondition,
  type CardFinish,
} from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"
import { nameSearchKey } from "../../../convex/lib/games/cards"
import {
  applyDeckCardUpdates,
  DECK_UUID_PATTERN,
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
  pullListPayloadBytes,
  safeHttpsCardUrl,
  type PullListDeckCard,
  type PullListDeckReplaceTarget,
  type PullListDeckUpdate,
  type PullListItem,
  type PullListItemInput,
  type PullListPulledCopy,
} from "../../../convex/lib/pullLists"

export type PullListScanMatch =
  | { kind: "match"; item: PullListItem }
  | { kind: "already"; item: PullListItem; sameCard?: PullListItem }
  | { kind: "notFound"; sameCard?: PullListItem }

export type PullListBuildError =
  | { ok: false; reason: "empty" }
  | { ok: false; reason: "tooManyItems"; count: number; max: number }
  | { ok: false; reason: "quantityTooHigh"; name: string; quantity: number; max: number }
  | { ok: false; reason: "tooLarge"; bytes: number; maxBytes: number }

export type PullListBuildResult = { ok: true; items: PullListItemInput[] } | PullListBuildError

export interface PendingToBuyDeduction extends ToBuyDeduction {
  itemId: string
}

export interface PendingToBuyBatch {
  batchId: string
  deductions: PendingToBuyDeduction[]
}

export interface PullListClaimRequest {
  itemId: string
  upToPulled: number
}

export interface PendingPullListClaim {
  operationId: string
  place: "deck" | "unsorted" | (string & {})
  requests: PullListClaimRequest[]
  offeredItems?: PullListItem[]
}

export interface ServerImportedCount {
  itemId: string
  quantity: number
}

export interface ClaimImportResponse {
  operationId: string
  granted: ServerImportedCount[]
  imported: ServerImportedCount[]
}

export type ClaimImportFn = (args: {
  operationId: string
  requests: PullListClaimRequest[]
}) => Promise<ClaimImportResponse>

export type AckImportFn = (args: { operationId: string }) => Promise<unknown>

export type ReconcileToBuyFn = (
  targetGame: CollectionGame,
  deductions: readonly ToBuyDeduction[],
  batchId?: string,
) => void

export interface PullListImportLedger {
  importedByItem: Record<string, number>
  importedCopyIds: string[]
  appliedOpIds: string[]
  pendingClaim?: PendingPullListClaim
  pendingAckOpIds: string[]
  pendingToBuyBatches: PendingToBuyBatch[]
}

export interface UnimportedPullListItem {
  item: PullListItem
  quantity: number
  copies?: PullListPulledCopy[]
}

export interface PullListDeckUpdatePlan {
  updates: PullListDeckUpdate[]
  swapCount: number
  addCount: number
  totalCount: number
}

export interface PullListDeckUpdateResult {
  status: "updated" | "not_found"
  appliedCount: number
  skippedCount: number
}

export type ApplyCloudDeckUpdatesFn = (args: {
  updates: PullListDeckUpdate[]
}) => Promise<PullListDeckUpdateResult>

const IMPORT_LEDGER_PREFIX = "scryve.pullListImport.v1"
const MAX_APPLIED_OP_IDS = 64

const ledgerKey = (token: string, scope = currentCollectionScope()) =>
  `${IMPORT_LEDGER_PREFIX}.${scope}.${token}`

const ledgerListeners = new Set<() => void>()
const inFlightAckKeys = new Set<string>()
let ledgerRevision = 0

function notifyLedger() {
  ledgerRevision += 1
  for (const listener of ledgerListeners) listener()
}

subscribeCollection(() => notifyLedger())
onStorageClear(() => notifyLedger())

function subscribeLedger(listener: () => void) {
  ledgerListeners.add(listener)
  return () => {
    ledgerListeners.delete(listener)
  }
}

export function usePullListImportRevision(): number {
  return useSyncExternalStore(
    subscribeLedger,
    () => ledgerRevision,
    () => ledgerRevision,
  )
}

function isValidDeduction(entry: unknown): entry is PendingToBuyDeduction {
  if (!entry || typeof entry !== "object") return false
  const candidate = entry as Partial<PendingToBuyDeduction>
  return (
    typeof candidate.itemId === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.quantity === "number" &&
    candidate.quantity > 0
  )
}

function isValidPendingOfferedItem(entry: unknown): entry is PullListItem {
  if (!entry || typeof entry !== "object") return false
  const candidate = entry as Partial<PullListItem>
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    typeof candidate.name === "string" &&
    candidate.name.length > 0 &&
    typeof candidate.quantity === "number" &&
    candidate.quantity > 0 &&
    typeof candidate.pulled === "number" &&
    candidate.pulled >= 0 &&
    candidate.offered === true
  )
}

export function readPullListImportLedger(
  token: string,
  scope = currentCollectionScope(),
): PullListImportLedger {
  const raw = localCardDb.getKv(ledgerKey(token, scope))
  if (!raw) {
    return {
      importedByItem: {},
      importedCopyIds: [],
      appliedOpIds: [],
      pendingAckOpIds: [],
      pendingToBuyBatches: [],
    }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<
      PullListImportLedger & { pendingToBuy?: PendingToBuyDeduction[] }
    >
    const importedByItem: Record<string, number> = {}
    if (parsed.importedByItem && typeof parsed.importedByItem === "object") {
      for (const [id, count] of Object.entries(parsed.importedByItem)) {
        if (typeof count === "number" && Number.isFinite(count) && count > 0) {
          importedByItem[id] = Math.floor(count)
        }
      }
    }
    const importedCopyIds = Array.isArray(parsed.importedCopyIds)
      ? [
          ...new Set(
            parsed.importedCopyIds.filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            ),
          ),
        ]
      : []
    const appliedOpIds = Array.isArray(parsed.appliedOpIds)
      ? parsed.appliedOpIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : []
    const pendingAckOpIds = Array.isArray(parsed.pendingAckOpIds)
      ? parsed.pendingAckOpIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : []
    const pendingClaim =
      parsed.pendingClaim &&
      typeof parsed.pendingClaim === "object" &&
      typeof parsed.pendingClaim.operationId === "string" &&
      typeof parsed.pendingClaim.place === "string" &&
      Array.isArray(parsed.pendingClaim.requests)
        ? (() => {
            const offeredItems = Array.isArray(parsed.pendingClaim.offeredItems)
              ? parsed.pendingClaim.offeredItems.filter(isValidPendingOfferedItem)
              : []
            return {
              operationId: parsed.pendingClaim.operationId,
              place: parsed.pendingClaim.place,
              requests: parsed.pendingClaim.requests.filter(
                (request): request is PullListClaimRequest =>
                  Boolean(
                    request &&
                    typeof request.itemId === "string" &&
                    typeof request.upToPulled === "number" &&
                    request.upToPulled >= 0,
                  ),
              ),
              ...(offeredItems.length > 0 ? { offeredItems } : {}),
            }
          })()
        : undefined
    const pendingToBuyBatches: PendingToBuyBatch[] = []
    if (Array.isArray(parsed.pendingToBuyBatches)) {
      for (const batch of parsed.pendingToBuyBatches) {
        if (
          batch &&
          typeof batch === "object" &&
          typeof batch.batchId === "string" &&
          Array.isArray(batch.deductions)
        ) {
          const deductions = batch.deductions.filter(isValidDeduction)
          if (deductions.length > 0) {
            pendingToBuyBatches.push({ batchId: batch.batchId, deductions })
          }
        }
      }
    } else if (Array.isArray(parsed.pendingToBuy)) {
      const legacy = parsed.pendingToBuy.filter(isValidDeduction)
      if (legacy.length > 0) {
        pendingToBuyBatches.push({ batchId: `legacy:${token}`, deductions: legacy })
      }
    }
    return {
      importedByItem,
      importedCopyIds,
      appliedOpIds,
      ...(pendingClaim ? { pendingClaim } : {}),
      pendingAckOpIds,
      pendingToBuyBatches,
    }
  } catch {
    return {
      importedByItem: {},
      importedCopyIds: [],
      appliedOpIds: [],
      pendingAckOpIds: [],
      pendingToBuyBatches: [],
    }
  }
}

function writePullListImportLedger(
  token: string,
  ledger: PullListImportLedger,
  scope = currentCollectionScope(),
): void {
  if (
    Object.keys(ledger.importedByItem).length === 0 &&
    ledger.importedCopyIds.length === 0 &&
    ledger.appliedOpIds.length === 0 &&
    !ledger.pendingClaim &&
    ledger.pendingAckOpIds.length === 0 &&
    ledger.pendingToBuyBatches.length === 0
  ) {
    localCardDb.deleteKv(ledgerKey(token, scope))
  } else {
    localCardDb.setKv(
      ledgerKey(token, scope),
      JSON.stringify({
        ...ledger,
        appliedOpIds: ledger.appliedOpIds.slice(-MAX_APPLIED_OP_IDS),
      }),
    )
  }
}

export async function flushPendingPullListAcks(
  token: string,
  ackImport: AckImportFn,
): Promise<void> {
  const startingScope = currentCollectionScope()
  const pendingOpIds = readPullListImportLedger(token, startingScope).pendingAckOpIds
  if (pendingOpIds.length === 0) return

  let changed = false
  for (const operationId of pendingOpIds) {
    if (currentCollectionScope() !== startingScope) break
    const flightKey = `${startingScope}:${token}:${operationId}`
    if (inFlightAckKeys.has(flightKey)) continue
    inFlightAckKeys.add(flightKey)
    try {
      await ackImport({ operationId })
      if (currentCollectionScope() !== startingScope) break
      const latest = readPullListImportLedger(token, startingScope)
      const nextPending = latest.pendingAckOpIds.filter((id) => id !== operationId)
      if (nextPending.length !== latest.pendingAckOpIds.length) {
        writePullListImportLedger(token, { ...latest, pendingAckOpIds: nextPending }, startingScope)
        changed = true
      }
    } catch {
      continue
    } finally {
      inFlightAckKeys.delete(flightKey)
    }
  }
  if (changed && currentCollectionScope() === startingScope) notifyLedger()
}

export function mergedImportedByItem(
  token: string,
  serverImported?: readonly ServerImportedCount[],
): Record<string, number> {
  const merged = { ...readPullListImportLedger(token).importedByItem }
  if (serverImported) {
    for (const entry of serverImported) {
      if (entry.quantity > 0) {
        merged[entry.itemId] = Math.max(merged[entry.itemId] ?? 0, Math.floor(entry.quantity))
      }
    }
  }
  return merged
}

export function pendingPullListToBuyCount(token: string): number {
  return readPullListImportLedger(token).pendingToBuyBatches.reduce(
    (sum, batch) =>
      sum + batch.deductions.reduce((batchSum, entry) => batchSum + entry.quantity, 0),
    0,
  )
}

function partitionUnimportedPulledCopies(
  item: PullListItem,
  quantity: number,
  importedCopyIds: ReadonlySet<string>,
  untrackedImportedCount: number,
): { copies: PullListPulledCopy[]; skipped: PullListPulledCopy[] } {
  if (!item.pulledCopies || item.pulledCopies.length === 0) {
    return { copies: [], skipped: [] }
  }
  const remaining = item.pulledCopies.filter((copy) => !importedCopyIds.has(copy.copyId))
  const skip = Math.max(0, Math.floor(untrackedImportedCount))
  const take = Math.max(0, Math.floor(quantity))
  return {
    skipped: remaining.slice(0, skip),
    copies: take > 0 ? remaining.slice(skip, skip + take) : [],
  }
}

export function unimportedPullListItems(
  token: string,
  items: readonly PullListItem[],
  serverImported?: readonly ServerImportedCount[],
): UnimportedPullListItem[] {
  const ledger = readPullListImportLedger(token)
  const imported = mergedImportedByItem(token, serverImported)
  const importedCopyIds = new Set(ledger.importedCopyIds)
  const result: UnimportedPullListItem[] = []
  for (const item of items) {
    const importedCount = imported[item.id] ?? 0
    const delta = Math.max(0, item.pulled - importedCount)
    if (delta > 0) {
      const localCount = ledger.importedByItem[item.id] ?? 0
      const untrackedImported = Math.max(0, importedCount - localCount)
      const { copies } = partitionUnimportedPulledCopies(
        item,
        delta,
        importedCopyIds,
        untrackedImported,
      )
      result.push({ item, quantity: delta, ...(copies.length > 0 ? { copies } : {}) })
    }
  }
  return result
}

const VALID_FINISHES: ReadonlySet<string> = new Set<CardFinish>([
  "nonfoil",
  "foil",
  "etched",
  "reverse_holo",
  "first_ed",
])

function validFinish(finish: string | undefined): CardFinish | undefined {
  if (!finish) return undefined
  return VALID_FINISHES.has(finish) ? (finish as CardFinish) : undefined
}

export function singleReplacementName(
  copies: readonly PullListPulledCopy[] | undefined,
  expectedCount: number,
): string | undefined {
  if (!copies || copies.length === 0 || copies.length !== expectedCount) return undefined
  let agreed: string | undefined
  for (const copy of copies) {
    if (!copy.replacement) return undefined
    const name = copy.name?.trim()
    if (!name) return undefined
    if (agreed === undefined) agreed = name
    else if (agreed !== name) return undefined
  }
  return agreed
}

export function formatPulledCopyLabel(
  copy: PullListPulledCopy,
  options?: { includeReplacementName?: boolean; replacedCardName?: string },
): string {
  const finish = validFinish(copy.finish)
  const condition = validCondition(copy.condition)
  const language = copy.language?.trim().toLowerCase()
  const replacementName =
    options?.includeReplacementName && copy.replacement ? (copy.name?.trim() ?? "") : ""
  const replacesLabel =
    options?.includeReplacementName && copy.replacement && options.replacedCardName
      ? translate("decks:pullList.replacesCard", { card: options.replacedCardName })
      : ""
  return joinParts([
    replacementName,
    copy.setCode ? copy.setCode.toUpperCase() : "",
    copy.collectorNumber ? `#${copy.collectorNumber}` : "",
    finish ? translate(`decks:cardScan.finish.${finish}`) : "",
    condition && condition !== "NM" ? translate(`decks:cardScan.condition.${condition}`) : "",
    language && language !== "en" ? language.toUpperCase() : "",
    replacesLabel,
  ])
}

export function summarizePulledCopies(
  copies: readonly PullListPulledCopy[],
  options?: { includeReplacementName?: boolean; replacedCardName?: string },
): string {
  if (copies.length === 0) return ""
  const counts = new Map<string, number>()
  for (const copy of copies) {
    const label = formatPulledCopyLabel(copy, options)
    if (!label) continue
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  if (counts.size === 0) return ""
  return formatList(
    [...counts.entries()].map(([label, count]) =>
      count > 1 ? `${formatCopies(count)} ${label}` : label,
    ),
  )
}

function isCollectionGame(game: string): game is CollectionGame {
  return COLLECTION_GAMES.some((candidate) => candidate === game)
}

function preferredFinish(
  printing: CatalogPrinting | undefined,
  capabilities: SystemCommerceCapabilities,
): string {
  if (!printing || printing.finishes.length === 0) return capabilities.finishes[0] ?? "nonfoil"
  return printing.finishes.includes("nonfoil") ? "nonfoil" : printing.finishes[0]
}

function validCondition(condition: string | undefined): CardCondition | undefined {
  if (!condition) return undefined
  return condition in CONDITION_MULTIPLIERS ? (condition as CardCondition) : undefined
}

function validateBuiltPullList(payload: {
  title: string
  game: string
  sourceDeckKey?: string
  items: PullListItemInput[]
}): PullListBuildResult {
  if (payload.items.length === 0) return { ok: false, reason: "empty" }
  const bytes = pullListPayloadBytes(payload)
  if (bytes > MAX_PULL_LIST_BYTES) {
    return { ok: false, reason: "tooLarge", bytes, maxBytes: MAX_PULL_LIST_BYTES }
  }
  return { ok: true, items: payload.items }
}

export function pullListBuildErrorMessage(
  error: PullListBuildError,
  source: "deck" | "toBuy",
): string {
  switch (error.reason) {
    case "empty":
      return translate(source === "deck" ? "decks:pullList.emptyDeck" : "decks:pullList.emptyToBuy")
    case "tooManyItems":
      return translate("decks:pullList.tooManyItems", { count: error.count, max: error.max })
    case "quantityTooHigh":
      return translate("decks:pullList.quantityTooHigh", { card: error.name, max: error.max })
    case "tooLarge":
      return translate("decks:pullList.tooLarge")
  }
}

function sharedDeckPrinting(
  game: string,
  groupCards: readonly DeckCard[],
): { printingId: string; setCode?: string; collectorNumber?: string } | undefined {
  let agreedId: string | undefined
  let agreedSet: string | undefined
  let agreedCollector: string | undefined

  for (const card of groupCards) {
    const printingId = card.scryfallId ?? card.printingId
    if (!printingId) return undefined
    const catalogPrinting = catalogDb.getPrinting(game, printingId)
    const setCode = catalogPrinting?.setCode?.trim().toLowerCase()
    const collectorNumber = catalogPrinting?.collectorNumber?.trim().toLowerCase()
    if (agreedId === undefined) {
      agreedId = printingId
      agreedSet = setCode
      agreedCollector = collectorNumber
      continue
    }
    if (printingId !== agreedId) return undefined
    if (agreedSet !== setCode || agreedCollector !== collectorNumber) return undefined
  }

  if (!agreedId) return undefined
  const catalogPrinting = catalogDb.getPrinting(game, agreedId)
  return {
    printingId: agreedId,
    setCode: catalogPrinting?.setCode,
    collectorNumber: catalogPrinting?.collectorNumber,
  }
}

export function buildDeckPullListItems(
  game: string,
  cards: readonly DeckCard[],
  title = translate("decks:pullList.title"),
  sourceDeckKey?: string,
): PullListBuildResult {
  const ownership = computeDeckOwnership(game, cards)
  const missingOnly = ownership.missingCards > 0
  const source = missingOnly ? ownership.items.filter((item) => item.missing > 0) : ownership.items
  if (source.length === 0) return { ok: false, reason: "empty" }
  if (source.length > MAX_PULL_LIST_ITEMS) {
    return {
      ok: false,
      reason: "tooManyItems",
      count: source.length,
      max: MAX_PULL_LIST_ITEMS,
    }
  }
  const cardsByItem = new Map<DeckOwnershipItem, DeckCard[]>()
  for (const [card, item] of ownership.byCard) {
    const group = cardsByItem.get(item)
    if (group) group.push(card)
    else cardsByItem.set(item, [card])
  }

  const usedIds = new Set<string>()
  const items: PullListItemInput[] = []

  for (let index = 0; index < source.length; index += 1) {
    const entry = source[index]
    const quantity = Math.max(1, Math.round(missingOnly ? entry.missing : entry.needed))
    if (quantity > MAX_PULL_LIST_QUANTITY) {
      return {
        ok: false,
        reason: "quantityTooHigh",
        name: entry.name,
        quantity,
        max: MAX_PULL_LIST_QUANTITY,
      }
    }
    const groupCards = cardsByItem.get(entry) ?? [entry.card]
    const agreed = sharedDeckPrinting(game, groupCards)
    const displayPrintingId =
      agreed?.printingId ?? entry.printingId ?? entry.card.scryfallId ?? entry.card.printingId
    const displayCatalog = displayPrintingId
      ? catalogDb.getPrinting(game, displayPrintingId)
      : undefined
    const baseId = agreed?.printingId ?? entry.cardId ?? `deck-${index}`
    let id = baseId
    let suffix = 1
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)

    const imageUrl = displayCatalog?.imageUrl ?? entry.card.imageUrl
    const smallImageUrl = displayCatalog?.smallImageUrl ?? entry.card.smallImageUrl

    items.push({
      id,
      name: entry.name,
      quantity,
      ...(entry.cardId ? { cardId: entry.cardId } : {}),
      ...(agreed ? { printingId: agreed.printingId } : {}),
      ...(agreed?.setCode ? { setCode: agreed.setCode } : {}),
      ...(agreed?.collectorNumber ? { collectorNumber: agreed.collectorNumber } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    })
  }
  return validateBuiltPullList({
    title,
    game,
    ...(sourceDeckKey ? { sourceDeckKey } : {}),
    items,
  })
}

export function buildToBuyPullListItems(
  game: CollectionGame,
  entries: readonly ToBuyEntry[],
  title = translate("decks:collection.toBuy"),
): PullListBuildResult {
  const active = entries.filter((entry) => !entry.done && entry.quantity > 0)
  if (active.length === 0) return { ok: false, reason: "empty" }
  if (active.length > MAX_PULL_LIST_ITEMS) {
    return {
      ok: false,
      reason: "tooManyItems",
      count: active.length,
      max: MAX_PULL_LIST_ITEMS,
    }
  }
  const usedIds = new Set<string>()
  const items: PullListItemInput[] = []

  for (let index = 0; index < active.length; index += 1) {
    const entry = active[index]
    const quantity = Math.max(1, Math.round(entry.quantity))
    if (quantity > MAX_PULL_LIST_QUANTITY) {
      return {
        ok: false,
        reason: "quantityTooHigh",
        name: entry.name,
        quantity,
        max: MAX_PULL_LIST_QUANTITY,
      }
    }
    let id = entry.id || `to-buy-${index}`
    let suffix = 1
    while (usedIds.has(id)) {
      id = `${entry.id}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)

    const catalogPrinting = entry.printingId
      ? catalogDb.getPrinting(game, entry.printingId)
      : undefined
    const setCode = entry.setCode ?? catalogPrinting?.setCode
    const collectorNumber = entry.collectorNumber ?? catalogPrinting?.collectorNumber
    const imageUrl = catalogPrinting?.imageUrl
    const smallImageUrl = catalogPrinting?.smallImageUrl

    items.push({
      id,
      name: entry.name,
      quantity,
      ...(entry.cardId ? { cardId: entry.cardId } : {}),
      ...(entry.printingId ? { printingId: entry.printingId } : {}),
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(entry.condition ? { condition: entry.condition } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    })
  }
  return validateBuiltPullList({ title, game, items })
}

function rowRequiresSpecificPrinting(item: PullListItem): boolean {
  return Boolean(item.printingId || item.setCode || item.collectorNumber)
}

export function matchPullListScan(
  items: readonly PullListItem[],
  scan: {
    name: string
    cardId?: string
    printingId?: string
    setCode?: string
    collectorNumber?: string
  },
): PullListScanMatch {
  const requested = items.filter((item) => !item.offered)
  const scanSet = scan.setCode?.trim().toLowerCase()
  const scanCollector = scan.collectorNumber?.trim().toLowerCase()
  const key = nameSearchKey(scan.name)

  const tiers: PullListItem[][] = []
  if (scan.printingId) {
    tiers.push(requested.filter((item) => item.printingId === scan.printingId))
  }
  if (scanSet && scanCollector) {
    tiers.push(
      requested.filter(
        (item) =>
          !item.printingId &&
          item.setCode?.trim().toLowerCase() === scanSet &&
          item.collectorNumber?.trim().toLowerCase() === scanCollector,
      ),
    )
  }
  if (scan.cardId) {
    tiers.push(
      requested.filter((item) => !rowRequiresSpecificPrinting(item) && item.cardId === scan.cardId),
    )
  }
  if (key) {
    tiers.push(
      requested.filter(
        (item) => !rowRequiresSpecificPrinting(item) && nameSearchKey(item.name) === key,
      ),
    )
  }

  let firstAlready: PullListItem | undefined
  for (const matches of tiers) {
    const open = matches.find((item) => item.pulled < item.quantity)
    if (open) return { kind: "match", item: open }
    if (!firstAlready && matches.length > 0) firstAlready = matches[0]
  }
  const sameCard = requested.find(
    (item) =>
      item.pulled < item.quantity &&
      ((scan.cardId && item.cardId === scan.cardId) || (key && nameSearchKey(item.name) === key)),
  )
  return firstAlready
    ? { kind: "already", item: firstAlready, ...(sameCard ? { sameCard } : {}) }
    : { kind: "notFound", ...(sameCard ? { sameCard } : {}) }
}

function findExactSetCollectorPrinting(
  candidates: readonly CatalogPrinting[],
  setCode: string | undefined,
  collectorNumber: string | undefined,
): { printing: CatalogPrinting; guessed: boolean } | undefined {
  const wantedSet = setCode?.trim().toLowerCase()
  const wantedCollector = collectorNumber?.trim().toLowerCase()
  if (!wantedSet && !wantedCollector) return undefined
  const matches = candidates.filter((candidate) => {
    if (wantedSet && candidate.setCode.trim().toLowerCase() !== wantedSet) return false
    if (wantedCollector && candidate.collectorNumber.trim().toLowerCase() !== wantedCollector) {
      return false
    }
    return true
  })
  const printing = matches.find((candidate) => !candidate.variant) ?? matches[0]
  if (!printing) return undefined
  return { printing, guessed: matches.length > 1 && !(wantedSet && wantedCollector) }
}

function resolveFallbackItemInput(
  game: string,
  item: PullListItem,
  quantity: number,
  capabilities: SystemCommerceCapabilities,
  match: ResolvedCardPrinting,
  byNameForStated: ReadonlyMap<string, CatalogPrinting[]>,
  overrides?: {
    finish?: CardFinish
    condition?: CardCondition
    language?: string
    imageUrl?: string
    smallImageUrl?: string
  },
): AddCollectionCardInput {
  const condition = overrides?.condition ?? validCondition(item.condition)
  const hasStatedSetOrCollector = Boolean(
    !item.printingId && (item.setCode || item.collectorNumber),
  )

  if (hasStatedSetOrCollector) {
    const candidates = byNameForStated.get(match.nameKey) ?? []
    const found = findExactSetCollectorPrinting(candidates, item.setCode, item.collectorNumber)
    if (found) {
      const exact = found.printing
      return {
        game,
        cardId: exact.cardId,
        printingId: exact.printingId,
        ...(found.guessed ? { printingUnconfirmed: true } : {}),
        name: exact.name,
        setCode: exact.setCode,
        collectorNumber: exact.collectorNumber,
        finish: overrides?.finish ?? preferredFinish(exact, capabilities),
        ...(condition ? { condition } : {}),
        ...(overrides?.language ? { language: overrides.language } : {}),
        quantity,
        imageUrl: overrides?.imageUrl ?? exact.imageUrl ?? item.imageUrl,
        smallImageUrl: overrides?.smallImageUrl ?? exact.smallImageUrl ?? item.smallImageUrl,
      }
    }
    const setPart = item.setCode?.trim().toLowerCase() ?? ""
    const collectorPart = item.collectorNumber?.trim().toLowerCase() ?? ""
    const fallbackNameKey = match.nameKey || item.name.trim().toLowerCase()
    return {
      game,
      cardId: item.cardId ?? `name:${fallbackNameKey}`,
      printingId: `stated:${fallbackNameKey}:${setPart}:${collectorPart}`,
      name: item.name,
      setCode: item.setCode ?? "",
      collectorNumber: item.collectorNumber ?? "",
      finish: overrides?.finish ?? preferredFinish(undefined, capabilities),
      ...(condition ? { condition } : {}),
      ...(overrides?.language ? { language: overrides.language } : {}),
      quantity,
      imageUrl: overrides?.imageUrl ?? item.imageUrl,
      smallImageUrl: overrides?.smallImageUrl ?? item.smallImageUrl,
    }
  }

  const printing = match.printing
  const fallbackNameKey = match.nameKey || item.name.trim().toLowerCase()
  return {
    game,
    cardId: printing?.cardId ?? item.cardId ?? `name:${fallbackNameKey}`,
    printingId: printing?.printingId ?? match.statedId ?? `name:${fallbackNameKey}`,
    ...(match.guessed ? { printingUnconfirmed: true } : {}),
    name: printing?.name ?? item.name,
    setCode: printing?.setCode ?? item.setCode ?? "",
    collectorNumber: printing?.collectorNumber ?? item.collectorNumber ?? "",
    finish: overrides?.finish ?? preferredFinish(printing, capabilities),
    ...(condition ? { condition } : {}),
    ...(overrides?.language ? { language: overrides.language } : {}),
    quantity,
    imageUrl: overrides?.imageUrl ?? printing?.imageUrl ?? item.imageUrl,
    smallImageUrl: overrides?.smallImageUrl ?? printing?.smallImageUrl ?? item.smallImageUrl,
  }
}

function resolvePulledCopyInput(
  game: string,
  item: PullListItem,
  copy: PullListPulledCopy,
  capabilities: SystemCommerceCapabilities,
): AddCollectionCardInput {
  const isReplacement = Boolean(copy.replacement)
  const cardName = copy.name?.trim() || item.name
  const cardId = copy.cardId ?? (isReplacement ? undefined : item.cardId)
  const fallbackSetCode = isReplacement ? "" : (item.setCode ?? "")
  const fallbackCollectorNumber = isReplacement ? "" : (item.collectorNumber ?? "")
  const fallbackImageUrl = isReplacement ? undefined : item.imageUrl
  const fallbackSmallImageUrl = isReplacement ? undefined : item.smallImageUrl
  const language = copy.language?.trim().toLowerCase() || undefined
  const catalogGame = localizedCatalogGame(game, language)
  const finish = validFinish(copy.finish)
  const condition =
    validCondition(copy.condition) ?? (isReplacement ? undefined : validCondition(item.condition))
  const copyResolved = resolveCardPrintings(
    catalogGame,
    [
      {
        name: cardName,
        cardId,
        printingId: copy.printingId,
        setCode: copy.setCode,
        collectorNumber: copy.collectorNumber,
      },
    ],
    { match: "keepStated" },
  )[0]
  const fallbackNameKey = copyResolved.nameKey || cardName.trim().toLowerCase()

  if (!copy.printingId && (copy.setCode || copy.collectorNumber)) {
    const candidates = copyResolved.nameKey
      ? (catalogDb
          .findPrintingsByNamesBatch(catalogGame, [copyResolved.nameKey])
          .get(copyResolved.nameKey) ?? [])
      : []
    const found = findExactSetCollectorPrinting(candidates, copy.setCode, copy.collectorNumber)
    if (found) {
      const exact = found.printing
      return {
        game,
        cardId: exact.cardId,
        printingId: exact.printingId,
        ...(found.guessed ? { printingUnconfirmed: true } : {}),
        name: exact.name,
        setCode: exact.setCode,
        collectorNumber: exact.collectorNumber,
        finish: finish ?? preferredFinish(exact, capabilities),
        ...(condition ? { condition } : {}),
        ...(language ? { language } : {}),
        quantity: 1,
        imageUrl: copy.imageUrl ?? exact.imageUrl ?? fallbackImageUrl,
        smallImageUrl: copy.smallImageUrl ?? exact.smallImageUrl ?? fallbackSmallImageUrl,
      }
    }
    const setPart = copy.setCode?.trim().toLowerCase() ?? ""
    const collectorPart = copy.collectorNumber?.trim().toLowerCase() ?? ""
    return {
      game,
      cardId: cardId ?? `name:${fallbackNameKey}`,
      printingId: `stated:${fallbackNameKey}:${setPart}:${collectorPart}`,
      name: cardName,
      setCode: copy.setCode ?? "",
      collectorNumber: copy.collectorNumber ?? "",
      finish: finish ?? preferredFinish(undefined, capabilities),
      ...(condition ? { condition } : {}),
      ...(language ? { language } : {}),
      quantity: 1,
      imageUrl: copy.imageUrl ?? fallbackImageUrl,
      smallImageUrl: copy.smallImageUrl ?? fallbackSmallImageUrl,
    }
  }

  const printing = copyResolved.printing
  return {
    game,
    cardId: printing?.cardId ?? cardId ?? `name:${fallbackNameKey}`,
    printingId: printing?.printingId ?? copyResolved.statedId ?? `name:${fallbackNameKey}`,
    ...(copyResolved.guessed ? { printingUnconfirmed: true } : {}),
    name: printing?.name ?? cardName,
    setCode: printing?.setCode ?? copy.setCode ?? fallbackSetCode,
    collectorNumber: printing?.collectorNumber ?? copy.collectorNumber ?? fallbackCollectorNumber,
    finish: finish ?? preferredFinish(printing, capabilities),
    ...(condition ? { condition } : {}),
    ...(language ? { language } : {}),
    quantity: 1,
    imageUrl: copy.imageUrl ?? printing?.imageUrl ?? fallbackImageUrl,
    smallImageUrl: copy.smallImageUrl ?? printing?.smallImageUrl ?? fallbackSmallImageUrl,
  }
}

export function resolvePullListCollectionInputs(
  game: string,
  entries: readonly UnimportedPullListItem[],
): AddCollectionCardInput[] {
  const active = entries.filter((entry) => entry.quantity > 0)
  if (active.length === 0) return []
  const capabilities = systemCommerceCapabilities(game)
  const resolved = resolveCardPrintings(
    game,
    active.map(({ item }) => ({
      name: item.name,
      cardId: item.cardId,
      printingId: item.printingId,
      setCode: item.setCode,
      collectorNumber: item.collectorNumber,
    })),
    { match: "keepStated" },
  )

  const statedMetadataNameKeys: string[] = []
  for (const { item } of active) {
    if (!item.printingId && (item.setCode || item.collectorNumber)) {
      const nameKey = normalizePrintingName(item.name)
      if (nameKey) statedMetadataNameKeys.push(nameKey)
    }
  }
  const byNameForStated =
    statedMetadataNameKeys.length > 0
      ? catalogDb.findPrintingsByNamesBatch(game, statedMetadataNameKeys)
      : new Map<string, CatalogPrinting[]>()

  const inputs: AddCollectionCardInput[] = []
  for (let index = 0; index < active.length; index += 1) {
    const { item, quantity, copies } = active[index]
    const match = resolved[index]
    const selectedCopies = (copies ?? item.pulledCopies ?? []).slice(0, quantity)
    for (const copy of selectedCopies) {
      if (
        copy.replacement ||
        copy.name ||
        copy.cardId ||
        copy.printingId ||
        copy.setCode ||
        copy.collectorNumber
      ) {
        inputs.push(resolvePulledCopyInput(game, item, copy, capabilities))
      } else {
        const language = copy.language?.trim().toLowerCase() || undefined
        inputs.push(
          resolveFallbackItemInput(game, item, 1, capabilities, match, byNameForStated, {
            finish: validFinish(copy.finish),
            condition: validCondition(copy.condition),
            language,
            imageUrl: copy.imageUrl,
            smallImageUrl: copy.smallImageUrl,
          }),
        )
      }
    }
    const fallbackQuantity = quantity - selectedCopies.length
    if (fallbackQuantity > 0) {
      inputs.push(
        resolveFallbackItemInput(
          game,
          item,
          fallbackQuantity,
          capabilities,
          match,
          byNameForStated,
        ),
      )
    }
  }
  return inputs
}

export function reconcilePendingPullListToBuy(
  token: string,
  game: string,
  reconcile: ReconcileToBuyFn = deductToBuyQuantities,
): boolean {
  const ledger = readPullListImportLedger(token)
  if (ledger.pendingToBuyBatches.length === 0) return false

  let reconciledAny = false
  let remainingBatches = ledger.pendingToBuyBatches.slice()
  for (const batch of ledger.pendingToBuyBatches) {
    if (isCollectionGame(game)) {
      reconcile(game, batch.deductions, batch.batchId)
    }
    reconciledAny = true
    remainingBatches = remainingBatches.filter((candidate) => candidate.batchId !== batch.batchId)
    const latest = readPullListImportLedger(token)
    writePullListImportLedger(token, {
      ...latest,
      pendingToBuyBatches: remainingBatches,
    })
  }
  notifyLedger()
  return reconciledAny
}

function commitPullListOperation(args: {
  token: string
  title: string
  game: string
  sourceDeckKey?: string
  place: "deck" | "unsorted" | (string & {})
  operationId: string
  items: readonly PullListItem[]
  granted: readonly UnimportedPullListItem[]
  claimRequests?: readonly PullListClaimRequest[]
  serverImported?: readonly ServerImportedCount[]
  queueAck?: boolean
}): { importedCount: number; alreadyApplied: boolean; importedEntries: UnimportedPullListItem[] } {
  let importedCount = 0
  let alreadyApplied = false
  let importedEntries: UnimportedPullListItem[] = []

  localCardDb.transaction(() => {
    const ledger = readPullListImportLedger(args.token)
    const nextImported = { ...ledger.importedByItem }
    const importedCopyIdSet = new Set(ledger.importedCopyIds)
    const itemsById = new Map(args.items.map((item) => [item.id, item]))
    const nextPendingAckOpIds =
      args.queueAck && !ledger.pendingAckOpIds.includes(args.operationId)
        ? [...ledger.pendingAckOpIds, args.operationId]
        : ledger.pendingAckOpIds
    const mergeServerImported = () => {
      if (!args.serverImported) return
      for (const entry of args.serverImported) {
        const serverQty = Math.floor(entry.quantity)
        if (serverQty <= 0) continue
        const prevLocal = nextImported[entry.itemId] ?? 0
        if (serverQty > prevLocal) {
          const item = itemsById.get(entry.itemId)
          if (item) {
            const { skipped } = partitionUnimportedPulledCopies(
              item,
              0,
              importedCopyIdSet,
              serverQty - prevLocal,
            )
            for (const copy of skipped) importedCopyIdSet.add(copy.copyId)
          }
          nextImported[entry.itemId] = serverQty
        }
      }
    }

    if (ledger.appliedOpIds.includes(args.operationId)) {
      alreadyApplied = true
      mergeServerImported()
      const nextLedger: PullListImportLedger = {
        importedByItem: nextImported,
        importedCopyIds: [...importedCopyIdSet],
        appliedOpIds: ledger.appliedOpIds,
        ...(ledger.pendingClaim && ledger.pendingClaim.operationId !== args.operationId
          ? { pendingClaim: ledger.pendingClaim }
          : {}),
        pendingAckOpIds: nextPendingAckOpIds,
        pendingToBuyBatches: ledger.pendingToBuyBatches,
      }
      writePullListImportLedger(args.token, nextLedger)
      return
    }

    const activeGranted = args.granted.filter((entry) => entry.quantity > 0)
    const serverImportedMap = new Map(
      (args.serverImported ?? []).map((entry) => [entry.itemId, Math.floor(entry.quantity)]),
    )
    const requestUpToByItem = new Map(
      (args.claimRequests ?? []).map((request) => [request.itemId, Math.floor(request.upToPulled)]),
    )
    const resolvedGranted: UnimportedPullListItem[] = []
    const batchDeductions: PendingToBuyDeduction[] = []

    for (const { item, quantity } of activeGranted) {
      const rawServerAfter = serverImportedMap.get(item.id)
      const requestedUpTo = requestUpToByItem.get(item.id)
      const serverAfter =
        rawServerAfter !== undefined
          ? requestedUpTo !== undefined
            ? Math.min(rawServerAfter, requestedUpTo)
            : rawServerAfter
          : undefined
      const serverBefore = serverAfter !== undefined ? Math.max(0, serverAfter - quantity) : 0
      const localBefore = ledger.importedByItem[item.id] ?? 0
      const untrackedImported = Math.max(0, serverBefore - localBefore)
      const { copies, skipped } = partitionUnimportedPulledCopies(
        item,
        quantity,
        importedCopyIdSet,
        untrackedImported,
      )
      for (const skippedCopy of skipped) importedCopyIdSet.add(skippedCopy.copyId)
      for (const copy of copies) importedCopyIdSet.add(copy.copyId)
      resolvedGranted.push({ item, quantity, copies })
      nextImported[item.id] = localBefore + untrackedImported + quantity
      batchDeductions.push({
        itemId: item.id,
        id: item.id,
        name: item.name,
        ...(item.cardId ? { cardId: item.cardId } : {}),
        ...(item.printingId ? { printingId: item.printingId } : {}),
        ...(item.setCode ? { setCode: item.setCode } : {}),
        ...(item.collectorNumber ? { collectorNumber: item.collectorNumber } : {}),
        quantity,
      })
    }
    const inputs =
      resolvedGranted.length > 0 ? resolvePullListCollectionInputs(args.game, resolvedGranted) : []
    mergeServerImported()

    const nextPendingBatches =
      batchDeductions.length > 0
        ? [
            ...ledger.pendingToBuyBatches,
            { batchId: args.operationId, deductions: batchDeductions },
          ]
        : ledger.pendingToBuyBatches

    const nextLedger: PullListImportLedger = {
      importedByItem: nextImported,
      importedCopyIds: [...importedCopyIdSet],
      appliedOpIds: [...ledger.appliedOpIds, args.operationId],
      ...(ledger.pendingClaim && ledger.pendingClaim.operationId !== args.operationId
        ? { pendingClaim: ledger.pendingClaim }
        : {}),
      pendingAckOpIds: nextPendingAckOpIds,
      pendingToBuyBatches: nextPendingBatches,
    }

    if (inputs.length > 0) {
      const recordLedger = () => writePullListImportLedger(args.token, nextLedger)
      if (args.place === "deck" && args.sourceDeckKey) {
        addCardsToDeck(
          { deckKey: args.sourceDeckKey, name: args.title, game: args.game },
          inputs,
          Date.now(),
          recordLedger,
        )
      } else {
        const binderId = args.place === "unsorted" ? undefined : args.place
        addCollectionCards(
          inputs.map((input) => ({
            ...input,
            ...(binderId ? { binderId } : {}),
          })),
          recordLedger,
        )
      }
      importedCount = activeGranted.reduce((sum, entry) => sum + entry.quantity, 0)
      importedEntries = resolvedGranted
    } else {
      writePullListImportLedger(args.token, nextLedger)
    }
  })

  notifyLedger()
  return { importedCount, alreadyApplied, importedEntries }
}

export class PullListToBuySyncError extends Error {
  importedCount: number
  importedEntries: UnimportedPullListItem[]

  constructor(importedCount: number, importedEntries: UnimportedPullListItem[], cause: unknown) {
    super(cause instanceof Error ? cause.message : "Failed to update To buy list")
    this.name = "PullListToBuySyncError"
    this.importedCount = importedCount
    this.importedEntries = importedEntries
  }
}

export async function importPullListFinds(args: {
  token: string
  title: string
  game: string
  sourceDeckKey?: string
  place: "deck" | "unsorted" | (string & {})
  items: readonly PullListItem[]
  selections: readonly UnimportedPullListItem[]
  claimImport?: ClaimImportFn
  ackImport?: AckImportFn
  reconcileToBuy?: ReconcileToBuyFn
}): Promise<{
  importedCount: number
  reconciledPending: boolean
  importedEntries: UnimportedPullListItem[]
}> {
  const startingScope = currentCollectionScope()
  let importedCount = 0
  let importedEntries: UnimportedPullListItem[] = []

  if (args.claimImport) {
    if (args.ackImport) {
      await flushPendingPullListAcks(args.token, args.ackImport)
      if (currentCollectionScope() !== startingScope) {
        return { importedCount: 0, reconciledPending: false, importedEntries: [] }
      }
    }

    const ledger = readPullListImportLedger(args.token)
    let claim = ledger.pendingClaim
    if (!claim) {
      const activeSelections = args.selections.filter(
        (selection) => selection.quantity > 0 && selection.item.pulled > 0,
      )
      const requests: PullListClaimRequest[] = activeSelections.map(({ item }) => ({
        itemId: item.id,
        upToPulled: item.pulled,
      }))
      const offeredItems = activeSelections
        .filter(({ item }) => item.offered)
        .map(({ item }) => item)
      if (requests.length > 0) {
        claim = {
          operationId: randomUUID(),
          place: args.place,
          requests,
          ...(offeredItems.length > 0 ? { offeredItems } : {}),
        }
        writePullListImportLedger(args.token, {
          ...ledger,
          pendingClaim: claim,
        })
        notifyLedger()
      }
    }

    if (claim) {
      const claimed = await args.claimImport({
        operationId: claim.operationId,
        requests: claim.requests,
      })
      if (currentCollectionScope() !== startingScope) {
        return { importedCount: 0, reconciledPending: false, importedEntries: [] }
      }
      const itemById = new Map(args.items.map((item) => [item.id, item]))
      for (const offeredItem of claim.offeredItems ?? []) {
        if (!itemById.has(offeredItem.id)) itemById.set(offeredItem.id, offeredItem)
      }
      const grantedItems: UnimportedPullListItem[] = []
      for (const entry of claimed.granted) {
        const item = itemById.get(entry.itemId)
        if (item && entry.quantity > 0) {
          grantedItems.push({ item, quantity: entry.quantity })
        }
      }
      const committed = commitPullListOperation({
        token: args.token,
        title: args.title,
        game: args.game,
        sourceDeckKey: args.sourceDeckKey,
        place: claim.place,
        operationId: claimed.operationId,
        items: [...itemById.values()],
        granted: grantedItems,
        claimRequests: claim.requests,
        serverImported: claimed.imported,
        queueAck: Boolean(args.ackImport),
      })
      importedCount = committed.importedCount
      importedEntries = committed.importedEntries
    }
  } else {
    const ledger = readPullListImportLedger(args.token)
    const clamped: UnimportedPullListItem[] = []
    for (const selection of args.selections) {
      const alreadyImported = ledger.importedByItem[selection.item.id] ?? 0
      const available = Math.max(0, selection.item.pulled - alreadyImported)
      const quantity = Math.min(available, Math.max(0, Math.floor(selection.quantity)))
      if (quantity > 0) clamped.push({ item: selection.item, quantity })
    }
    if (clamped.length > 0) {
      const committed = commitPullListOperation({
        token: args.token,
        title: args.title,
        game: args.game,
        sourceDeckKey: args.sourceDeckKey,
        place: args.place,
        operationId: randomUUID(),
        items: args.items,
        granted: clamped,
      })
      importedCount = committed.importedCount
      importedEntries = committed.importedEntries
    }
  }

  let reconciledPending = false
  let toBuyError: unknown
  let toBuyFailed = false
  try {
    reconciledPending = reconcilePendingPullListToBuy(args.token, args.game, args.reconcileToBuy)
  } catch (cause) {
    toBuyFailed = true
    toBuyError = cause
  }
  if (args.claimImport && args.ackImport && currentCollectionScope() === startingScope) {
    await flushPendingPullListAcks(args.token, args.ackImport)
  }
  if (toBuyFailed) {
    throw new PullListToBuySyncError(importedCount, importedEntries, toBuyError)
  }
  return { importedCount, reconciledPending, importedEntries }
}

function resolveDeckUpdateCard(
  game: string,
  fallbackName: string,
  fallbackCardId: string | undefined,
  copy: PullListPulledCopy | undefined,
): PullListDeckCard {
  const rawName = copy?.name?.trim() || fallbackName.trim()
  const rawCardId = copy?.cardId ?? fallbackCardId
  let printing = resolveCardPrintings(
    game,
    [
      {
        name: rawName,
        cardId: rawCardId,
        printingId: copy?.printingId,
        setCode: copy?.setCode,
        collectorNumber: copy?.collectorNumber,
      },
    ],
    { match: "keepStated" },
  )[0].printing
  if (!printing && copy?.printingId && copy.language) {
    const localizedGame = localizedCatalogGame(game, copy.language.trim().toLowerCase())
    if (localizedGame !== game) printing = catalogDb.getPrinting(localizedGame, copy.printingId)
  }
  const cardId = printing?.cardId ?? rawCardId
  const printingId = printing?.printingId ?? copy?.printingId
  const isMagic = game === DEFAULT_DECK_GAME
  const oracleId = isMagic && cardId && DECK_UUID_PATTERN.test(cardId) ? cardId : undefined
  const scryfallId =
    isMagic && printingId && DECK_UUID_PATTERN.test(printingId) ? printingId : undefined
  const imageUrl = safeHttpsCardUrl(copy?.imageUrl ?? printing?.imageUrl)
  const smallImageUrl = safeHttpsCardUrl(copy?.smallImageUrl ?? printing?.smallImageUrl)
  return {
    name: printing?.name ?? rawName,
    ...(cardId ? { cardId } : {}),
    ...(printingId ? { printingId } : {}),
    ...(oracleId ? { oracleId } : {}),
    ...(scryfallId ? { scryfallId } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
  }
}

function isDifferentCardIdentity(
  item: Pick<PullListItem, "name" | "cardId">,
  candidate: Pick<PullListDeckCard, "name" | "cardId">,
): boolean {
  if (
    item.cardId &&
    candidate.cardId &&
    item.cardId.toLowerCase() === candidate.cardId.toLowerCase()
  ) {
    return false
  }
  const itemName = nameSearchKey(item.name)
  const candidateName = nameSearchKey(candidate.name)
  if (itemName && candidateName && itemName === candidateName) return false
  return true
}

function cardIdentityKey(card: Pick<PullListDeckCard, "name" | "cardId" | "printingId">): string {
  return (card.printingId ?? card.cardId ?? nameSearchKey(card.name)).toLowerCase()
}

export function planPullListDeckUpdates(
  game: string,
  entries: readonly UnimportedPullListItem[],
): PullListDeckUpdatePlan {
  const swaps = new Map<string, Extract<PullListDeckUpdate, { kind: "swap" }>>()
  const adds = new Map<string, Extract<PullListDeckUpdate, { kind: "add" }>>()
  let swapCount = 0
  let addCount = 0

  const recordAdd = (card: PullListDeckCard, qty: number) => {
    const key = cardIdentityKey(card)
    const existing = adds.get(key)
    if (existing) existing.quantity += qty
    else adds.set(key, { kind: "add", card, quantity: qty })
    addCount += qty
  }

  for (const entry of entries) {
    if (entry.quantity <= 0) continue
    const { item } = entry
    const copies =
      entry.copies !== undefined
        ? entry.copies.slice(0, entry.quantity)
        : entry.quantity >= item.pulled
          ? (item.pulledCopies ?? []).slice(0, entry.quantity)
          : []

    if (item.offered) {
      for (const copy of copies) {
        recordAdd(resolveDeckUpdateCard(game, item.name, item.cardId, copy), 1)
      }
      if (entry.quantity > copies.length) {
        recordAdd(
          resolveDeckUpdateCard(game, item.name, item.cardId, undefined),
          entry.quantity - copies.length,
        )
      }
      continue
    }

    for (const copy of copies) {
      if (!copy.replacement) continue
      const withCard = resolveDeckUpdateCard(game, item.name, undefined, copy)
      if (!isDifferentCardIdentity(item, withCard)) continue
      const replace: PullListDeckReplaceTarget = {
        name: item.name,
        ...(item.cardId ? { cardId: item.cardId } : {}),
        ...(item.printingId ? { printingId: item.printingId } : {}),
      }
      const key = `${cardIdentityKey(replace)}->${cardIdentityKey(withCard)}`
      const existing = swaps.get(key)
      if (existing) existing.quantity += 1
      else swaps.set(key, { kind: "swap", replace, withCard, quantity: 1 })
      swapCount += 1
    }
  }

  return {
    updates: [...swaps.values(), ...adds.values()],
    swapCount,
    addCount,
    totalCount: swapCount + addCount,
  }
}

export function applyLocalDeckListUpdates(
  sourceDeckKey: string,
  game: string,
  updates: readonly PullListDeckUpdate[],
): PullListDeckUpdateResult {
  const totalRequested = updates.reduce((sum, update) => sum + update.quantity, 0)
  const local = loadGuestDecks().find((deck) => (deck.deckKey ?? deck.localId) === sourceDeckKey)
  if (!local || (local.deck.game ?? DEFAULT_DECK_GAME) !== game) {
    return { status: "not_found", appliedCount: 0, skippedCount: totalRequested }
  }
  if (updates.length === 0) return { status: "updated", appliedCount: 0, skippedCount: 0 }
  let preSkippedCount = 0
  const validUpdates =
    game === DEFAULT_DECK_GAME
      ? updates.filter((update) => {
          const card = update.kind === "swap" ? update.withCard : update.card
          const valid =
            Boolean(card.oracleId && DECK_UUID_PATTERN.test(card.oracleId)) &&
            Boolean(card.scryfallId && DECK_UUID_PATTERN.test(card.scryfallId))
          if (!valid) preSkippedCount += update.quantity
          return valid
        })
      : updates
  const applied = applyDeckCardUpdates(local.deck.cards, game, validUpdates)
  if (applied.appliedCount > 0) {
    saveGuestDeck({ ...local.deck, cards: applied.cards }, { localId: local.localId })
  }
  return {
    status: "updated",
    appliedCount: applied.appliedCount,
    skippedCount: preSkippedCount + applied.skippedCount,
  }
}

export async function applyPullListDeckUpdates(args: {
  sourceDeckKey?: string
  game: string
  updates: readonly PullListDeckUpdate[]
  applyCloudDeckUpdates?: ApplyCloudDeckUpdatesFn
}): Promise<PullListDeckUpdateResult> {
  if (!args.sourceDeckKey) {
    const skippedCount = args.updates.reduce((sum, update) => sum + update.quantity, 0)
    return { status: "not_found", appliedCount: 0, skippedCount }
  }
  if (args.updates.length === 0) return { status: "updated", appliedCount: 0, skippedCount: 0 }
  if (args.applyCloudDeckUpdates) {
    const cloudResult = await args.applyCloudDeckUpdates({ updates: args.updates.slice() })
    if (cloudResult.status === "updated") return cloudResult
  }
  return applyLocalDeckListUpdates(args.sourceDeckKey, args.game, args.updates)
}

export async function sharePullListLink(
  title: string,
  token: string,
): Promise<"shared" | "copied"> {
  const config = readPublicCloudConfig()
  const url = config.configured ? shareUrl(config.value.inviteOrigin, token) : undefined
  if (!url) throw new Error(translate("decks:pullList.shareFailed"))
  // why: browsers without a share sheet (desktop Firefox) reject Share.share, so the link is copied instead.
  if (Platform.OS === "web" && typeof navigator.share !== "function") {
    await Clipboard.setStringAsync(url)
    return "copied"
  }
  await Share.share({
    message: translate("decks:pullList.shareMessage", { title, url }),
  }).catch((cause: unknown) => {
    // why: closing the browser's share sheet rejects with AbortError, which is not a failure.
    if (!(cause instanceof Error && cause.name === "AbortError")) throw cause
  })
  return "shared"
}
