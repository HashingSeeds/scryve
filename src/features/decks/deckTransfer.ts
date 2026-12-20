import { randomUUID } from "expo-crypto"
import type { FunctionArgs, FunctionReturnType } from "convex/server"

import {
  createBinder,
  deckPlace,
  deleteBinderKeepingCards,
  moveCollectionCopies,
} from "@/features/collection/collectionStore"
import {
  planDeckPlaceMoves,
  restoreMovedPlaceCopies,
  type DeckPlaceMoveSnapshot,
} from "@/features/collection/deckOwnership"
import { translate } from "@/i18n/translate"
import { convexErrorMessage } from "@/utils/convexError"

import { deckCardFields, printingKey, type DeckCard } from "./deckCards"
import type { MoveTargetDeck } from "./DeckMoveSelectedSheet"
import { mergeCardsIntoTargetDeck } from "./deckMultiSelect"
import type { SyncedDeck } from "./decksSync"
import type { VersionCardPayload } from "./decksVersionWrites"
import { loadGuestDeck, saveGuestDeck, type GuestDeckPayload } from "./guestDeck"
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
      snapshots: DeckPlaceMoveSnapshot[]
    }
  | { status: "empty" }
  | { status: "error"; message: string }

export type PendingSourceRemoval = {
  operationId: string
  sourceVersionId: string
  expectedRevision?: number
  remainingSignature?: string
  movingKeys: ReadonlySet<string>
  movingCards: readonly DeckCard[]
  targetName: string
  targetDeckKey?: string
  count: number
  kind: "deck" | "place"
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

export function removeKeysFromCards(
  cards: readonly DeckCard[],
  keys: ReadonlySet<string>,
): DeckCard[] {
  return cards.filter((card) => !keys.has(printingKey(card))).map(deckCardFields)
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
    targetDeckKey: targetDetail.deck.deckKey ?? input.targetDeckKey,
    previousCards,
    newRevision: result.revision,
  }
}

export async function rollbackSyncedDestination(input: {
  writeVersion: SyncVersionWriteFn
  commit: Extract<SyncedDestinationCommit, { status: "ok" }>
}): Promise<boolean> {
  try {
    const result = await input.writeVersion({
      deckId: input.commit.targetDeckId,
      versionId: input.commit.targetVersionId,
      operationId: randomUUID(),
      expectedRevision: input.commit.newRevision,
      cards: cleanCardsForSync(input.commit.previousCards),
      returnConflict: true,
    })
    return !isSyncConflictResult(result)
  } catch {
    return false
  }
}

export function commitLocalDestination(input: {
  targetLocalId: string
  movingCards: readonly DeckCard[]
  fallbackGame: string
}): LocalDestinationCommit {
  if (isLocalDeckSyncing(input.targetLocalId)) {
    return { status: "error", message: translate("decks:actions.editsSyncing") }
  }
  const storedTarget = loadGuestDeck(input.targetLocalId)
  if (!storedTarget) {
    return { status: "error", message: translate("decks:detail.notFound") }
  }
  const merged = mergeCardsIntoTargetDeck(storedTarget.deck.cards, input.movingCards, {
    game: storedTarget.deck.game ?? input.fallbackGame,
    format: storedTarget.deck.format,
  })
  if ("error" in merged) return { status: "error", message: merged.error }
  try {
    const written = saveGuestDeck(
      { ...storedTarget.deck, cards: merged.cards },
      { localId: storedTarget.localId },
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
): boolean {
  try {
    if (isLocalDeckSyncing(commit.targetLocalId)) return false
    const latest = loadGuestDeck(commit.targetLocalId)
    if (!latest || latest.updatedAt !== commit.writtenUpdatedAt) return false
    saveGuestDeck(commit.previousDeck, { localId: commit.targetLocalId })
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
}): PlaceDestinationCommit {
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
    moveCollectionCopies(plan.moves, resolvedBinderId)
    return {
      status: "ok",
      targetBinderId: resolvedBinderId,
      targetLabel,
      createdBinderId,
      totalCopies: plan.totalCopies,
      snapshots: plan.snapshots,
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

export function rollbackPlaceDestination(input: {
  game: string
  sourceDeckKey: string
  commit: Extract<PlaceDestinationCommit, { status: "ok" }>
}): boolean {
  try {
    restoreMovedPlaceCopies(
      input.game,
      input.commit.targetBinderId,
      input.sourceDeckKey,
      input.commit.snapshots,
    )
    if (input.commit.createdBinderId) deleteBinderKeepingCards(input.commit.createdBinderId)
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
