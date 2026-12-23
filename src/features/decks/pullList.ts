import { useSyncExternalStore } from "react"
import { Platform, Share } from "react-native"
import * as Clipboard from "expo-clipboard"
import { randomUUID } from "expo-crypto"

import { readPublicCloudConfig } from "@/features/auth/config"
import { normalizePrintingName, resolveCardPrintings } from "@/features/collection/cardPricing"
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
import { shareUrl } from "@/features/decks/shareLinks"
import { formatCopies, joinParts } from "@/i18n/format"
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
import { nameSearchKey } from "../../../convex/lib/games/cards"
import {
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
  hasValidPullListDeckChangeIds,
  planPullListItemImport,
  pullListPayloadBytes,
  type PullListItem,
  type PullListItemInput,
  type PullListPulledCopy,
} from "../../../convex/lib/pullLists"

export type PullListScanMatch =
  | { kind: "match"; item: PullListItem }
  | { kind: "already"; item: PullListItem }
  | { kind: "notFound"; suggestedReplaceItem?: PullListItem }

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
  updateDeckList?: boolean
  itemSnapshots?: PullListItem[]
}

export interface PendingDeckUpdateBatch {
  operationId: string
  changes: PullListDeckChange[]
}

export interface ServerImportedCount {
  itemId: string
  quantity: number
  copyTracked?: boolean
  copyIds?: readonly string[]
  copies?: readonly PullListPulledCopy[]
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
  importedCopyIdsByItem?: Record<string, string[]>
  appliedOpIds: string[]
  pendingClaim?: PendingPullListClaim
  pendingAckOpIds: string[]
  pendingToBuyBatches: PendingToBuyBatch[]
  pendingDeckUpdateBatches: PendingDeckUpdateBatch[]
}

export interface UnimportedPullListItem {
  item: PullListItem
  quantity: number
  copies?: readonly PullListPulledCopy[]
  inferredLegacyCopyIds?: readonly string[]
}

export interface PullListDeckChange {
  kind: "add" | "replace"
  name: string
  quantity: number
  cardId?: string
  printingId?: string
  imageUrl?: string
  smallImageUrl?: string
  replacedName?: string
  replacedCardId?: string
  replacedPrintingId?: string
}

export type ApplyDeckUpdatesFn = (args: {
  operationId?: string
  changes: PullListDeckChange[]
}) => Promise<{
  status: "updated" | "not_found"
  appliedCount: number
  skippedCount: number
  skippedIndexes?: readonly number[]
}>

const IMPORT_LEDGER_PREFIX = "scryve.pullListImport.v1"
const MAX_APPLIED_OP_IDS = 64

const ledgerKey = (token: string, scope = currentCollectionScope()) =>
  `${IMPORT_LEDGER_PREFIX}.${scope}.${token}`

const ledgerListeners = new Set<() => void>()
const inFlightAckKeys = new Set<string>()
const inFlightDeckUpdatePromises = new Map<
  string,
  Promise<{ updatedCount: number; failed: boolean }>
>()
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

function isValidDeckChange(entry: unknown): entry is PullListDeckChange {
  if (!entry || typeof entry !== "object") return false
  const candidate = entry as Partial<PullListDeckChange>
  return (
    (candidate.kind === "add" || candidate.kind === "replace") &&
    typeof candidate.name === "string" &&
    typeof candidate.quantity === "number" &&
    candidate.quantity > 0
  )
}

function isValidPulledCopy(entry: unknown): entry is PullListPulledCopy {
  if (!entry || typeof entry !== "object") return false
  const candidate = entry as Partial<PullListPulledCopy>
  return typeof candidate.id === "string" && candidate.id.length > 0
}

function sanitizeItemSnapshot(entry: unknown): PullListItem | undefined {
  if (!entry || typeof entry !== "object") return undefined
  const candidate = entry as Partial<PullListItem>
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.name !== "string" ||
    typeof candidate.quantity !== "number" ||
    typeof candidate.pulled !== "number"
  ) {
    return undefined
  }
  const pulledCopies = Array.isArray(candidate.pulledCopies)
    ? candidate.pulledCopies.filter(isValidPulledCopy)
    : undefined
  return {
    ...(candidate as PullListItem),
    ...(pulledCopies ? { pulledCopies } : {}),
  }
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
      importedCopyIdsByItem: {},
      appliedOpIds: [],
      pendingAckOpIds: [],
      pendingToBuyBatches: [],
      pendingDeckUpdateBatches: [],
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
      ? parsed.importedCopyIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : []
    const importedCopyIdsByItem: Record<string, string[]> = {}
    if (parsed.importedCopyIdsByItem && typeof parsed.importedCopyIdsByItem === "object") {
      for (const [itemId, ids] of Object.entries(parsed.importedCopyIdsByItem)) {
        if (!Array.isArray(ids)) continue
        importedCopyIdsByItem[itemId] = ids.filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        )
      }
    }
    const appliedOpIds = Array.isArray(parsed.appliedOpIds)
      ? parsed.appliedOpIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : []
    const pendingAckOpIds = Array.isArray(parsed.pendingAckOpIds)
      ? parsed.pendingAckOpIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : []
    const itemSnapshots = Array.isArray(parsed.pendingClaim?.itemSnapshots)
      ? parsed.pendingClaim.itemSnapshots
          .map(sanitizeItemSnapshot)
          .filter((item): item is PullListItem => item !== undefined)
      : undefined
    const pendingClaim =
      parsed.pendingClaim &&
      typeof parsed.pendingClaim === "object" &&
      typeof parsed.pendingClaim.operationId === "string" &&
      typeof parsed.pendingClaim.place === "string" &&
      Array.isArray(parsed.pendingClaim.requests)
        ? {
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
            ...(typeof parsed.pendingClaim.updateDeckList === "boolean"
              ? { updateDeckList: parsed.pendingClaim.updateDeckList }
              : {}),
            ...(itemSnapshots && itemSnapshots.length > 0 ? { itemSnapshots } : {}),
          }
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
    const pendingDeckUpdateBatches: PendingDeckUpdateBatch[] = []
    if (Array.isArray(parsed.pendingDeckUpdateBatches)) {
      for (const batch of parsed.pendingDeckUpdateBatches) {
        if (
          batch &&
          typeof batch === "object" &&
          typeof batch.operationId === "string" &&
          batch.operationId.length > 0 &&
          Array.isArray(batch.changes)
        ) {
          const changes = batch.changes.filter(isValidDeckChange)
          if (changes.length > 0) {
            pendingDeckUpdateBatches.push({
              operationId: batch.operationId,
              changes,
            })
          }
        }
      }
    }
    return {
      importedByItem,
      importedCopyIds,
      importedCopyIdsByItem,
      appliedOpIds,
      ...(pendingClaim ? { pendingClaim } : {}),
      pendingAckOpIds,
      pendingToBuyBatches,
      pendingDeckUpdateBatches,
    }
  } catch {
    return {
      importedByItem: {},
      importedCopyIds: [],
      importedCopyIdsByItem: {},
      appliedOpIds: [],
      pendingAckOpIds: [],
      pendingToBuyBatches: [],
      pendingDeckUpdateBatches: [],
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
    Object.keys(ledger.importedCopyIdsByItem ?? {}).length === 0 &&
    ledger.appliedOpIds.length === 0 &&
    !ledger.pendingClaim &&
    ledger.pendingAckOpIds.length === 0 &&
    ledger.pendingToBuyBatches.length === 0 &&
    ledger.pendingDeckUpdateBatches.length === 0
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

function blockedDeckAckIds(ledger: PullListImportLedger): Set<string> {
  return new Set(ledger.pendingDeckUpdateBatches.map((batch) => batch.operationId))
}

export async function flushPendingPullListAcks(
  token: string,
  ackImport: AckImportFn,
): Promise<void> {
  const startingScope = currentCollectionScope()
  const initialLedger = readPullListImportLedger(token, startingScope)
  const pendingDeckOpIds = blockedDeckAckIds(initialLedger)
  const pendingOpIds = initialLedger.pendingAckOpIds.filter((id) => !pendingDeckOpIds.has(id))
  if (pendingOpIds.length === 0) return

  let changed = false
  for (const operationId of pendingOpIds) {
    if (currentCollectionScope() !== startingScope) break
    const currentLedger = readPullListImportLedger(token, startingScope)
    if (blockedDeckAckIds(currentLedger).has(operationId)) {
      continue
    }
    const flightKey = `${startingScope}:${token}:${operationId}`
    if (inFlightAckKeys.has(flightKey) || inFlightDeckUpdatePromises.has(flightKey)) continue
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

export function pendingPullListDeckUpdateCount(token: string): number {
  return readPullListImportLedger(token).pendingDeckUpdateBatches.reduce(
    (sum, batch) => sum + batch.changes.reduce((batchSum, change) => batchSum + change.quantity, 0),
    0,
  )
}

export function clearPendingPullListDeckUpdates(token: string, ackImport?: AckImportFn): void {
  const scope = currentCollectionScope()
  const ledger = readPullListImportLedger(token, scope)
  if (ledger.pendingDeckUpdateBatches.length === 0) return
  const discardedIds = ledger.pendingDeckUpdateBatches.map((batch) => batch.operationId)
  const inFlightForToken: Promise<unknown>[] = []
  let hasImmediate = false
  for (const opId of discardedIds) {
    const flightKey = `${scope}:${token}:${opId}`
    const inflight = inFlightDeckUpdatePromises.get(flightKey)
    if (inflight) {
      inFlightForToken.push(inflight)
    } else {
      hasImmediate = true
    }
  }
  const nextPendingAckOpIds = [...ledger.pendingAckOpIds]
  for (const opId of discardedIds) {
    if (!nextPendingAckOpIds.includes(opId)) nextPendingAckOpIds.push(opId)
  }
  writePullListImportLedger(
    token,
    {
      ...ledger,
      pendingDeckUpdateBatches: [],
      pendingAckOpIds: nextPendingAckOpIds,
    },
    scope,
  )
  notifyLedger()
  if (ackImport && hasImmediate) {
    void flushPendingPullListAcks(token, ackImport)
  }
  if (inFlightForToken.length > 0 && ackImport) {
    void Promise.allSettled(inFlightForToken).then(() => {
      if (currentCollectionScope() !== scope) return
      void flushPendingPullListAcks(token, ackImport)
    })
  }
}

export async function flushPendingPullListDeckUpdates(
  token: string,
  applyDeckUpdates: ApplyDeckUpdatesFn,
  ackImport?: AckImportFn,
): Promise<{ updatedCount: number; failed: boolean }> {
  const startingScope = currentCollectionScope()
  const batches = readPullListImportLedger(token, startingScope).pendingDeckUpdateBatches
  if (batches.length === 0) return { updatedCount: 0, failed: false }

  let updatedCount = 0
  let failed = false
  let changed = false

  for (const batch of batches) {
    if (currentCollectionScope() !== startingScope) break
    const flightKey = `${startingScope}:${token}:${batch.operationId}`
    let inflight = inFlightDeckUpdatePromises.get(flightKey)
    if (!inflight) {
      const currentLedger = readPullListImportLedger(token, startingScope)
      if (
        !currentLedger.pendingDeckUpdateBatches.some(
          (candidate) => candidate.operationId === batch.operationId,
        )
      ) {
        continue
      }
      inflight = (async () => {
        try {
          const updated = await applyDeckUpdates({
            operationId: batch.operationId,
            changes: batch.changes,
          })
          if (updated.status !== "updated") {
            return { updatedCount: 0, failed: true }
          }
          const latest = readPullListImportLedger(token, startingScope)
          const batchIndex = latest.pendingDeckUpdateBatches.findIndex(
            (candidate) => candidate.operationId === batch.operationId,
          )
          let retainedChanges: PullListDeckChange[] = []
          if (updated.skippedCount > 0) {
            if (Array.isArray(updated.skippedIndexes)) {
              const skippedSet = new Set(updated.skippedIndexes)
              retainedChanges = batch.changes.filter((_, index) => skippedSet.has(index))
            } else if (updated.appliedCount === 0) {
              retainedChanges = batch.changes
            }
          }
          const nextPending =
            batchIndex === -1
              ? latest.pendingDeckUpdateBatches
              : retainedChanges.length > 0
                ? latest.pendingDeckUpdateBatches.map((candidate, index) =>
                    index === batchIndex
                      ? { operationId: randomUUID(), changes: retainedChanges }
                      : candidate,
                  )
                : latest.pendingDeckUpdateBatches.filter(
                    (candidate) => candidate.operationId !== batch.operationId,
                  )
          const nextPendingAckOpIds = latest.pendingAckOpIds.includes(batch.operationId)
            ? latest.pendingAckOpIds
            : [...latest.pendingAckOpIds, batch.operationId]
          if (
            nextPending !== latest.pendingDeckUpdateBatches ||
            nextPendingAckOpIds.length !== latest.pendingAckOpIds.length
          ) {
            writePullListImportLedger(
              token,
              {
                ...latest,
                pendingDeckUpdateBatches: nextPending,
                pendingAckOpIds: nextPendingAckOpIds,
              },
              startingScope,
            )
            changed = true
          }
          inFlightDeckUpdatePromises.delete(flightKey)
          if (ackImport && currentCollectionScope() === startingScope) {
            await flushPendingPullListAcks(token, ackImport)
          }
          return {
            updatedCount: updated.appliedCount,
            failed: updated.skippedCount > 0,
          }
        } catch {
          return { updatedCount: 0, failed: true }
        } finally {
          inFlightDeckUpdatePromises.delete(flightKey)
        }
      })()
      inFlightDeckUpdatePromises.set(flightKey, inflight)
    }
    const result = await inflight
    updatedCount += result.updatedCount
    if (result.failed) failed = true
  }

  if (changed && currentCollectionScope() === startingScope) notifyLedger()
  return { updatedCount, failed }
}

export function selectUnimportedCopies(
  item: PullListItem,
  quantity: number,
  importedCount: number,
  importedCopyIds: ReadonlySet<string>,
  hasAuthoritativeCopyIds = false,
): PullListPulledCopy[] {
  const allCopies = item.pulledCopies ?? []
  if (allCopies.length === 0 || quantity <= 0) return []
  let knownImportedCount = 0
  const remaining: PullListPulledCopy[] = []
  for (const copy of allCopies) {
    if (importedCopyIds.has(copy.id)) {
      knownImportedCount += 1
    } else {
      remaining.push(copy)
    }
  }
  if (hasAuthoritativeCopyIds) {
    return remaining.slice(0, quantity)
  }
  const extraRemoteImported = Math.max(0, importedCount - knownImportedCount)
  const unscannedCount = Math.max(0, item.pulled - allCopies.length)
  const remoteConsumedCopies = Math.max(0, extraRemoteImported - unscannedCount)
  return remaining.slice(remoteConsumedCopies, remoteConsumedCopies + quantity)
}

export function unimportedPullListItems(
  token: string,
  items: readonly PullListItem[],
  serverImported?: readonly ServerImportedCount[],
): UnimportedPullListItem[] {
  const ledger = readPullListImportLedger(token)
  const imported = mergedImportedByItem(token, serverImported)
  const serverByItem = new Map((serverImported ?? []).map((entry) => [entry.itemId, entry]))
  const localCopyIdsByItem = ledger.importedCopyIdsByItem ?? {}
  const globalLocalCopyIds = new Set(ledger.importedCopyIds)
  const result: UnimportedPullListItem[] = []
  for (const item of items) {
    const importedCount = imported[item.id] ?? 0
    const serverEntry = serverByItem.get(item.id)
    const localItemCopyIds = localCopyIdsByItem[item.id]
    let knownCopyIds: Set<string> | undefined
    if (serverEntry !== undefined) {
      if (serverEntry.copyIds !== undefined || serverEntry.copyTracked) {
        knownCopyIds = new Set(serverEntry.copyIds ?? [])
        if (localItemCopyIds) {
          for (const copyId of localItemCopyIds) knownCopyIds.add(copyId)
        }
        for (const copy of item.pulledCopies ?? []) {
          if (globalLocalCopyIds.has(copy.id)) knownCopyIds.add(copy.id)
        }
      }
    } else if (localItemCopyIds !== undefined || importedCount === 0) {
      knownCopyIds = new Set(localItemCopyIds ?? [])
      for (const copy of item.pulledCopies ?? []) {
        if (globalLocalCopyIds.has(copy.id)) knownCopyIds.add(copy.id)
      }
    }
    const plan = planPullListItemImport({
      item,
      upToPulled: item.pulled,
      importedCount,
      knownCopyIds,
    })
    if (plan.delta > 0) {
      result.push({
        item,
        quantity: plan.delta,
        copies: plan.copies,
        ...(plan.inferredLegacyCopyIds.length > 0
          ? { inferredLegacyCopyIds: plan.inferredLegacyCopyIds }
          : {}),
      })
    }
  }
  return result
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

const KNOWN_FINISHES: ReadonlySet<string> = new Set<CardFinish>([
  "nonfoil",
  "foil",
  "etched",
  "reverse_holo",
  "first_ed",
])

function validFinish(finish: string | undefined): CardFinish | undefined {
  if (!finish) return undefined
  return KNOWN_FINISHES.has(finish) ? (finish as CardFinish) : undefined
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
  if (firstAlready) return { kind: "already", item: firstAlready }

  const sameCardOpen = requested.find(
    (item) =>
      item.pulled < item.quantity &&
      ((scan.cardId && item.cardId === scan.cardId) || (key && nameSearchKey(item.name) === key)),
  )
  return sameCardOpen
    ? { kind: "notFound", suggestedReplaceItem: sameCardOpen }
    : { kind: "notFound" }
}

function findExactSetCollectorPrinting(
  candidates: readonly CatalogPrinting[],
  setCode: string | undefined,
  collectorNumber: string | undefined,
): CatalogPrinting | undefined {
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
  return matches.find((candidate) => !candidate.variant) ?? matches[0]
}

export function resolveCopyCatalogPrinting(
  game: string,
  copyName: string,
  copy: Pick<PullListPulledCopy, "printingId" | "setCode" | "collectorNumber">,
): CatalogPrinting | undefined {
  if (copy.printingId) return catalogDb.getPrinting(game, copy.printingId)
  if (!copy.setCode && !copy.collectorNumber) return undefined
  const candidates = catalogDb.findPrintingsByName(game, normalizePrintingName(copyName))
  return findExactSetCollectorPrinting(candidates, copy.setCode, copy.collectorNumber)
}

function resolveSinglePullListCopyInput(
  game: string,
  item: PullListItem,
  copy: PullListPulledCopy,
  capabilities: SystemCommerceCapabilities,
): AddCollectionCardInput {
  const copyName = copy.name ?? item.name
  const isDifferentCard = Boolean(
    copy.name && nameSearchKey(copy.name) !== nameSearchKey(item.name),
  )
  const copyHasOwnSetOrCollector = Boolean(copy.setCode || copy.collectorNumber)
  const copyHasDifferentCardId = Boolean(copy.cardId && copy.cardId !== item.cardId)
  const canInheritItemPrinting =
    !isDifferentCard &&
    !copyHasDifferentCardId &&
    !item.offered &&
    !copy.printingId &&
    !copyHasOwnSetOrCollector
  const catalogPrinting = resolveCopyCatalogPrinting(game, copyName, copy)
  const fallbackNameKey = normalizePrintingName(copyName) || copyName.trim().toLowerCase()
  const fallbackSet = (copy.setCode ?? "").trim().toLowerCase()
  const fallbackCollector = (copy.collectorNumber ?? "").trim().toLowerCase()
  const fallbackPrintingId =
    fallbackSet || fallbackCollector
      ? `name:${fallbackNameKey}:${fallbackSet}:${fallbackCollector}`
      : `name:${fallbackNameKey}`
  const samePrintingAsItem =
    !isDifferentCard &&
    !copyHasDifferentCardId &&
    (!copy.printingId || !item.printingId || copy.printingId === item.printingId) &&
    (!copy.setCode ||
      !item.setCode ||
      copy.setCode.trim().toLowerCase() === item.setCode.trim().toLowerCase()) &&
    (!copy.collectorNumber ||
      !item.collectorNumber ||
      copy.collectorNumber.trim().toLowerCase() === item.collectorNumber.trim().toLowerCase()) &&
    (canInheritItemPrinting ||
      Boolean(copy.printingId && item.printingId && copy.printingId === item.printingId) ||
      Boolean(
        !copy.printingId &&
        ((copy.setCode && item.setCode) || (copy.collectorNumber && item.collectorNumber)),
      ))
  const confirmedSamePrintingAsItem =
    samePrintingAsItem &&
    (canInheritItemPrinting ||
      Boolean(copy.printingId && item.printingId && copy.printingId === item.printingId) ||
      Boolean(
        !copy.printingId &&
        copy.setCode &&
        item.setCode &&
        copy.collectorNumber &&
        item.collectorNumber,
      ))
  const canInheritItemCardId = capabilities.printingLevelIdentity
    ? confirmedSamePrintingAsItem
    : !isDifferentCard && (!copy.printingId || copy.printingId === item.printingId)
  const cardId =
    catalogPrinting?.cardId ??
    copy.cardId ??
    (canInheritItemCardId ? item.cardId : undefined) ??
    (capabilities.printingLevelIdentity ? fallbackPrintingId : `name:${fallbackNameKey}`)
  const printingId =
    catalogPrinting?.printingId ??
    copy.printingId ??
    (canInheritItemPrinting ? item.printingId : undefined) ??
    fallbackPrintingId
  const setCode =
    catalogPrinting?.setCode ?? copy.setCode ?? (canInheritItemPrinting ? (item.setCode ?? "") : "")
  const collectorNumber =
    catalogPrinting?.collectorNumber ??
    copy.collectorNumber ??
    (canInheritItemPrinting ? (item.collectorNumber ?? "") : "")
  const condition = validCondition(copy.condition ?? item.condition)
  const finish = validFinish(copy.finish) ?? preferredFinish(catalogPrinting, capabilities)
  const imageUrl =
    copy.imageUrl ?? catalogPrinting?.imageUrl ?? (samePrintingAsItem ? item.imageUrl : undefined)
  const smallImageUrl =
    copy.smallImageUrl ??
    catalogPrinting?.smallImageUrl ??
    (samePrintingAsItem ? item.smallImageUrl : undefined)

  return {
    game,
    cardId,
    printingId,
    name: catalogPrinting?.name ?? copyName,
    setCode,
    collectorNumber,
    finish,
    ...(condition ? { condition } : {}),
    ...(copy.language ? { language: copy.language } : {}),
    quantity: 1,
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
  }
}

export function resolvePullListCollectionInputs(
  game: string,
  entries: readonly UnimportedPullListItem[],
): AddCollectionCardInput[] {
  const active = entries.filter((entry) => entry.quantity > 0)
  if (active.length === 0) return []
  const capabilities = systemCommerceCapabilities(game)

  const results: AddCollectionCardInput[] = []
  const fallbackEntries: { item: PullListItem; quantity: number }[] = []

  for (const entry of active) {
    const selectedCopies = (entry.copies ?? []).slice(0, entry.quantity)
    for (const copy of selectedCopies) {
      results.push(resolveSinglePullListCopyInput(game, entry.item, copy, capabilities))
    }
    const remainingQty = entry.quantity - selectedCopies.length
    if (remainingQty > 0) {
      fallbackEntries.push({ item: entry.item, quantity: remainingQty })
    }
  }

  if (fallbackEntries.length === 0) return results

  const resolved = resolveCardPrintings(
    game,
    fallbackEntries.map(({ item }) => ({
      name: item.name,
      cardId: item.cardId,
      printingId: item.printingId,
      setCode: item.setCode,
      collectorNumber: item.collectorNumber,
    })),
    { match: "keepStated" },
  )

  const statedMetadataNameKeys: string[] = []
  for (const { item } of fallbackEntries) {
    if (!item.printingId && (item.setCode || item.collectorNumber)) {
      const nameKey = normalizePrintingName(item.name)
      if (nameKey) statedMetadataNameKeys.push(nameKey)
    }
  }
  const byNameForStated =
    statedMetadataNameKeys.length > 0
      ? catalogDb.findPrintingsByNamesBatch(game, statedMetadataNameKeys)
      : new Map<string, CatalogPrinting[]>()

  for (let index = 0; index < fallbackEntries.length; index += 1) {
    const { item, quantity } = fallbackEntries[index]
    const match = resolved[index]
    const condition = validCondition(item.condition)
    const hasStatedSetOrCollector = Boolean(
      !item.printingId && (item.setCode || item.collectorNumber),
    )

    if (hasStatedSetOrCollector) {
      const candidates = byNameForStated.get(match.nameKey) ?? []
      const exact = findExactSetCollectorPrinting(candidates, item.setCode, item.collectorNumber)
      if (exact) {
        results.push({
          game,
          cardId: exact.cardId,
          printingId: exact.printingId,
          name: exact.name,
          setCode: exact.setCode,
          collectorNumber: exact.collectorNumber,
          finish: preferredFinish(exact, capabilities),
          ...(condition ? { condition } : {}),
          quantity,
          imageUrl: exact.imageUrl ?? item.imageUrl,
          smallImageUrl: exact.smallImageUrl ?? item.smallImageUrl,
        })
        continue
      }
      const setPart = item.setCode?.trim().toLowerCase() ?? ""
      const collectorPart = item.collectorNumber?.trim().toLowerCase() ?? ""
      const fallbackNameKey = match.nameKey || item.name.trim().toLowerCase()
      results.push({
        game,
        cardId: item.cardId ?? `name:${fallbackNameKey}`,
        printingId: `stated:${fallbackNameKey}:${setPart}:${collectorPart}`,
        name: item.name,
        setCode: item.setCode ?? "",
        collectorNumber: item.collectorNumber ?? "",
        finish: preferredFinish(undefined, capabilities),
        ...(condition ? { condition } : {}),
        quantity,
        imageUrl: item.imageUrl,
        smallImageUrl: item.smallImageUrl,
      })
      continue
    }

    const printing = match.printing
    const fallbackNameKey = match.nameKey || item.name.trim().toLowerCase()
    results.push({
      game,
      cardId: printing?.cardId ?? item.cardId ?? `name:${fallbackNameKey}`,
      printingId: printing?.printingId ?? match.statedId ?? `name:${fallbackNameKey}`,
      name: printing?.name ?? item.name,
      setCode: printing?.setCode ?? item.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? item.collectorNumber ?? "",
      finish: preferredFinish(printing, capabilities),
      ...(condition ? { condition } : {}),
      quantity,
      imageUrl: printing?.imageUrl ?? item.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? item.smallImageUrl,
    })
  }

  return results
}

function resolveDeckChangePrinting(
  game: string,
  copyName: string,
  copy: Pick<PullListPulledCopy, "cardId" | "printingId" | "setCode" | "collectorNumber">,
): CatalogPrinting | undefined {
  const exact = resolveCopyCatalogPrinting(game, copyName, copy)
  if (exact) return exact
  if (copy.printingId || copy.setCode || copy.collectorNumber) return undefined
  const candidates = catalogDb.findPrintingsByName(game, normalizePrintingName(copyName))
  const scoped = copy.cardId
    ? candidates.filter((candidate) => candidate.cardId === copy.cardId)
    : candidates
  return scoped.find((candidate) => !candidate.variant) ?? scoped[0]
}

function planPullListDeckChanges(
  game: string,
  entries: readonly UnimportedPullListItem[],
): { changes: PullListDeckChange[]; discardedCount: number } {
  const byKey = new Map<string, PullListDeckChange>()
  let discardedCount = 0
  const push = (change: PullListDeckChange) => {
    if (!hasValidPullListDeckChangeIds(game, change)) {
      discardedCount += change.quantity
      return
    }
    const key = [
      change.kind,
      change.name,
      change.cardId ?? "",
      change.printingId ?? "",
      change.replacedName ?? "",
      change.replacedCardId ?? "",
      change.replacedPrintingId ?? "",
    ].join("|")
    const existing = byKey.get(key)
    if (existing) {
      existing.quantity += change.quantity
    } else {
      byKey.set(key, { ...change })
    }
  }

  const capabilities = systemCommerceCapabilities(game)
  for (const entry of entries) {
    if (entry.quantity <= 0) continue
    const { item } = entry
    const selectedCopies = (entry.copies ?? []).slice(0, entry.quantity)

    if (item.offered) {
      for (const copy of selectedCopies) {
        const copyName = copy.name ?? item.name
        const isDifferentCard = Boolean(
          copy.name && nameSearchKey(copy.name) !== nameSearchKey(item.name),
        )
        const copyHasOwnSetOrCollector = Boolean(copy.setCode || copy.collectorNumber)
        const printing = resolveDeckChangePrinting(game, copyName, copy)
        const canFallbackItem =
          !isDifferentCard &&
          !copy.printingId &&
          !copyHasOwnSetOrCollector &&
          (item.pulledCopies?.length ?? 0) <= 1
        const confirmedSameOfferedPrinting =
          !isDifferentCard &&
          (!copy.printingId || !item.printingId || copy.printingId === item.printingId) &&
          (!copy.setCode ||
            !item.setCode ||
            copy.setCode.trim().toLowerCase() === item.setCode.trim().toLowerCase()) &&
          (!copy.collectorNumber ||
            !item.collectorNumber ||
            copy.collectorNumber.trim().toLowerCase() ===
              item.collectorNumber.trim().toLowerCase()) &&
          (canFallbackItem ||
            Boolean(copy.printingId && item.printingId && copy.printingId === item.printingId) ||
            Boolean(
              !copy.printingId &&
              copy.setCode &&
              item.setCode &&
              copy.collectorNumber &&
              item.collectorNumber,
            ))
        const canInheritItemCardId = capabilities.printingLevelIdentity
          ? confirmedSameOfferedPrinting
          : !isDifferentCard && (!copy.printingId || copy.printingId === item.printingId)
        push({
          kind: "add",
          name: printing?.name ?? copyName,
          quantity: 1,
          cardId:
            printing?.cardId ?? copy.cardId ?? (canInheritItemCardId ? item.cardId : undefined),
          printingId:
            printing?.printingId ??
            copy.printingId ??
            (canFallbackItem ? item.printingId : undefined),
          imageUrl:
            copy.imageUrl ?? printing?.imageUrl ?? (canFallbackItem ? item.imageUrl : undefined),
          smallImageUrl:
            copy.smallImageUrl ??
            printing?.smallImageUrl ??
            (canFallbackItem ? item.smallImageUrl : undefined),
        })
      }
      const remaining = entry.quantity - selectedCopies.length
      if (remaining > 0) {
        const printing = resolveDeckChangePrinting(game, item.name, item)
        push({
          kind: "add",
          name: printing?.name ?? item.name,
          quantity: remaining,
          cardId: printing?.cardId ?? item.cardId,
          printingId: printing?.printingId ?? item.printingId,
          imageUrl: printing?.imageUrl ?? item.imageUrl,
          smallImageUrl: printing?.smallImageUrl ?? item.smallImageUrl,
        })
      }
      continue
    }

    for (const copy of selectedCopies) {
      const isRenamed = Boolean(copy.name && nameSearchKey(copy.name) !== nameSearchKey(item.name))
      if (!copy.replacement && !isRenamed) continue
      const copyName = copy.name ?? item.name
      const printing = resolveDeckChangePrinting(game, copyName, copy)
      push({
        kind: "replace",
        name: printing?.name ?? copyName,
        quantity: 1,
        cardId: printing?.cardId ?? copy.cardId,
        printingId: printing?.printingId ?? copy.printingId,
        imageUrl: copy.imageUrl ?? printing?.imageUrl,
        smallImageUrl: copy.smallImageUrl ?? printing?.smallImageUrl,
        replacedName: item.name,
        replacedCardId: item.cardId,
        replacedPrintingId: item.printingId,
      })
    }
  }

  return { changes: [...byKey.values()], discardedCount }
}

export function buildPullListDeckChanges(
  game: string,
  entries: readonly UnimportedPullListItem[],
): PullListDeckChange[] {
  return planPullListDeckChanges(game, entries).changes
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
  granted: readonly UnimportedPullListItem[]
  serverImported?: readonly ServerImportedCount[]
  queueAck?: boolean
  updateDeckList?: boolean
}): {
  importedCount: number
  alreadyApplied: boolean
  appliedEntries: UnimportedPullListItem[]
  discardedDeckChangeCount: number
} {
  let importedCount = 0
  let alreadyApplied = false
  let appliedEntries: UnimportedPullListItem[] = []
  let discardedDeckChangeCount = 0

  localCardDb.transaction(() => {
    const ledger = readPullListImportLedger(args.token)
    const nextImported = { ...ledger.importedByItem }
    const importedCopyIdSet = new Set(ledger.importedCopyIds)
    const nextImportedCopyIdsByItem: Record<string, string[]> = {}
    for (const [itemId, ids] of Object.entries(ledger.importedCopyIdsByItem ?? {})) {
      nextImportedCopyIdsByItem[itemId] = [...ids]
    }
    const recordItemCopyIds = (itemId: string, ids: readonly string[], markTracked = false) => {
      if (ids.length === 0) {
        if (markTracked && nextImportedCopyIdsByItem[itemId] === undefined) {
          nextImportedCopyIdsByItem[itemId] = []
        }
        return
      }
      const existing = new Set(nextImportedCopyIdsByItem[itemId] ?? [])
      for (const copyId of ids) {
        existing.add(copyId)
        importedCopyIdSet.add(copyId)
      }
      nextImportedCopyIdsByItem[itemId] = [...existing]
    }
    const nextPendingAckOpIds =
      args.queueAck && !ledger.pendingAckOpIds.includes(args.operationId)
        ? [...ledger.pendingAckOpIds, args.operationId]
        : ledger.pendingAckOpIds
    const mergeServerImported = () => {
      if (!args.serverImported) return
      for (const entry of args.serverImported) {
        if (entry.quantity > 0) {
          nextImported[entry.itemId] = Math.max(
            nextImported[entry.itemId] ?? 0,
            Math.floor(entry.quantity),
          )
        }
        if (entry.copyIds || entry.copyTracked) {
          recordItemCopyIds(entry.itemId, entry.copyIds ?? [], Boolean(entry.copyTracked))
        }
      }
    }

    if (ledger.appliedOpIds.includes(args.operationId)) {
      alreadyApplied = true
      mergeServerImported()
      const nextLedger: PullListImportLedger = {
        importedByItem: nextImported,
        importedCopyIds: [...importedCopyIdSet],
        importedCopyIdsByItem: nextImportedCopyIdsByItem,
        appliedOpIds: ledger.appliedOpIds,
        ...(ledger.pendingClaim && ledger.pendingClaim.operationId !== args.operationId
          ? { pendingClaim: ledger.pendingClaim }
          : {}),
        pendingAckOpIds: nextPendingAckOpIds,
        pendingToBuyBatches: ledger.pendingToBuyBatches,
        pendingDeckUpdateBatches: ledger.pendingDeckUpdateBatches,
      }
      writePullListImportLedger(args.token, nextLedger)
      return
    }

    const serverByItem = new Map((args.serverImported ?? []).map((entry) => [entry.itemId, entry]))
    const activeGranted = args.granted
      .filter((entry) => entry.quantity > 0)
      .map((entry) => {
        if (entry.copies !== undefined) return { ...entry, copies: entry.copies }
        const serverEntry = serverByItem.get(entry.item.id)
        const priorImportedCount = Math.max(
          ledger.importedByItem[entry.item.id] ?? 0,
          serverEntry ? Math.max(0, Math.floor(serverEntry.quantity) - entry.quantity) : 0,
        )
        const copies = selectUnimportedCopies(
          entry.item,
          entry.quantity,
          priorImportedCount,
          importedCopyIdSet,
          serverEntry === undefined,
        )
        return { ...entry, copies }
      })
    appliedEntries = activeGranted
    const inputs =
      activeGranted.length > 0 ? resolvePullListCollectionInputs(args.game, activeGranted) : []
    const batchDeductions: PendingToBuyDeduction[] = []

    for (const { item, quantity, copies, inferredLegacyCopyIds } of activeGranted) {
      nextImported[item.id] = (nextImported[item.id] ?? 0) + quantity
      recordItemCopyIds(
        item.id,
        [...(inferredLegacyCopyIds ?? []), ...copies.map((copy) => copy.id)],
        true,
      )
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
    mergeServerImported()

    const nextPendingBatches =
      batchDeductions.length > 0
        ? [
            ...ledger.pendingToBuyBatches,
            { batchId: args.operationId, deductions: batchDeductions },
          ]
        : ledger.pendingToBuyBatches

    const plannedDeckChanges =
      args.updateDeckList && activeGranted.length > 0
        ? planPullListDeckChanges(args.game, activeGranted)
        : { changes: [], discardedCount: 0 }
    const deckChanges = plannedDeckChanges.changes
    discardedDeckChangeCount = plannedDeckChanges.discardedCount
    const nextPendingDeckUpdates = [...ledger.pendingDeckUpdateBatches]
    if (deckChanges.length > 0) {
      const existingDeckOpIds = new Set(nextPendingDeckUpdates.map((batch) => batch.operationId))
      const chunkCount = Math.ceil(deckChanges.length / MAX_PULL_LIST_ITEMS)
      for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
        const chunk = deckChanges.slice(
          chunkIndex * MAX_PULL_LIST_ITEMS,
          (chunkIndex + 1) * MAX_PULL_LIST_ITEMS,
        )
        const batchOpId = `${args.operationId}:deck:${chunkIndex}`
        if (existingDeckOpIds.has(batchOpId)) continue
        existingDeckOpIds.add(batchOpId)
        nextPendingDeckUpdates.push({
          operationId: batchOpId,
          changes: chunk,
        })
      }
    }

    const nextLedger: PullListImportLedger = {
      importedByItem: nextImported,
      importedCopyIds: [...importedCopyIdSet],
      importedCopyIdsByItem: nextImportedCopyIdsByItem,
      appliedOpIds: [...ledger.appliedOpIds, args.operationId],
      ...(ledger.pendingClaim && ledger.pendingClaim.operationId !== args.operationId
        ? { pendingClaim: ledger.pendingClaim }
        : {}),
      pendingAckOpIds: nextPendingAckOpIds,
      pendingToBuyBatches: nextPendingBatches,
      pendingDeckUpdateBatches: nextPendingDeckUpdates,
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
    } else {
      writePullListImportLedger(args.token, nextLedger)
    }
  })

  notifyLedger()
  return { importedCount, alreadyApplied, appliedEntries, discardedDeckChangeCount }
}

export class PullListToBuySyncError extends Error {
  importedCount: number

  constructor(importedCount: number, cause: unknown) {
    super(cause instanceof Error ? cause.message : "Failed to update To buy list")
    this.name = "PullListToBuySyncError"
    this.importedCount = importedCount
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
  applyDeckUpdates?: ApplyDeckUpdatesFn
  updateDeckList?: boolean
}): Promise<{
  importedCount: number
  reconciledPending: boolean
  deckUpdatedCount: number
  deckUpdateFailed: boolean
}> {
  const startingScope = currentCollectionScope()
  let importedCount = 0
  let appliedEntries: UnimportedPullListItem[] = []
  let discardedDeckChangeCount = 0
  let shouldUpdateDeck = Boolean(args.applyDeckUpdates && args.updateDeckList)

  if (args.claimImport) {
    if (args.ackImport) {
      await flushPendingPullListAcks(args.token, args.ackImport)
      if (currentCollectionScope() !== startingScope) {
        return {
          importedCount: 0,
          reconciledPending: false,
          deckUpdatedCount: 0,
          deckUpdateFailed: false,
        }
      }
    }

    const ledger = readPullListImportLedger(args.token)
    let claim = ledger.pendingClaim
    if (!claim) {
      const selected = args.selections.filter(
        (selection) => selection.quantity > 0 && selection.item.pulled > 0,
      )
      const requests: PullListClaimRequest[] = selected.map(({ item }) => ({
        itemId: item.id,
        upToPulled: item.pulled,
      }))
      if (requests.length > 0) {
        const itemSnapshots = selected.map(({ item }) => item)
        claim = {
          operationId: randomUUID(),
          place: args.place,
          requests,
          ...(args.updateDeckList ? { updateDeckList: true } : {}),
          ...(itemSnapshots.length > 0 ? { itemSnapshots } : {}),
        }
        writePullListImportLedger(args.token, {
          ...ledger,
          pendingClaim: claim,
        })
        notifyLedger()
      }
    }

    if (claim) {
      shouldUpdateDeck = Boolean(args.applyDeckUpdates && claim.updateDeckList)
      const claimed = await args.claimImport({
        operationId: claim.operationId,
        requests: claim.requests,
      })
      if (currentCollectionScope() !== startingScope) {
        return {
          importedCount: 0,
          reconciledPending: false,
          deckUpdatedCount: 0,
          deckUpdateFailed: false,
        }
      }
      const itemById = new Map(args.items.map((item) => [item.id, item]))
      const snapshotById = new Map((claim.itemSnapshots ?? []).map((item) => [item.id, item]))
      const grantedItems: UnimportedPullListItem[] = []
      for (const entry of claimed.granted) {
        if (entry.quantity <= 0) continue
        const currentItem = itemById.get(entry.itemId)
        const snapshotItem = snapshotById.get(entry.itemId)
        const item = snapshotItem ?? currentItem
        if (!item) {
          throw new Error(`Missing pull list item metadata for claimed item ${entry.itemId}`)
        }
        if (entry.copyIds && entry.copyIds.length > 0) {
          const grantedCopiesById = new Map((entry.copies ?? []).map((copy) => [copy.id, copy]))
          const snapshotCopiesById = new Map(
            (snapshotItem?.pulledCopies ?? []).map((copy) => [copy.id, copy]),
          )
          const currentCopiesById = new Map(
            (currentItem?.pulledCopies ?? []).map((copy) => [copy.id, copy]),
          )
          const resolvedCopies: PullListPulledCopy[] = []
          for (const copyId of entry.copyIds.slice(0, entry.quantity)) {
            const copy =
              grantedCopiesById.get(copyId) ??
              snapshotCopiesById.get(copyId) ??
              currentCopiesById.get(copyId)
            if (!copy) {
              throw new Error(`Missing pull list copy metadata for claimed copy ${copyId}`)
            }
            resolvedCopies.push(copy)
          }
          grantedItems.push({
            item,
            quantity: entry.quantity,
            copies: resolvedCopies,
          })
        } else {
          grantedItems.push({
            item,
            quantity: entry.quantity,
            copies: [],
          })
        }
      }
      const committed = commitPullListOperation({
        token: args.token,
        title: args.title,
        game: args.game,
        sourceDeckKey: args.sourceDeckKey,
        place: claim.place,
        operationId: claimed.operationId,
        granted: grantedItems,
        serverImported: claimed.imported,
        queueAck: Boolean(args.ackImport),
        updateDeckList: shouldUpdateDeck,
      })
      importedCount = committed.importedCount
      appliedEntries = committed.appliedEntries
      discardedDeckChangeCount = committed.discardedDeckChangeCount
    }
  } else {
    const ledger = readPullListImportLedger(args.token)
    const localCopyIdsByItem = ledger.importedCopyIdsByItem ?? {}
    const globalLocalCopyIds = new Set(ledger.importedCopyIds)
    const clamped: UnimportedPullListItem[] = []
    for (const selection of args.selections) {
      const importedCount = ledger.importedByItem[selection.item.id] ?? 0
      const localItemCopyIds = localCopyIdsByItem[selection.item.id]
      const knownCopyIds =
        localItemCopyIds !== undefined || importedCount === 0
          ? new Set([
              ...(localItemCopyIds ?? []),
              ...(selection.item.pulledCopies ?? [])
                .map((copy) => copy.id)
                .filter((id) => globalLocalCopyIds.has(id)),
            ])
          : undefined
      const plan = planPullListItemImport({
        item: selection.item,
        upToPulled: selection.item.pulled,
        importedCount,
        knownCopyIds,
      })
      const quantity = Math.min(plan.delta, Math.max(0, Math.floor(selection.quantity)))
      if (quantity > 0) {
        const excludedIds = knownCopyIds ?? new Set(plan.inferredLegacyCopyIds)
        const copies = selection.copies
          ? selection.copies.filter((copy) => !excludedIds.has(copy.id)).slice(0, quantity)
          : plan.copies.slice(0, quantity)
        clamped.push({
          item: selection.item,
          quantity,
          copies,
          ...(plan.inferredLegacyCopyIds.length > 0
            ? { inferredLegacyCopyIds: plan.inferredLegacyCopyIds }
            : {}),
        })
      }
    }
    if (clamped.length > 0) {
      const committed = commitPullListOperation({
        token: args.token,
        title: args.title,
        game: args.game,
        sourceDeckKey: args.sourceDeckKey,
        place: args.place,
        operationId: randomUUID(),
        granted: clamped,
        updateDeckList: shouldUpdateDeck,
      })
      importedCount = committed.importedCount
      appliedEntries = committed.appliedEntries
      discardedDeckChangeCount = committed.discardedDeckChangeCount
    }
  }

  void appliedEntries
  let deckUpdatedCount = 0
  let deckUpdateFailed = discardedDeckChangeCount > 0
  if (args.applyDeckUpdates && currentCollectionScope() === startingScope) {
    const flushed = await flushPendingPullListDeckUpdates(
      args.token,
      args.applyDeckUpdates,
      args.ackImport,
    )
    deckUpdatedCount = flushed.updatedCount
    deckUpdateFailed = flushed.failed || discardedDeckChangeCount > 0
  }

  let reconciledPending = false
  let toBuyError: unknown
  let toBuyFailed = false
  if (currentCollectionScope() === startingScope) {
    try {
      reconciledPending = reconcilePendingPullListToBuy(args.token, args.game, args.reconcileToBuy)
    } catch (cause) {
      toBuyFailed = true
      toBuyError = cause
    }
  }
  if (args.claimImport && args.ackImport && currentCollectionScope() === startingScope) {
    await flushPendingPullListAcks(args.token, args.ackImport)
  }
  if (toBuyFailed) {
    throw new PullListToBuySyncError(importedCount, toBuyError)
  }
  return { importedCount, reconciledPending, deckUpdatedCount, deckUpdateFailed }
}

function formatFinishLabel(finish: string | undefined): string {
  if (!finish || !KNOWN_FINISHES.has(finish)) return ""
  return translate(`decks:cardScan.finish.${finish as CardFinish}`)
}

function formatConditionLabel(condition: string | undefined): string {
  if (!condition || !(condition in CONDITION_MULTIPLIERS)) return ""
  return translate(`decks:cardScan.condition.${condition as CardCondition}`)
}

export function formatPullListCopiesSummary(
  item: PullListItem,
  copies?: readonly PullListPulledCopy[],
  options?: { omitReplacementName?: boolean },
): string {
  const hasExplicitCopies = copies !== undefined
  const sourceCopies = hasExplicitCopies ? copies : item.pulledCopies
  const itemKey = nameSearchKey(item.name)
  const grouped = new Map<string, { label: string; count: number }>()
  let overflowCount = 0
  const appendGroup = (
    entry: {
      name?: string
      setCode?: string
      collectorNumber?: string
      finish?: string
      condition?: string
      replacement?: boolean
    },
    count: number,
    allowOverflow = false,
  ) => {
    const hasDifferentName = Boolean(entry.name && nameSearchKey(entry.name) !== itemKey)
    const nameLabel =
      hasDifferentName && entry.name
        ? entry.replacement
          ? options?.omitReplacementName
            ? ""
            : translate("decks:pullList.replacedWith", { card: entry.name })
          : entry.name
        : ""
    const label = joinParts([
      nameLabel,
      entry.setCode ? entry.setCode.toUpperCase() : "",
      entry.collectorNumber ? `#${entry.collectorNumber}` : "",
      formatFinishLabel(entry.finish),
      formatConditionLabel(entry.condition),
    ])
    if (!label) {
      if (allowOverflow && count > 0) overflowCount += count
      return
    }
    const existing = grouped.get(label)
    if (existing) existing.count += count
    else grouped.set(label, { label, count })
  }
  if (sourceCopies && sourceCopies.length > 0) {
    for (const copy of sourceCopies) appendGroup(copy, 1)
  } else if (!hasExplicitCopies && item.copySummary && item.copySummary.length > 0) {
    for (const summary of item.copySummary) appendGroup(summary, summary.count, true)
  } else {
    return ""
  }
  if (grouped.size === 0) return ""
  const parts = [...grouped.values()].map(({ label, count }) =>
    count > 1 ? `${formatCopies(count)} ${label}` : label,
  )
  if (overflowCount > 0) {
    parts.push(translate("decks:issues.more", { count: overflowCount }))
  }
  return joinParts(parts)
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
