import type { FunctionReturnType } from "convex/server"

import { formatName } from "@/features/game/playSystems"
import { translate } from "@/i18n/translate"

import { getCommanderWarnings, type CommanderSelectionDetails } from "./commanderSelection"
import { cardDetailsKey, printingKey, type DeckCard } from "./deckCards"
import { canChooseCommander, draftChanges, type DeckDraft } from "./deckDraft"
import type { SyncedDeck } from "./decksSync"
import type { DeckSyncWriteSnapshot } from "./decksSyncWrites"
import { newestPendingCardWrite, type DeckVersionWriteSnapshot } from "./decksVersionWrites"
import {
  DECK_CONFLICT_REASON,
  DECK_VERSION_CONFLICT_REASON,
  DECK_VERSION_QUEUE_CONFLICT_REASON,
  syncReasonMessage,
} from "./deckSyncReasons"
import {
  isProvisionalVersionId,
  type DeckVersionCacheSnapshot,
  type DeckVersionRef,
  type ProvisionalVersionId,
} from "./deckVersionsCache"
import type { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"

type DeckDetail = FunctionReturnType<typeof api.decks.detail>
type StoredCardRow = { _id?: unknown; _creationTime?: unknown; deckVersionId?: unknown }
type MappedVersionId = (provisionalId: ProvisionalVersionId) => Id<"deckVersions"> | undefined

export type DeckViewInput = {
  deckId: string
  detail: DeckDetail | undefined
  draft: DeckDraft
  sync: { enabled: boolean; ownerId?: string }
  syncedMetadata: readonly SyncedDeck[]
  metadataWrites: DeckSyncWriteSnapshot
  versionWrites: DeckVersionWriteSnapshot & {
    mappedVersion: (versionId: string) => string
    mappedVersionId: MappedVersionId
  }
  versionCache: DeckVersionCacheSnapshot
  selectedVersionId: DeckVersionRef | undefined
  committedOverride?: { versionId: string; revision: number; cards: readonly DeckCard[] }
  loadCardDetails: () => Record<string, CommanderSelectionDetails>
}

const UNSAFE_FAILURE_REASON = /\[CONVEX|Server Error|ArgumentValidationError|\n/i

export function mergedPrintings(cards: readonly DeckCard[]) {
  const merged = new Map<string, DeckCard>()
  for (const card of cards) {
    const current = merged.get(printingKey(card))
    merged.set(
      printingKey(card),
      current ? { ...current, quantity: current.quantity + card.quantity } : card,
    )
  }
  return [...merged.values()]
}

export function deckCardsFromRows(rows: readonly (DeckCard & StoredCardRow)[]) {
  return mergedPrintings(
    rows.map(({ _id: _, _creationTime: __, deckVersionId: ___, ...card }) => card),
  )
}

export function isDeckKnownDeleted(
  deckId: string,
  ...lists: readonly (readonly { deckId: string; deleted?: boolean }[])[]
) {
  return lists.some((list) => list.some((deck) => deck.deckId === deckId && deck.deleted))
}

export function serverVersionId(
  versionId: DeckVersionRef | undefined,
  mappedVersionId: MappedVersionId,
) {
  return versionId !== undefined && isProvisionalVersionId(versionId)
    ? mappedVersionId(versionId)
    : versionId
}

export function resolveDeckView(input: DeckViewInput) {
  const { deckId, detail, draft, sync, metadataWrites, versionWrites, versionCache } = input
  const { selectedVersionId } = input
  const knownDeleted = isDeckKnownDeleted(deckId, input.syncedMetadata, metadataWrites.metadata)
  const mappedSelection =
    serverVersionId(selectedVersionId, versionWrites.mappedVersionId) ?? selectedVersionId

  const pendingMetadata = metadataWrites.pending.filter((write) => write.deckId === deckId)
  const pendingCards = versionWrites.pending.filter((write) => write.deckId === deckId)
  const failedEdit = metadataWrites.failures
    .filter((failure) => failure.action.deckId === deckId)
    .sort(
      (left, right) =>
        right.failedAt - left.failedAt ||
        right.action.expectedRevision - left.action.expectedRevision,
    )[0]
  const failedCardEdit = versionWrites.failures
    .filter((failure) => failure.action.deckId === deckId)
    .sort((left, right) => right.failedAt - left.failedAt)[0]
  const localMetadata = metadataWrites.metadata.find(
    (deck) => deck.deckId === deckId && !deck.deleted,
  )
  const optimisticMetadata = pendingMetadata.length ? localMetadata : undefined
  const cachedMetadata = sync.enabled
    ? (optimisticMetadata ??
      input.syncedMetadata.find((deck) => deck.deckId === deckId && !deck.deleted) ??
      localMetadata)
    : undefined
  const deck = optimisticMetadata ?? detail?.deck ?? cachedMetadata ?? failedEdit?.action
  const accountMetadata = localMetadata ?? cachedMetadata ?? detail?.deck
  const canQueueMetadata = Boolean(
    sync.enabled && sync.ownerId && metadataWrites.metadata.some((item) => item.deckId === deckId),
  )
  const canQueueVersions = sync.enabled && Boolean(sync.ownerId)

  const cachedVersion = versionCache.version
  const staleSelection = selectedVersionId !== undefined && detail?.version?._id !== mappedSelection
  const version = staleSelection ? undefined : (detail?.version ?? undefined)
  const activeVersionId = version?._id ?? cachedVersion?.versionId
  const cachedServerVersionId =
    cachedVersion && !cachedVersion.deleted
      ? serverVersionId(cachedVersion.versionId, versionWrites.mappedVersionId)
      : undefined
  const matchVersionId = knownDeleted ? undefined : (version?._id ?? cachedServerVersionId)
  const overrideActive =
    input.committedOverride !== undefined &&
    version !== undefined &&
    input.committedOverride.versionId === version._id &&
    (version.syncRevision ?? 0) < input.committedOverride.revision
  const storedCards = version
    ? overrideActive
      ? mergedPrintings(input.committedOverride!.cards)
      : deckCardsFromRows(detail?.cards ?? [])
    : []
  const cachedCards =
    (detail === undefined || staleSelection) && versionCache.cards !== undefined
      ? deckCardsFromRows(versionCache.cards)
      : undefined
  const committedSnapshot = version
    ? {
        versionId: version._id,
        revision: overrideActive ? input.committedOverride!.revision : (version.syncRevision ?? 0),
        cards: storedCards,
      }
    : undefined
  const versionTarget = committedSnapshot
    ? {
        versionId: committedSnapshot.versionId,
        expectedRevision: committedSnapshot.revision,
      }
    : cachedVersion && versionCache.cards !== undefined
      ? {
          versionId: cachedVersion.versionId,
          expectedRevision: cachedVersion.revision,
        }
      : undefined
  const pendingCardWrite = newestPendingCardWrite(
    pendingCards,
    selectedVersionId ?? activeVersionId,
    versionWrites.mappedVersion,
  )
  const displayCards = pendingCardWrite
    ? mergedPrintings(pendingCardWrite.cards as DeckCard[])
    : storedCards.length > 0
      ? storedCards
      : (cachedCards ?? storedCards)
  const cardsUnavailable = !detail && cachedCards === undefined && !pendingCardWrite
  const cards = draft.editing ? draft.cards : displayCards
  const cardsCached = draft.editing
    ? versionTarget
      ? false
      : draft.fromCache
    : cachedCards !== undefined
  const game = deck?.game ?? "mtg"
  const cardDetails = draft.commanderSelected ? input.loadCardDetails() : undefined
  const commanderWarnings = cardDetails
    ? getCommanderWarnings(cards, (card) => cardDetails[cardDetailsKey(card, game)])
    : []

  const versionSummary = detail?.versions.find((candidate) => candidate._id === version?._id)
  const activeVersionSummary =
    versionSummary ??
    versionCache.versions.find((candidate) => candidate.versionId === activeVersionId)
  const liveCachedVersions = versionCache.versions.filter((candidate) => !candidate.deleted)
  const cachedVersionRows = liveCachedVersions.map((candidate) => ({
    _id: candidate.versionId,
    versionNumber: candidate.versionNumber,
    name: candidate.name,
    note: candidate.note,
    cardCount: candidate.cardCount,
    cardQuantity: candidate.cardQuantity,
    record: undefined,
  }))

  const versionConflict = failedEdit?.reason === DECK_CONFLICT_REASON
  const versionCardConflict =
    failedCardEdit?.reason === DECK_VERSION_CONFLICT_REASON ||
    failedCardEdit?.reason === DECK_VERSION_QUEUE_CONFLICT_REASON
  const comparedFields =
    failedEdit && accountMetadata
      ? [
          {
            label: translate("decks:conflict.name"),
            local: failedEdit.action.name,
            account: accountMetadata.name,
          },
          {
            label: translate("decks:conflict.format"),
            local: formatName(failedEdit.action.game, failedEdit.action.format),
            account: formatName(accountMetadata.game, accountMetadata.format),
          },
          {
            label: translate("decks:conflict.notes"),
            local: failedEdit.action.note ?? "",
            account: accountMetadata.note ?? "",
          },
        ].filter((field) => field.local !== field.account)
      : []
  const failureReason =
    failedCardEdit && !UNSAFE_FAILURE_REASON.test(failedCardEdit.reason)
      ? failedCardEdit.reason
      : failedEdit && !UNSAFE_FAILURE_REASON.test(failedEdit.reason)
        ? failedEdit.reason
        : undefined
  const failureMessage = failureReason
    ? syncReasonMessage(failureReason)
    : translate("decks:conflict.syncFailed")
  const saveStatus =
    sync.enabled && sync.ownerId
      ? failedEdit || failedCardEdit
        ? translate("decks:saveStatus.notSynced")
        : metadataWrites.capacityBlocked || versionWrites.capacityBlocked
          ? translate("decks:saveStatus.paused")
          : pendingMetadata.length || pendingCards.length
            ? translate("decks:saveStatus.pending")
            : translate("decks:saveStatus.synced")
      : undefined

  return {
    deck,
    knownDeleted,
    accountMetadata,
    currentMetadataRevision: localMetadata?.revision,
    canQueueMetadata,
    canQueueVersions,
    version,
    activeVersionId,
    matchVersionId,
    committedSnapshot,
    versionTarget,
    displayCards,
    cards,
    cardsUnavailable,
    cardsCached,
    versionCapture:
      pendingCardWrite || storedCards.length > 0 || cachedCards !== undefined
        ? displayCards
        : undefined,
    changes: draftChanges(draft, deck?.note),
    note: draft.editing ? draft.note : (deck?.note ?? ""),
    singleCommander: deck ? canChooseCommander(deck, cards) : false,
    commanderWarnings,
    activeVersionSummary,
    versionRows: detail?.versions ?? cachedVersionRows,
    hasVersionRows: Boolean(detail) || cachedVersionRows.length > 0,
    canAddVersion:
      detail?.capacity.canCreate === true ||
      (detail === undefined &&
        canQueueVersions &&
        liveCachedVersions.length < (versionCache.capacity?.limit ?? 0)),
    versionLimit: detail?.capacity.limit ?? versionCache.capacity?.limit ?? 0,
    canDeleteVersion: detail
      ? detail.versions.length > 1
      : canQueueVersions && liveCachedVersions.length > 1,
    canManageVersion: Boolean(detail) || (canQueueVersions && activeVersionSummary !== undefined),
    premium: detail?.capacity.premium === true || versionCache.capacity?.premium === true,
    saveStatus,
    failedEdit,
    failedCardEdit,
    failedVersionSnapshot: failedCardEdit
      ? versionCache.versions.find(
          (snapshot) => snapshot.versionId === failedCardEdit.action.versionId,
        )
      : undefined,
    versionConflict,
    versionCardConflict,
    comparedFields,
    failureMessage,
  }
}

export type DeckViewModel = ReturnType<typeof resolveDeckView>
