import { randomUUID } from "expo-crypto"
import type { FunctionArgs, FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"

import {
  createBinder,
  deckPlace,
  deleteBinderKeepingCards,
  loadCollectionTransferReceipt,
  moveCollectionCopies,
  type MovedCollectionCopy,
} from "@/features/collection/collectionStore"
import { planDeckPlaceMoves, restoreMovedPlaceCopies } from "@/features/collection/deckOwnership"
import { translate } from "@/i18n/translate"
import { convexErrorMessage } from "@/utils/convexError"
import { load, remove, save } from "@/utils/storage"

import { deckCardFields, printingKey, type DeckCard } from "./deckCards"
import type { MoveTargetDeck } from "./DeckMoveSelectedSheet"
import { mergeCardsIntoTargetDeck } from "./deckMultiSelect"
import type { SyncedDeck } from "./decksSync"
import type { VersionCardPayload } from "./decksVersionWrites"
import {
  hasAppliedTransferOp,
  loadGuestDeck,
  saveGuestDeck,
  type GuestDeckPayload,
} from "./guestDeck"
import { isLocalDeckSyncing } from "./localDeckSync"
import { deckCardsFromRows } from "./resolveDeckView"
import type { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"

export type SyncVersionWriteArgs = FunctionArgs<typeof api.decks.syncVersionWrite>
export type SyncVersionWriteResult = FunctionReturnType<typeof api.decks.syncVersionWrite>
export type SyncVersionWriteFn = (args: SyncVersionWriteArgs) => Promise<SyncVersionWriteResult>
export type DeckDetailResult = FunctionReturnType<typeof api.decks.detail>
export type DeckDetailQueryFn = (deckId: Id<"decks">) => Promise<DeckDetailResult>

export type LiveAccountDeckTarget = {
  deckId: string
  deckKey?: string
  name: string
  format: string
  game: string
  updatedAt: number
}

export type SyncedDestinationCommit =
  | {
      status: "ok"
      targetDeckId: Id<"decks">
      targetVersionId: Id<"deckVersions">
      targetDeckKey: string | undefined
      previousCards: DeckCard[]
      newRevision: number
    }
  | { status: "conflict" }
  | { status: "error"; message: string }

export type LocalDestinationCommit =
  | {
      status: "ok"
      targetLocalId: string
      targetDeckKey: string
      previousDeck: GuestDeckPayload
      writtenUpdatedAt: number
    }
  | { status: "error"; message: string }

export type PlaceDestinationCommit =
  | {
      status: "ok"
      targetBinderId: string | undefined
      targetLabel?: string
      createdBinderId?: string
      totalCopies: number
      movedCopies: MovedCollectionCopy[]
    }
  | { status: "empty" }
  | { status: "error"; message: string }

export type TransferredCardDelta = {
  key: string
  quantity: number
}

export type TransferStage = "destination" | "source_removal" | "rolling_back" | "physical_move"

export type PersistedDeckTransfer = {
  schemaVersion: 1
  kind: "deck" | "place"
  stage: TransferStage
  sourceVersionId: string
  sourceExpectedRevision?: number
  sourceOperationId: string
  sourceRemainingCards?: DeckCard[]
  sourceWriteUnknown?: boolean
  remainingSignature?: string
  destinationOperationId: string
  destinationVersionId?: string
  destinationExpectedRevision?: number
  destinationCards?: DeckCard[]
  physicalMoveOperationId?: string
  rollbackOperationId?: string
  rollbackTargetVersionId?: string
  rollbackExpectedRevision?: number
  rollbackPreviousCards?: DeckCard[]
  targetKind: "local" | "synced" | "place"
  targetId?: string
  targetDeckKey?: string
  targetName: string
  deltas: TransferredCardDelta[]
  movingCards: DeckCard[]
  count: number
  createdAt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isDeckCardList(value: unknown): value is DeckCard[] {
  return (
    Array.isArray(value) &&
    value.every(
      (card) =>
        isRecord(card) && typeof card.name === "string" && Number.isSafeInteger(card.quantity),
    )
  )
}

function isDeltaList(value: unknown): value is TransferredCardDelta[] {
  return (
    Array.isArray(value) &&
    value.every(
      (delta) =>
        isRecord(delta) &&
        typeof delta.key === "string" &&
        typeof delta.quantity === "number" &&
        Number.isSafeInteger(delta.quantity) &&
        delta.quantity > 0,
    )
  )
}

function isPersistedDeckTransfer(value: unknown): value is PersistedDeckTransfer {
  return (
    isRecord(value) &&
    value.schemaVersion === 1 &&
    (value.kind === "deck" || value.kind === "place") &&
    (value.stage === "destination" ||
      value.stage === "source_removal" ||
      value.stage === "rolling_back" ||
      value.stage === "physical_move") &&
    typeof value.sourceVersionId === "string" &&
    (value.sourceExpectedRevision === undefined ||
      Number.isSafeInteger(value.sourceExpectedRevision)) &&
    typeof value.sourceOperationId === "string" &&
    (value.sourceRemainingCards === undefined || isDeckCardList(value.sourceRemainingCards)) &&
    (value.sourceWriteUnknown === undefined || typeof value.sourceWriteUnknown === "boolean") &&
    (value.remainingSignature === undefined || typeof value.remainingSignature === "string") &&
    typeof value.destinationOperationId === "string" &&
    (value.destinationVersionId === undefined || typeof value.destinationVersionId === "string") &&
    (value.destinationExpectedRevision === undefined ||
      Number.isSafeInteger(value.destinationExpectedRevision)) &&
    (value.destinationCards === undefined || isDeckCardList(value.destinationCards)) &&
    (value.physicalMoveOperationId === undefined ||
      typeof value.physicalMoveOperationId === "string") &&
    (value.rollbackOperationId === undefined || typeof value.rollbackOperationId === "string") &&
    (value.rollbackTargetVersionId === undefined ||
      typeof value.rollbackTargetVersionId === "string") &&
    (value.rollbackExpectedRevision === undefined ||
      Number.isSafeInteger(value.rollbackExpectedRevision)) &&
    (value.rollbackPreviousCards === undefined || isDeckCardList(value.rollbackPreviousCards)) &&
    (value.targetKind === "local" ||
      value.targetKind === "synced" ||
      value.targetKind === "place") &&
    (value.targetId === undefined || typeof value.targetId === "string") &&
    (value.targetDeckKey === undefined || typeof value.targetDeckKey === "string") &&
    typeof value.targetName === "string" &&
    isDeltaList(value.deltas) &&
    isDeckCardList(value.movingCards) &&
    Number.isSafeInteger(value.count) &&
    Number.isSafeInteger(value.createdAt)
  )
}

export function accountTransferKey(ownerId: string | undefined, deckId: string): string {
  return `scryve.decks.transfer.v1.account.${ownerId ?? "signed-out"}.${deckId}`
}

export function localTransferKey(localId: string): string {
  return `scryve.decks.transfer.v1.local.${localId}`
}

export function loadPersistedTransfer(key: string): PersistedDeckTransfer | undefined {
  const raw = load(key)
  return isPersistedDeckTransfer(raw) ? raw : undefined
}

export function savePersistedTransfer(key: string, record: PersistedDeckTransfer): boolean {
  return save(key, record)
}

export function clearPersistedTransfer(key: string): void {
  remove(key)
}

export function isSyncConflictResult(
  result: SyncVersionWriteResult,
): result is Extract<SyncVersionWriteResult, { status: "conflict" }> {
  return (
    typeof result === "object" &&
    result !== null &&
    "status" in result &&
    result.status === "conflict"
  )
}

export function deltasFromCards(cards: readonly DeckCard[]): TransferredCardDelta[] {
  const byKey = new Map<string, number>()
  const order: string[] = []
  for (const card of cards) {
    if (card.quantity <= 0) continue
    const key = printingKey(card)
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, (byKey.get(key) ?? 0) + card.quantity)
  }
  return order.map((key) => ({ key, quantity: byKey.get(key)! }))
}

export function subtractTransferredQuantities(
  cards: readonly DeckCard[],
  deltas: readonly TransferredCardDelta[],
): DeckCard[] {
  const subtractByKey = new Map<string, number>()
  for (const delta of deltas) {
    if (delta.quantity <= 0) continue
    subtractByKey.set(delta.key, (subtractByKey.get(delta.key) ?? 0) + delta.quantity)
  }
  const remaining: DeckCard[] = []
  for (const card of cards) {
    const cleaned = deckCardFields(card)
    const key = printingKey(cleaned)
    const toRemove = subtractByKey.get(key) ?? 0
    if (toRemove <= 0) {
      remaining.push(cleaned)
      continue
    }
    const left = cleaned.quantity - toRemove
    subtractByKey.set(key, Math.max(0, toRemove - cleaned.quantity))
    if (left > 0) remaining.push({ ...cleaned, quantity: left })
  }
  return remaining
}

export function cleanCardsForSync(cards: readonly DeckCard[]): VersionCardPayload[] {
  return cards.map(deckCardFields) as VersionCardPayload[]
}

export function cardsSignature(cards: readonly DeckCard[]): string {
  return JSON.stringify(cards.map((card) => [printingKey(card), card.quantity]))
}

export async function commitSyncedDestination(input: {
  queryDetail: DeckDetailQueryFn
  writeVersion: SyncVersionWriteFn
  targetDeckId: Id<"decks">
  targetDeckKey?: string
  movingCards: readonly DeckCard[]
  fallbackGame: string
  operationId?: string
  onPrepared?: (prepared: {
    versionId: Id<"deckVersions">
    expectedRevision: number
    mergedCards: DeckCard[]
    targetDeckKey?: string
  }) => boolean | void
}): Promise<SyncedDestinationCommit> {
  const targetDetail = await input.queryDetail(input.targetDeckId)
  if (!targetDetail || !targetDetail.version) {
    return { status: "error", message: translate("decks:detail.notFound") }
  }
  const previousCards = deckCardsFromRows(targetDetail.cards)
  const merged = mergeCardsIntoTargetDeck(previousCards, input.movingCards, {
    game: targetDetail.deck.game ?? input.fallbackGame,
    format: targetDetail.deck.format,
  })
  if ("error" in merged) return { status: "error", message: merged.error }

  const expectedRevision = targetDetail.version.syncRevision ?? 0
  const targetDeckKey = targetDetail.deck.deckKey ?? input.targetDeckKey
  if (
    input.onPrepared?.({
      versionId: targetDetail.version._id,
      expectedRevision,
      mergedCards: merged.cards,
      targetDeckKey,
    }) === false
  ) {
    return { status: "error", message: translate("decks:multiSelect.moveFailed") }
  }
  try {
    const result = await input.writeVersion({
      deckId: input.targetDeckId,
      versionId: targetDetail.version._id,
      operationId: input.operationId ?? randomUUID(),
      expectedRevision,
      cards: cleanCardsForSync(merged.cards),
      returnConflict: true,
    })
    if (isSyncConflictResult(result)) return { status: "conflict" }
    return {
      status: "ok",
      targetDeckId: input.targetDeckId,
      targetVersionId: targetDetail.version._id,
      targetDeckKey,
      previousCards,
      newRevision: result.revision,
    }
  } catch (cause) {
    if (cause instanceof ConvexError) {
      return {
        status: "error",
        message: convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")),
      }
    }
    throw cause
  }
}

export async function resumeSyncedDestination(input: {
  writeVersion: SyncVersionWriteFn
  record: PersistedDeckTransfer
}): Promise<{ status: "ok" } | { status: "conflict" } | { status: "error"; message: string }> {
  const { record } = input
  if (
    record.targetKind !== "synced" ||
    !record.targetId ||
    !record.destinationVersionId ||
    record.destinationExpectedRevision === undefined ||
    !record.destinationCards
  ) {
    return { status: "error", message: translate("decks:multiSelect.moveFailed") }
  }
  try {
    const result = await input.writeVersion({
      deckId: record.targetId as Id<"decks">,
      versionId: record.destinationVersionId as Id<"deckVersions">,
      operationId: record.destinationOperationId,
      expectedRevision: record.destinationExpectedRevision,
      cards: cleanCardsForSync(record.destinationCards),
      returnConflict: true,
    })
    if (isSyncConflictResult(result)) return { status: "conflict" }
    return { status: "ok" }
  } catch (cause) {
    return {
      status: "error",
      message: convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")),
    }
  }
}

export type SyncedRollbackResult =
  { status: "ok" } | { status: "conflict" } | { status: "unknown"; message: string }

export async function rollbackSyncedDestination(input: {
  writeVersion: SyncVersionWriteFn
  commit: Extract<SyncedDestinationCommit, { status: "ok" }>
  operationId: string
}): Promise<SyncedRollbackResult> {
  try {
    const result = await input.writeVersion({
      deckId: input.commit.targetDeckId,
      versionId: input.commit.targetVersionId,
      operationId: input.operationId,
      expectedRevision: input.commit.newRevision,
      cards: cleanCardsForSync(input.commit.previousCards),
      returnConflict: true,
    })
    return isSyncConflictResult(result) ? { status: "conflict" } : { status: "ok" }
  } catch (cause) {
    if (cause instanceof ConvexError) return { status: "conflict" }
    return {
      status: "unknown",
      message: convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")),
    }
  }
}

export async function resumeSyncedRollback(input: {
  writeVersion: SyncVersionWriteFn
  record: PersistedDeckTransfer
}): Promise<SyncedRollbackResult> {
  const { record } = input
  if (
    record.targetKind !== "synced" ||
    !record.targetId ||
    !record.rollbackOperationId ||
    !record.rollbackTargetVersionId ||
    record.rollbackExpectedRevision === undefined ||
    !record.rollbackPreviousCards
  ) {
    return { status: "conflict" }
  }
  try {
    const result = await input.writeVersion({
      deckId: record.targetId as Id<"decks">,
      versionId: record.rollbackTargetVersionId as Id<"deckVersions">,
      operationId: record.rollbackOperationId,
      expectedRevision: record.rollbackExpectedRevision,
      cards: cleanCardsForSync(record.rollbackPreviousCards),
      returnConflict: true,
    })
    return isSyncConflictResult(result) ? { status: "conflict" } : { status: "ok" }
  } catch (cause) {
    if (cause instanceof ConvexError) return { status: "conflict" }
    return {
      status: "unknown",
      message: convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")),
    }
  }
}

export function isLocalDestinationCommitted(
  targetLocalId: string | undefined,
  operationId: string,
): boolean {
  if (!targetLocalId) return false
  return hasAppliedTransferOp(loadGuestDeck(targetLocalId), operationId)
}

export function loadPlaceDestinationReceipt(
  operationId: string,
): MovedCollectionCopy[] | undefined {
  return loadCollectionTransferReceipt(operationId)
}

export function commitLocalDestination(input: {
  targetLocalId: string
  movingCards: readonly DeckCard[]
  fallbackGame: string
  operationId?: string
}): LocalDestinationCommit {
  if (isLocalDeckSyncing(input.targetLocalId)) {
    return { status: "error", message: translate("decks:actions.editsSyncing") }
  }
  const storedTarget = loadGuestDeck(input.targetLocalId)
  if (!storedTarget) {
    return { status: "error", message: translate("decks:detail.notFound") }
  }
  if (hasAppliedTransferOp(storedTarget, input.operationId)) {
    return {
      status: "ok",
      targetLocalId: storedTarget.localId,
      targetDeckKey: storedTarget.deckKey ?? storedTarget.localId,
      previousDeck: storedTarget.deck,
      writtenUpdatedAt: storedTarget.updatedAt,
    }
  }
  const merged = mergeCardsIntoTargetDeck(storedTarget.deck.cards, input.movingCards, {
    game: storedTarget.deck.game ?? input.fallbackGame,
    format: storedTarget.deck.format,
  })
  if ("error" in merged) return { status: "error", message: merged.error }
  try {
    const written = saveGuestDeck(
      { ...storedTarget.deck, cards: merged.cards },
      { localId: storedTarget.localId, operationId: input.operationId },
    )
    return {
      status: "ok",
      targetLocalId: storedTarget.localId,
      targetDeckKey: storedTarget.deckKey ?? storedTarget.localId,
      previousDeck: storedTarget.deck,
      writtenUpdatedAt: written.updatedAt,
    }
  } catch (cause) {
    return {
      status: "error",
      message: convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")),
    }
  }
}

export function rollbackLocalDestination(
  commit: Extract<LocalDestinationCommit, { status: "ok" }>,
  removeOperationId?: string,
): boolean {
  try {
    if (isLocalDeckSyncing(commit.targetLocalId)) return false
    const latest = loadGuestDeck(commit.targetLocalId)
    if (!latest || latest.updatedAt !== commit.writtenUpdatedAt) return false
    saveGuestDeck(commit.previousDeck, {
      localId: commit.targetLocalId,
      ...(removeOperationId ? { removeOperationId } : {}),
    })
    return true
  } catch {
    return false
  }
}

export function commitPlaceDestination(input: {
  game: string
  sourceDeckKey: string
  movingCards: readonly DeckCard[]
  targetBinderId?: string
  newPlaceName?: string
  operationId?: string
}): PlaceDestinationCommit {
  if (input.operationId) {
    const existing = loadCollectionTransferReceipt(input.operationId)
    if (existing !== undefined) {
      const existingTotal = existing.reduce((sum, item) => sum + item.quantity, 0)
      if (existingTotal === 0) return { status: "empty" }
      return {
        status: "ok",
        targetBinderId: existing[0]?.toBinderId,
        totalCopies: existingTotal,
        movedCopies: existing,
      }
    }
  }
  if (!deckPlace(input.sourceDeckKey)) return { status: "empty" }
  const plan = planDeckPlaceMoves(input.game, input.sourceDeckKey, input.movingCards)
  if (plan.totalCopies === 0 || plan.moves.length === 0) return { status: "empty" }

  let resolvedBinderId = input.targetBinderId
  let createdBinderId: string | undefined
  let targetLabel: string | undefined

  try {
    if (input.newPlaceName !== undefined) {
      const created = createBinder({ kind: "binder", name: input.newPlaceName, game: input.game })
      resolvedBinderId = created.id
      createdBinderId = created.id
      targetLabel = created.name
    }
    const movedCopies = moveCollectionCopies(
      plan.moves,
      resolvedBinderId,
      undefined,
      input.operationId,
    )
    const movedTotal = movedCopies.reduce((sum, item) => sum + item.quantity, 0)
    if (movedTotal === 0) {
      if (createdBinderId) deleteBinderKeepingCards(createdBinderId)
      return { status: "empty" }
    }
    return {
      status: "ok",
      targetBinderId: resolvedBinderId,
      targetLabel,
      createdBinderId,
      totalCopies: movedTotal,
      movedCopies,
    }
  } catch (cause) {
    if (createdBinderId) {
      try {
        deleteBinderKeepingCards(createdBinderId)
      } catch {
        // why: preserve the original collection move error if best-effort cleanup also fails.
      }
    }
    return {
      status: "error",
      message: convexErrorMessage(cause, translate("decks:multiSelect.placeMoveFailed")),
    }
  }
}

export function rollbackPlaceDestination(
  commit: Extract<PlaceDestinationCommit, { status: "ok" }>,
  operationId?: string,
): boolean {
  try {
    const reverted = restoreMovedPlaceCopies(commit.movedCopies, undefined, operationId)
    if (!reverted) return false
    if (commit.createdBinderId) deleteBinderKeepingCards(commit.createdBinderId)
    return true
  } catch {
    return false
  }
}

export function mergeAccountDeckTargets(input: {
  game: string
  excludeDeckId?: string
  liveDecks?: readonly LiveAccountDeckTarget[]
  cachedMetadata: readonly SyncedDeck[]
  writeMetadata?: readonly SyncedDeck[]
  queuedVersionDeckIds: ReadonlySet<string>
  connectionBlocked?: string
  isDeleted?: (deckId: string) => boolean
}): MoveTargetDeck[] {
  const byId = new Map<string, LiveAccountDeckTarget & { revision?: number; deleted?: boolean }>()
  for (const item of input.cachedMetadata) {
    byId.set(item.deckId, {
      deckId: item.deckId,
      deckKey: item.deckKey,
      name: item.name,
      format: item.format,
      game: item.game,
      updatedAt: item.updatedAt,
      revision: item.revision,
      deleted: item.deleted,
    })
  }
  for (const item of input.writeMetadata ?? []) {
    const existing = byId.get(item.deckId)
    if (!existing || existing.revision === undefined || item.revision >= existing.revision) {
      byId.set(item.deckId, {
        deckId: item.deckId,
        deckKey: item.deckKey,
        name: item.name,
        format: item.format,
        game: item.game,
        updatedAt: item.updatedAt,
        revision: item.revision,
        deleted: item.deleted,
      })
    }
  }
  for (const item of input.liveDecks ?? []) {
    const existing = byId.get(item.deckId)
    if (existing?.deleted) continue
    byId.set(item.deckId, {
      deckId: item.deckId,
      deckKey: item.deckKey ?? existing?.deckKey,
      name: item.name,
      format: item.format,
      game: item.game || DEFAULT_DECK_GAME,
      updatedAt: item.updatedAt,
      deleted: false,
    })
  }

  return [...byId.values()]
    .filter(
      (item) =>
        item.deckId !== input.excludeDeckId &&
        !item.deleted &&
        item.game === input.game &&
        !(input.isDeleted?.(item.deckId) ?? false),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((item) => ({
      id: item.deckId,
      kind: "synced" as const,
      deckKey: item.deckKey ?? item.deckId,
      name: item.name,
      format: item.format,
      blocked:
        input.connectionBlocked ??
        (input.queuedVersionDeckIds.has(item.deckId)
          ? translate("decks:actions.editsSyncing")
          : undefined),
    }))
}
