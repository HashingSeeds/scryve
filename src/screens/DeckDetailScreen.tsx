import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Platform, ScrollView, Share, View } from "react-native"
import * as Clipboard from "expo-clipboard"
import { randomUUID } from "expo-crypto"
import { router, useFocusEffect } from "expo-router"
import { useConvex, useMutation, useQuery, useConvexConnectionState } from "convex/react"
import { ConvexError } from "convex/values"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { DeckListSkeleton } from "@/components/DeckLoadingState"
import { DeckSettingsDialog } from "@/components/DeckSettingsDialog"
import type { DeckVersionDraft } from "@/components/DeckVersionDialog"
import { $dialogActions, $dialogButton, $dialogText, DialogCard } from "@/components/DialogCard"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { LoadingProgress } from "@/components/LoadingProgress"
import { Screen } from "@/components/Screen"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { readPublicCloudConfig } from "@/features/auth/config"
import {
  AddDeckToCollectionSheet,
  useMarkCardOwned,
} from "@/features/collection/AddDeckToCollectionSheet"
import { DeckPullSheet, TakeApartSheet, useDeckPlace } from "@/features/collection/BuiltDeck"
import { useCatalogSync } from "@/features/collection/catalogSync"
import {
  deckPlace,
  deleteBinderKeepingCards,
  useCollectionRevision,
} from "@/features/collection/collectionStore"
import {
  buildDeckOwnershipIndex,
  moveDeckCardsFromPlace,
} from "@/features/collection/deckOwnership"
import { loadCardDetails, prefetchCardDetails } from "@/features/decks/cardDetailsCache"
import { choosesBackground } from "@/features/decks/commanderSelection"
import { countCardChanges } from "@/features/decks/deckBuild"
import {
  cardDetailsKey,
  cardSection,
  printingKey,
  totalQuantity,
  type DeckCard,
} from "@/features/decks/deckCards"
import {
  cardCountLabel,
  deckVersionLabel,
  recordText,
  versionTitle,
} from "@/features/decks/deckCopy"
import { moveTarget } from "@/features/decks/deckDraft"
import {
  closeDeckDraft,
  closedDeckDraft,
  draftChanges,
  isCommanderPick,
  openDeckDraft,
  planDeckSave,
  reseedDeckDraft,
  startsNewList,
} from "@/features/decks/deckDraft"
import { useAccountDeckDraft } from "@/features/decks/deckDraftStore"
import { exportDeckText } from "@/features/decks/deckExport"
import {
  DeckMoveSelectedSheet,
  hasMoveSelectedTargets,
  NewPlaceDialog,
  type MoveTargetDeck,
} from "@/features/decks/DeckMoveSelectedSheet"
import { addSelectedCardsToToBuy } from "@/features/decks/deckMultiSelect"
import { isDeckSyncEnabled, useDeckSync } from "@/features/decks/decksSync"
import { useDeckMetadataWrites } from "@/features/decks/decksSyncWrites"
import { allRecord } from "@/features/decks/deckStatLines"
import { newestPendingCardWrite, useDeckVersionWrites } from "@/features/decks/decksVersionWrites"
import {
  accountTransferKey,
  cardsSignature,
  cleanCardsForSync,
  clearPersistedTransfer,
  commitLocalDestination,
  commitPlaceDestination,
  commitSyncedDestination,
  deltasFromCards,
  isLocalDestinationCommitted,
  isSyncConflictResult,
  loadPersistedTransfer,
  loadPlaceDestinationReceipt,
  mergeAccountDeckTargets,
  resumeSyncedDestination,
  resumeSyncedRollback,
  rollbackLocalDestination,
  rollbackPlaceDestination,
  rollbackSyncedDestination,
  savePersistedTransfer,
  subtractTransferredQuantities,
  type LiveAccountDeckTarget,
  type PersistedDeckTransfer,
} from "@/features/decks/deckTransfer"
import { DeckVersionCompareSheet } from "@/features/decks/DeckVersionCompareSheet"
import {
  cachedCardIdentity,
  isProvisionalVersionId,
  useDeckVersionCache,
  type DeckVersionRef,
  type KnownCardEntry,
} from "@/features/decks/deckVersionsCache"
import { type DeckVersionRename, DeckVersionsDialogs } from "@/features/decks/DeckVersionsDialogs"
import { DeckView } from "@/features/decks/DeckView"
import { loadGuestDecks } from "@/features/decks/guestDeck"
import { isLocalDeckSyncing, useLocalDeckSync } from "@/features/decks/localDeckSync"
import { swapCount, useMatchSideboard } from "@/features/decks/matchSideboard"
import { OpenDeckAction, type OpenDeckActionId } from "@/features/decks/OpenDeckAction"
import { PlayingNextSheet } from "@/features/decks/PlayingNextSheet"
import {
  buildDeckPullListItems,
  pullListBuildErrorMessage,
  sharePullListLink,
} from "@/features/decks/pullList"
import {
  deckCardsFromRows,
  isDeckKnownDeleted,
  mergedPrintings,
  resolveDeckView,
  serverVersionId,
} from "@/features/decks/resolveDeckView"
import {
  forgetAccountDraft,
  keepAccountDraft,
  loadAccountDraft,
  type SavedAccountDraft,
} from "@/features/decks/savedDeckDrafts"
import { ShareDeckSheet, type ShareMode } from "@/features/decks/ShareDeckSheet"
import { shareUrl } from "@/features/decks/shareLinks"
import { SideboardSwapSheet } from "@/features/decks/SideboardSwapSheet"
import { cardHasUncommonPrinting } from "@/features/decks/uncommonPrinting"
import { useCapabilityReleased } from "@/features/decks/useCapabilityReleased"
import { useCardDetails } from "@/features/decks/useCardDetails"
import { useChangePrinting } from "@/features/decks/useChangePrinting"
import { useDeckKeyStats } from "@/features/decks/useDeckKeyStats"
import { useDeckMultiSelect } from "@/features/decks/useDeckMultiSelect"
import { useMagicCards } from "@/features/decks/useMagicCards"
import { useTimedNotice } from "@/features/decks/useTimedNotice"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { openSetupWithDeck } from "@/features/game/gameSetup"
import { LocalGameRepository } from "@/features/game/localPersistence"
import {
  formatName,
  gameName,
  isPlaySystemId,
  localizedDeckSections,
} from "@/features/game/playSystems"
import type { LocalGame } from "@/features/game/types"
import { hasRichLocalCatalog, useLocalCatalogReady } from "@/features/rules/localCards"
import { statsDate } from "@/features/stats/DeckStatsParts"
import { formatList, joinParts } from "@/i18n/format"
import { translate, translateForStorage } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { convexErrorCode, convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { picksCommander, tracksResults } from "../../convex/lib/systems"

type DeckDialog =
  | "none"
  | "newVersion"
  | "versions"
  | "compareVersions"
  | "renameVersion"
  | "deleteVersion"
  | "actions"
  | "settings"
  | "deleteDeck"
  | "moveDeck"
  | "syncConflict"
  | "sideboard"
  | "addToCollection"
  | "addSelectedToCollection"
  | "moveSelected"
  | "newPlace"
  | "shareDeck"
  | "playingNext"
  | "takeApart"
  | "gather"

const SHEET_DIALOGS: ReadonlySet<DeckDialog> = new Set([
  "actions",
  "addToCollection",
  "addSelectedToCollection",
  "moveSelected",
  "sideboard",
  "syncConflict",
  "settings",
  "newVersion",
  "versions",
  "compareVersions",
  "renameVersion",
  "shareDeck",
  "playingNext",
  "takeApart",
  "gather",
])
const isSheetDialog = (dialog: DeckDialog) => SHEET_DIALOGS.has(dialog)

function keepDraft(
  ownerId: string | undefined,
  deckId: string,
  saved: SavedAccountDraft,
  savedNote: string | undefined,
) {
  if (draftChanges(saved.draft, savedNote).any) keepAccountDraft(ownerId, deckId, saved)
  else forgetAccountDraft(ownerId, deckId)
}

function boardLabel(sections: readonly { id: string; label: string }[], board: string) {
  return sections.find((section) => section.id === board)?.label ?? board
}

export type DeckDetailSummary = {
  name: string
  game: string
  format: string
  cardQuantity?: number
}

type DeckDetailScreenProps = {
  reviewChanges?: boolean
  openAction?: OpenDeckActionId
  access?: CloudAccess
  deckId: string
  summary?: DeckDetailSummary
  onBack: () => void
  onAddMatch?: (versionId: Id<"deckVersions">, deckName: string) => void
  onMovedToDevice?: (localId: string) => void
  onOpenSuggestions?: () => void
}

function DeckDetailPlaceholder({
  summary,
  onBack,
  failure,
  access,
}: {
  summary?: DeckDetailSummary
  onBack: () => void
  access?: CloudAccess
  failure?: { kind: "missing" | "unavailable"; retry: () => void }
}) {
  const { themed, theme } = useAppTheme()
  const loadingGameLabel = summary ? gameName(summary.game) : null
  const loadingMetadata = summary
    ? joinParts([
        loadingGameLabel,
        formatName(summary.game, summary.format),
        summary.cardQuantity !== undefined ? cardCountLabel(summary.cardQuantity) : undefined,
      ])
    : null
  const loadingSections = summary ? localizedDeckSections(summary.game, summary.format) : []
  const statusText =
    failure?.kind === "missing"
      ? translate("decks:detail.notFound")
      : translate("decks:detail.unavailable")

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={themed($screen)}
    >
      <Header
        title=""
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
        RightActionComponent={
          <HeaderIcon icon="more" label={translate("decks:deckView.details")} disabled />
        }
      />
      <ScrollView
        style={$styles.flex1}
        contentContainerStyle={themed($loadingContent)}
        scrollEnabled={false}
      >
        <LoadingProgress
          testID="deck-loading-progress"
          edge="top"
          state={failure || access?.message ? "unavailable" : "loading"}
          accessibilityText={failure ? statusText : translate("decks:detail.loading")}
        />
        <View style={themed($headerBlock)}>
          <View style={themed($titleBlock)}>
            <Text
              preset="heading"
              size="xl"
              text={summary?.name ?? translate("decks:deckView.title")}
            />
            {loadingMetadata ? <Text size="xs" tone="dim" text={loadingMetadata} /> : null}
          </View>
          {access?.message ? (
            <Button text={access.actionLabel ?? access.message} onPress={access.request} />
          ) : null}
          {failure ? (
            <View style={themed($queryFailure)}>
              <Text preset="subheading" text={statusText} />
              <Text
                size="sm"
                tone="dim"
                tx={
                  failure.kind === "missing"
                    ? "decks:detail.maybeDeleted"
                    : "decks:detail.loadFailed"
                }
              />
              {failure.kind === "unavailable" ? (
                <Button testID="retry-deck-detail" tx="common:retry" onPress={failure.retry} />
              ) : null}
            </View>
          ) : !access?.message ? (
            <View
              testID="deck-loading-chrome"
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <View style={themed($loadingActionsRow)}>
                <View style={themed($loadingActionBar)} />
                <View style={themed($loadingActionBar)} />
              </View>
              <View style={themed($loadingTools)}>
                <View style={themed($loadingToolBar)} />
                <View style={themed($loadingToolBar)} />
              </View>
              <View style={$loadingOwnershipBar} />
            </View>
          ) : null}
        </View>
        <DeckListSkeleton sections={loadingSections} />
      </ScrollView>
    </Screen>
  )
}

export function DeckDetailScreen(props: DeckDetailScreenProps) {
  return (
    <ConvexQueryBoundary
      resetKey={props.deckId}
      fallback={({ error, retry }) => (
        <DeckDetailPlaceholder
          summary={props.summary}
          onBack={props.onBack}
          failure={{
            kind:
              convexErrorCode(error) === "deck_not_found" || /deck not found/i.test(error.message)
                ? "missing"
                : "unavailable",
            retry,
          }}
        />
      )}
    >
      <DeckDetailContent key={props.access?.ownerId} {...props} />
    </ConvexQueryBoundary>
  )
}

function DeckDetailContent({
  deckId,
  summary,
  onBack,
  onAddMatch,
  onMovedToDevice,
  access,
  reviewChanges,
  openAction,
  onOpenSuggestions,
}: DeckDetailScreenProps) {
  const { themed, theme } = useAppTheme()
  const client = useConvex()
  const syncEnabled = useMemo(() => isDeckSyncEnabled(), [])
  const synced = useDeckSync(syncEnabled, access?.ownerId, access?.ready ?? false)
  const metadataWrites = useDeckMetadataWrites(syncEnabled, access?.ownerId, access?.ready ?? false)
  const versionWrites = useDeckVersionWrites(syncEnabled, access?.ownerId, access?.ready ?? false)
  const knownDeleted = isDeckKnownDeleted(deckId, synced.metadata, metadataWrites.metadata)
  const [restored] = useState(() => loadAccountDraft(access?.ownerId, deckId))
  const [selectedVersionId, setSelectedVersionId] = useState(restored?.versionId)
  const pinnedVersionTarget = useRef<
    { versionId: Id<"deckVersions">; expectedRevision: number } | undefined
  >(restored?.pinned)
  const queryVersionId = serverVersionId(selectedVersionId, versionWrites.mappedVersionId)
  const versionCache = useDeckVersionCache(
    syncEnabled && !knownDeleted,
    access?.ownerId,
    deckId,
    queryVersionId ?? selectedVersionId,
  )
  const detailQueryActive = (access?.ready ?? true) && !knownDeleted
  const detail = useQuery(
    api.decks.detail,
    detailQueryActive
      ? {
          deckId: deckId as Id<"decks">,
          ...(queryVersionId ? { versionId: queryVersionId } : {}),
        }
      : "skip",
  )
  const deckMetadata = synced.metadata.find((deck) => deck.deckId === deckId)
  const statsDeckKey = deckMetadata?.deckKey ?? detail?.deck.deckKey
  const connection = useConvexConnectionState()
  const offline = connection?.isWebSocketConnected === false
  const firstConnectionPending =
    offline && connection?.hasEverConnected !== true && connection?.connectionRetries === 0
  // Keeps the server-known capacity hint so offline new-version creation has a guard.
  const recordVersionCapacity = versionCache.recordCapacity
  useEffect(() => {
    const capacity = detail?.capacity
    if (capacity) recordVersionCapacity({ limit: capacity.limit, premium: capacity.premium })
  }, [detail, recordVersionCapacity])
  const statsAvailable = Boolean(detail)
  useFocusEffect(
    useCallback(() => {
      if (statsAvailable) captureAnalytics("stats_viewed", { surface: "deck" })
    }, [statsAvailable]),
  )
  const saveVersion = useMutation(api.decks.saveVersion)
  const syncVersionWrite = useMutation(api.decks.syncVersionWrite)
  const createVersion = useMutation(api.decks.createVersion)
  const updateVersion = useMutation(api.decks.updateVersion)
  const deleteVersion = useMutation(api.decks.deleteVersion)
  const updateDeck = useMutation(api.decks.update)
  const archiveDeck = useMutation(api.decks.archive)
  const setBringingVersion = useMutation(api.decks.setBringingVersion)
  const shareDeck = useMutation(api.decks.share)
  const unshareDeck = useMutation(api.decks.unshare)
  const createPullList = useMutation(api.pullLists.create)
  const { keepOnDevice: moveToDevice } = useLocalDeckSync(access?.ownerId)
  const {
    draft,
    latest: latestDraft,
    setDraft,
    edit,
    subscribe: subscribeDraft,
  } = useAccountDeckDraft({ ownerId: access?.ownerId, deckId })
  const [dialog, setDialog] = useState<DeckDialog>("none")
  const dialogs = useSheetPresence(dialog === "none" ? undefined : dialog, isSheetDialog)
  const [settingsMetadataRevision, setSettingsMetadataRevision] = useState<number>()
  const [error, setError] = useState<string>()
  const [linkCopied, setLinkCopied] = useTimedNotice<true>()
  const [listCopied, setListCopied] = useTimedNotice<true>()
  const [newListNotice, setNewListNotice] = useTimedNotice<true>()
  const [addedToCollection, setAddedToCollection] = useTimedNotice<number>()
  const [toBuyNotice, setToBuyNotice] = useTimedNotice<{ saved: number }>()
  const [movedNotice, setMovedNotice] = useTimedNotice<{ count: number; target: string }>()
  const transferKey = accountTransferKey(access?.ownerId, deckId)
  const [committedTransfer, setCommittedTransfer] = useState<{
    versionId: string
    revision: number
    cards: DeckCard[]
  }>()
  const [pendingTransfer, setPendingTransfer] = useState<PersistedDeckTransfer | undefined>(() =>
    loadPersistedTransfer(transferKey),
  )
  useEffect(() => {
    setPendingTransfer(loadPersistedTransfer(transferKey))
  }, [transferKey])
  const [liveAccountDecks, setLiveAccountDecks] = useState<LiveAccountDeckTarget[]>([])
  const [pullListToken, setPullListToken] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [bringingPending, setBringingPending] = useState<Id<"deckVersions">>()
  const [focusedKey, setFocusedKey] = useState<string>()
  const focus = useSheetPresence(focusedKey)
  const metadataSaveStarted = useRef(false)
  const settingsSaveStarted = useRef(false)

  const view = useMemo(
    () =>
      resolveDeckView({
        deckId,
        detail,
        draft,
        sync: { enabled: syncEnabled, ownerId: access?.ownerId },
        syncedMetadata: synced.metadata,
        metadataWrites: {
          metadata: metadataWrites.metadata,
          pending: metadataWrites.pending,
          failures: metadataWrites.failures,
          capacityBlocked: metadataWrites.capacityBlocked,
        },
        versionWrites: {
          pending: versionWrites.pending,
          failures: versionWrites.failures,
          capacityBlocked: versionWrites.capacityBlocked,
          mappedVersion: versionWrites.mappedVersion,
          mappedVersionId: versionWrites.mappedVersionId,
        },
        versionCache: {
          versions: versionCache.versions,
          version: versionCache.version,
          cards: versionCache.cards,
          capacity: versionCache.capacity,
        },
        selectedVersionId,
        committedOverride: committedTransfer,
        loadCardDetails,
      }),
    [
      deckId,
      detail,
      draft,
      syncEnabled,
      access?.ownerId,
      synced.metadata,
      metadataWrites.metadata,
      metadataWrites.pending,
      metadataWrites.failures,
      metadataWrites.capacityBlocked,
      versionWrites.pending,
      versionWrites.failures,
      versionWrites.capacityBlocked,
      versionWrites.mappedVersion,
      versionWrites.mappedVersionId,
      versionCache.versions,
      versionCache.version,
      versionCache.cards,
      versionCache.capacity,
      selectedVersionId,
      committedTransfer,
    ],
  )
  const { deck, cards, cardsUnavailable, cardsCached, version, versionTarget } = view
  const changePrinting = useChangePrinting<DeckCard>(detail?.deck.game ?? deck?.game ?? "mtg")
  const { activeVersionId, activeVersionSummary, failedEdit, failedCardEdit } = view
  const activeVersionIdRef = useRef(activeVersionId)
  activeVersionIdRef.current = activeVersionId
  const { matchVersionId } = view
  const [activeGame, setActiveGame] = useState<LocalGame | null>(null)
  useFocusEffect(useCallback(() => setActiveGame(new LocalGameRepository().loadActiveGame()), []))
  const finishCurrent = useFinishCurrentGame({ ownerId: access?.ownerId, gamesOnly: true })
  const brought = activeGame?.account
  const bringsThisDeck =
    brought !== undefined &&
    brought.ownerId === access?.ownerId &&
    ((statsDeckKey !== undefined && brought.deckKey === statsDeckKey) ||
      view.versionRows.some((row) => row._id === brought.deckVersionId))
  const sideboard = useMatchSideboard(bringsThisDeck ? activeGame : undefined, {
    game: deck?.game,
    format: deck?.format,
  })
  // why: Build opens its draft on the first change, so controls follow what that draft would allow.
  const editableCached = draft.editing ? cardsCached : detail === undefined && !versionTarget
  const changes = view.changes.any
    ? Math.max(
        1,
        (view.changes.cards ? countCardChanges(draft.base, draft.cards) : 0) +
          (view.changes.note ? 1 : 0),
      )
    : 0
  const game = deck?.game ?? "mtg"
  // Known cards from this account's cached versions, filtered to the deck's game system.
  // why: memoized because the card search reruns its offline filter whenever this list changes identity.
  const offlineCandidates = useMemo(
    () => Object.values(versionCache.knownCards).filter((entry) => entry.game === game),
    [versionCache.knownCards, game],
  )
  const catalogReleased = useCapabilityReleased("cardCatalog")(game)
  const localCatalogAvailable = useLocalCatalogReady(game)
  const localCatalogReady = catalogReleased && localCatalogAvailable
  const reviewRequested = useRef(reviewChanges)
  useEffect(() => {
    if (reviewRequested.current && (failedEdit || failedCardEdit)) {
      reviewRequested.current = false
      setDialog("syncConflict")
    }
  }, [failedEdit, failedCardEdit])
  const writeMotion = versionWrites.pending.length + versionWrites.failures.length
  // why: moving snapshots the server copy, so edits still queued on this device would be lost.
  const hasQueuedEdits = [
    ...metadataWrites.pending.map((write) => write.deckId),
    ...metadataWrites.failures.map((failure) => failure.action.deckId),
    ...versionWrites.pending.map((write) => write.deckId),
    ...versionWrites.failures.map((failure) => failure.action.deckId),
  ].includes(deckId as Id<"decks">)
  const lastWriteMotion = useRef(-1)
  const refreshVersionCache = versionCache.refresh
  useEffect(() => {
    if (lastWriteMotion.current === writeMotion) return
    lastWriteMotion.current = writeMotion
    refreshVersionCache()
  }, [refreshVersionCache, writeMotion])
  const focusedCard = cards.find((card) => printingKey(card) === focus.shown)
  // why: a details sheet whose card vanished can't animate out, so its request goes with it.
  useEffect(() => {
    if (focus.shown && !focusedCard) setFocusedKey(undefined)
  }, [focus.shown, focusedCard])
  const focusedTarget = focusedCard && deck && moveTarget(deck, focusedCard)
  const focusedMove =
    focusedCard && focusedTarget
      ? {
          label: translate("decks:cardFocus.moveTo", {
            section: boardLabel(localizedDeckSections(game, deck?.format ?? ""), focusedTarget),
          }),
          onPress: () => {
            if (knownDeleted || !deck) return
            ensureDraft()
            setError(edit({ type: "move", card: focusedCard }, { game, format: deck.format }))
            setFocusedKey(undefined)
          },
        }
      : undefined
  const { details, detailsError, detailsRetryAfterMs, retryDetails } = useCardDetails(
    focusedCard
      ? {
          ...focusedCard,
          detailKey: cardDetailsKey(focusedCard, detail?.deck.game ?? "mtg"),
          game: detail?.deck.game ?? focusedCard.game ?? "mtg",
          catalogCardId: focusedCard.cardId ?? focusedCard.printingId ?? focusedCard.providerCardId,
        }
      : undefined,
    picksCommander(game, deck?.format),
  )
  const pauperCommander = deck?.format === "paupercommander"
  const magicCards = useMagicCards(pauperCommander ? game : "")
  useCatalogSync(game, pauperCommander)
  const currentCommander = cards.find((card) => cardSection(card) === "commander")
  const { details: currentCommanderDetails } = useCardDetails(
    currentCommander
      ? {
          ...currentCommander,
          detailKey: cardDetailsKey(currentCommander, game),
          game,
          catalogCardId:
            currentCommander.cardId ??
            currentCommander.printingId ??
            currentCommander.providerCardId,
        }
      : undefined,
    true,
  )

  const { displayCards } = view
  useEffect(() => {
    if (!draft.editing || !draft.fromCache || detail === undefined) return
    setDraft(reseedDeckDraft(latestDraft.current, displayCards))
  }, [detail, displayCards, draft.editing, draft.fromCache, latestDraft, setDraft])

  // Keeps the persistent cache fresh with live reads so the next offline session is current.
  useEffect(() => {
    const liveVersion = detail?.version
    const recordCards = versionCache.record
    if (!detail || !liveVersion || !recordCards) return
    recordCards(liveVersion._id, liveVersion.syncRevision ?? 0, detail.cards)
  }, [detail, versionCache.record])

  useEffect(() => {
    const liveVersion = detail?.version
    if (!detail || !liveVersion || !client) return
    void prefetchCardDetails(client, {
      game: detail.deck.game,
      format: detail.deck.format,
      versionId: liveVersion._id,
      revision: liveVersion.syncRevision ?? 0,
      cards: detail.cards,
    })
  }, [detail, client])

  const ownerId = access?.ownerId
  const draftVersionId =
    pinnedVersionTarget.current?.versionId ?? selectedVersionId ?? view.version?._id
  const savedNote = deck?.note
  useEffect(() => {
    keepDraft(
      ownerId,
      deckId,
      { draft, versionId: draftVersionId, pinned: pinnedVersionTarget.current },
      savedNote,
    )
  }, [deckId, draft, draftVersionId, ownerId, savedNote])

  // why: /cards edits the draft while this screen is frozen, and the effect above waits until it shows again.
  function keepSearchEdit<Result>(result: Result) {
    keepDraft(
      ownerId,
      deckId,
      {
        draft: latestDraft.current,
        versionId: pinnedVersionTarget.current?.versionId ?? draftVersionId,
        pinned: pinnedVersionTarget.current,
      },
      savedNote,
    )
    return result
  }

  function fail(cause: unknown, fallback: string) {
    setError(convexErrorMessage(cause, fallback))
  }

  async function run(work: () => Promise<void>, fallback: string) {
    if (access && !access.ready) {
      setError(access.message ?? translate("account:cloud.reconnect"))
      access.request()
      return false
    }
    try {
      setBusy(true)
      setError(undefined)
      await work()
      return true
    } catch (cause) {
      fail(cause, fallback)
      return false
    } finally {
      setBusy(false)
    }
  }

  function pinVersionTarget() {
    pinnedVersionTarget.current = versionTarget ? { ...versionTarget } : undefined
  }

  function pinnedRevisionFor(versionId: string | undefined) {
    const pinned = pinnedVersionTarget.current
    return pinned && pinned.versionId === versionId ? pinned.expectedRevision : undefined
  }

  function startEditing() {
    if (knownDeleted) return
    metadataSaveStarted.current = false
    pinVersionTarget()
    setNewListNotice(false)
    setDraft(
      openDeckDraft({
        cards: displayCards,
        note: deck?.note ?? "",
        metadataRevision: view.currentMetadataRevision,
        fromCache: detail === undefined && !versionTarget,
      }),
    )
    setError(undefined)
  }

  function ensureDraft() {
    if (!latestDraft.current.editing) startEditing()
  }

  function discardEdits() {
    setDraft(closedDeckDraft)
    setError(undefined)
  }

  function addCard(card: DeckCard): string | undefined {
    if (knownDeleted || !deck) return undefined
    ensureDraft()
    const alreadyInDraft = latestDraft.current.cards.some(
      (candidate) => printingKey(candidate) === printingKey(card),
    )
    // why: /cards calls this while the screen is frozen, so the rendered `offline` can be stale.
    const offlineNow = client ? !client.connectionState().isWebSocketConnected : offline
    if (!alreadyInDraft && offlineNow && !isCommanderPick(deck, card)) {
      const entry = offlineCardEntry(card)
      if (!entry) {
        const offlineError = translate("decks:detail.offlineCard")
        setError(offlineError)
        return offlineError
      }
      // The cached card carries the full server identity; the candidate may not.
      card = {
        ...entry.card,
        quantity: card.quantity,
        ...(card.section ? { section: card.section } : {}),
        ...(card.board ? { board: card.board } : {}),
      }
    }
    return edit({ type: "add", card }, { game, format: deck.format })
  }

  function reprintCard(previous: DeckCard, next: DeckCard) {
    if (busy) return translate("decks:saving")
    return replaceCard(previous, next, "reprint")
  }

  function replaceCard(
    previous: DeckCard,
    next: DeckCard,
    type: "replace" | "reprint" = "replace",
  ): string | undefined {
    if (knownDeleted || !deck) return undefined
    ensureDraft()
    let resolvedNext = next
    const alreadyInDraft = latestDraft.current.cards.some(
      (candidate) => printingKey(candidate) === printingKey(next),
    )
    const offlineNow = client ? !client.connectionState().isWebSocketConnected : offline
    if (!alreadyInDraft && offlineNow && !isCommanderPick(deck, next)) {
      const entry = offlineCardEntry(next)
      if (!entry) {
        const offlineError = translate("decks:detail.offlineCard")
        setError(offlineError)
        return offlineError
      }
      const { section: _section, board: _board, commanderColor: _color, ...cached } = entry.card
      resolvedNext = {
        ...cached,
        quantity: next.quantity,
        section: cardSection(next),
        ...(next.board ? { board: next.board } : {}),
        ...(next.commanderColor ? { commanderColor: next.commanderColor } : {}),
      }
    }
    return edit({ type, previous, next: resolvedNext }, { game, format: deck.format })
  }

  /**
   * The known-cards entry an offline add may draw from, or undefined when the card is
   * unknown. Entries must match the deck's game system, so a Magic printing never
   * lands in a Yugioh deck.
   */
  function offlineCardEntry(card: DeckCard): KnownCardEntry | undefined {
    const localCard =
      catalogReleased &&
      hasRichLocalCatalog(game) &&
      card.game === game &&
      card.cardId &&
      card.identityNamespace
    // why: a card scanned by name has no printing, and a cached printing of it must not fill one in.
    if (localCard && !card.printingId) return { card, game }
    const entry = versionCache.knownCards[cachedCardIdentity(card)]
    if (entry !== undefined && entry.game === game) return entry
    return localCard ? { card, game } : undefined
  }

  function removeCard(card: DeckCard) {
    if (knownDeleted || !deck) return
    ensureDraft()
    edit({ type: "remove", card }, { game, format: deck.format })
  }

  function focusCard(card: DeckCard) {
    setFocusedKey(printingKey(card))
  }

  function chooseCommander(color?: DeckCard["commanderColor"]) {
    if (!focusedCard || !deck || knownDeleted || cardsUnavailable || editableCached) return
    setFocusedKey(undefined)
    ensureDraft()
    setError(
      edit(
        { type: "chooseCommander", card: focusedCard, details, color },
        { game, format: deck.format },
      ),
    )
  }

  function decrementFocusedCard(card: DeckCard) {
    if (card.quantity <= 1) setFocusedKey(undefined)
    removeCard(card)
  }

  async function save() {
    if (metadataSaveStarted.current) return
    metadataSaveStarted.current = true
    if (knownDeleted) {
      metadataSaveStarted.current = false
      fail(new Error("This deck was deleted."), translate("decks:detail.saveFailed"))
      return
    }
    const cardTarget = pinnedVersionTarget.current ?? versionTarget
    const noteRevision = draft.metadataRevision
    const plan = planDeckSave({
      changes: view.changes,
      canQueueCards: view.canQueueVersions && Boolean(cardTarget),
      canQueueNote: view.canQueueMetadata && noteRevision !== undefined,
    })
    const newList = plan.cards !== "none" && startsNewList(draft.base, draft.cards, game)
    const finish = () => {
      captureAnalytics("deck_used", { feature: "saved" })
      setNewListNotice(newList)
      const after = latestDraft.current
      if (after.cards === draft.cards && after.note === draft.note) {
        setDraft(closeDeckDraft(after))
        return
      }
      // why: /cards adds and note edits can land while the save is in flight; they stay as changes on top of what was saved.
      pinnedVersionTarget.current = undefined
      metadataSaveStarted.current = false
      // why: the note write just moved the deck's revision, so the old one would read as a conflict next save.
      const metadataRevision =
        plan.note === "queue" && noteRevision !== undefined
          ? noteRevision + 1
          : plan.note === "mutation"
            ? undefined
            : after.metadataRevision
      setDraft({ ...after, base: draft.cards, metadataRevision })
    }
    if (plan.immediate) {
      try {
        setError(undefined)
        if (plan.cards === "queue" && cardTarget)
          versionWrites.update(
            deckId,
            cardTarget.versionId,
            draft.cards,
            cardTarget.expectedRevision,
          )
        if (plan.note === "queue" && noteRevision !== undefined)
          metadataWrites.update(deckId, { note: draft.note }, noteRevision)
        if (plan.note === "mutation")
          await updateDeck({ deckId: deckId as Id<"decks">, note: draft.note })
        finish()
      } catch (cause) {
        metadataSaveStarted.current = false
        fail(cause, translate("decks:detail.saveFailed"))
      }
      return
    }
    const saved = await run(async () => {
      if (plan.cards === "mutation") {
        await saveVersion({
          deckId: deckId as Id<"decks">,
          ...(version ? { versionId: version._id } : {}),
          cards: draft.cards,
        })
      }
      if (plan.note === "queue" && noteRevision !== undefined)
        metadataWrites.update(deckId, { note: draft.note }, noteRevision)
      else if (plan.note === "mutation")
        await updateDeck({ deckId: deckId as Id<"decks">, note: draft.note })
      finish()
    }, translate("decks:detail.saveFailed"))
    if (!saved) metadataSaveStarted.current = false
  }

  async function bringVersion(versionId: Id<"deckVersions">) {
    setBringingPending(versionId)
    await run(async () => {
      await setBringingVersion({ deckId: deckId as Id<"decks">, versionId })
    }, translate("decks:play.bringFailed"))
    setBringingPending(undefined)
  }

  function chooseVersion(versionId: DeckVersionRef) {
    if (busy || pendingTransfer) return
    multiSelect.exit()
    setNewListNotice(false)
    setSelectedVersionId(versionId)
  }

  const readVersionCacheCards = versionCache.readCards
  const recordVersionCacheCards = versionCache.record
  const pendingVersionWrites = versionWrites.pending
  const mappedVersion = versionWrites.mappedVersion
  const mappedVersionId = versionWrites.mappedVersionId

  const getCachedCompareCards = useCallback(
    (versionId: string): readonly DeckCard[] | undefined => {
      if (versionId === activeVersionId && !cardsUnavailable) return displayCards
      const pending = newestPendingCardWrite(
        pendingVersionWrites.filter((write) => write.deckId === deckId),
        versionId,
        mappedVersion,
      )
      if (pending) return mergedPrintings(pending.cards as DeckCard[])
      const resolvedId = serverVersionId(versionId as DeckVersionRef, mappedVersionId) ?? versionId
      if (offline || isProvisionalVersionId(resolvedId)) {
        const cached = readVersionCacheCards(resolvedId)
        return cached ? deckCardsFromRows(cached) : undefined
      }
      return undefined
    },
    [
      activeVersionId,
      cardsUnavailable,
      deckId,
      displayCards,
      mappedVersion,
      mappedVersionId,
      offline,
      pendingVersionWrites,
      readVersionCacheCards,
    ],
  )

  const loadCompareCards = useCallback(
    async (versionId: string): Promise<readonly DeckCard[] | undefined> => {
      const immediate = getCachedCompareCards(versionId)
      if (immediate !== undefined) return immediate
      const resolvedId = serverVersionId(versionId as DeckVersionRef, mappedVersionId) ?? versionId
      if (isProvisionalVersionId(resolvedId) || offline || !client) {
        const cached = readVersionCacheCards(resolvedId)
        return cached ? deckCardsFromRows(cached) : undefined
      }
      try {
        const read = await client.query(api.decks.readVersion, {
          deckId: deckId as Id<"decks">,
          versionId: resolvedId as Id<"deckVersions">,
        })
        recordVersionCacheCards(resolvedId, read.version.revision, read.cards)
        return deckCardsFromRows(read.cards)
      } catch (cause) {
        const cached = readVersionCacheCards(resolvedId)
        if (cached) return deckCardsFromRows(cached)
        throw cause
      }
    },
    [
      client,
      deckId,
      getCachedCompareCards,
      mappedVersionId,
      offline,
      readVersionCacheCards,
      recordVersionCacheCards,
    ],
  )

  function startNewVersion() {
    setError(undefined)
    if (!view.canAddVersion) {
      const limit = view.versionLimit
      setError(translate("decks:detail.versionLimit", { count: limit }))
      return
    }
    setDialog("newVersion")
  }

  async function submitNewVersion({ name, note, copyCards }: DeckVersionDraft) {
    if (view.canQueueVersions) {
      // Copy captures what the user currently sees locally, queue overlay included;
      // a server snapshot fromVersionId would silently miss pending offline cards.
      const captured = copyCards ? view.versionCapture : undefined
      if (copyCards && captured === undefined) {
        setError(translate("decks:detail.cardsNotSaved"))
        return
      }
      try {
        const provisionalId = versionWrites.createVersion(
          deckId,
          name.trim(),
          note.trim(),
          captured ?? [],
        )
        setSelectedVersionId(provisionalId)
        setDialog("none")
      } catch (cause) {
        fail(cause, translate("decks:detail.createVersionFailed"))
      }
      return
    }
    if (!detail) {
      setError(translate("decks:detail.reconnectForVersions"))
      return
    }
    await run(async () => {
      const versionId = await createVersion({
        deckId: deckId as Id<"decks">,
        name,
        ...(note.trim() ? { note } : {}),
        ...(copyCards && version ? { fromVersionId: version._id } : {}),
      })
      setSelectedVersionId(versionId)
      setDialog("none")
    }, translate("decks:detail.createVersionFailed"))
  }

  async function submitRenameVersion({ name, note }: DeckVersionRename) {
    if (view.canQueueVersions && activeVersionId) {
      try {
        versionWrites.renameVersion(
          deckId,
          activeVersionId,
          { ...(name === undefined ? {} : { name }), note },
          pinnedRevisionFor(activeVersionId) ?? versionTarget?.expectedRevision ?? 0,
        )
        setDialog("none")
      } catch (cause) {
        fail(cause, translate("decks:detail.updateVersionFailed"))
      }
      return
    }
    if (!version) return
    await run(async () => {
      await updateVersion({ versionId: version._id, ...(name === undefined ? {} : { name }), note })
      setDialog("none")
    }, translate("decks:detail.updateVersionFailed"))
  }

  function startDeleteVersion() {
    setError(undefined)
    if (!draft.editing) pinVersionTarget()
    setDialog("deleteVersion")
  }

  async function confirmDeleteVersion() {
    const versionId = version?._id ?? (activeVersionSummary ? activeVersionId : undefined)
    if (!versionId) return
    const expectedRevision = pinnedRevisionFor(versionId) ?? versionTarget?.expectedRevision ?? 0
    if (view.canQueueVersions) {
      try {
        versionWrites.deleteVersion(deckId, versionId, expectedRevision)
        setSelectedVersionId(undefined)
        setDialog("none")
      } catch (cause) {
        fail(cause, translate("decks:detail.deleteVersionFailed"))
      }
      return
    }
    await run(async () => {
      if (!version) return
      await deleteVersion({ versionId: version._id })
      setSelectedVersionId(undefined)
      setDialog("none")
    }, translate("decks:detail.deleteVersionFailed"))
  }

  async function submitSettings({ name, format }: { name: string; format: string }) {
    if (knownDeleted) {
      settingsSaveStarted.current = false
      fail(new Error("This deck was deleted."), translate("decks:detail.updateFailed"))
      return
    }
    if (view.canQueueMetadata && settingsMetadataRevision !== undefined) {
      if (settingsSaveStarted.current) return
      settingsSaveStarted.current = true
      try {
        setError(undefined)
        metadataWrites.update(deckId, { name, format }, settingsMetadataRevision)
        setDialog("none")
      } catch (cause) {
        settingsSaveStarted.current = false
        fail(cause, translate("decks:detail.updateFailed"))
      }
      return
    }
    await run(async () => {
      await updateDeck({ deckId: deckId as Id<"decks">, name, format })
      setDialog("none")
    }, translate("decks:detail.updateFailed"))
  }

  const needsConnection =
    (access && !access.ready) || offline
      ? (access?.message ?? translate("account:cloud.reconnect"))
      : undefined
  const pendingSuggestions =
    useQuery(
      api.deckSuggestions.pendingCount,
      detailQueryActive ? { deckId: deckId as Id<"decks"> } : "skip",
    ) ?? 0
  const queuedOrOnline = view.canQueueMetadata ? undefined : needsConnection
  const canOpenCollection = !knownDeleted && !cardsUnavailable
  const canAddToCollection = canOpenCollection && cards.length > 0
  const canEditCards =
    !busy && !pendingTransfer && !cardsUnavailable && !editableCached && !knownDeleted
  const canSelect =
    cards.length > 0 && !pendingTransfer && !cardsUnavailable && !editableCached && !knownDeleted
  useEffect(() => {
    if (
      !pendingTransfer ||
      selectedVersionId !== undefined ||
      !activeVersionId ||
      activeVersionId === pendingTransfer.sourceVersionId
    ) {
      return
    }
    if (view.versionRows.some((row) => row._id === pendingTransfer.sourceVersionId)) {
      setSelectedVersionId(pendingTransfer.sourceVersionId as DeckVersionRef)
    }
  }, [pendingTransfer, selectedVersionId, activeVersionId, view.versionRows])
  const multiSelect = useDeckMultiSelect(cards, canSelect)
  const exitSelection = multiSelect.exit
  const previousVersionIdRef = useRef(activeVersionId)
  useEffect(() => {
    if (
      previousVersionIdRef.current !== undefined &&
      activeVersionId !== previousVersionIdRef.current
    ) {
      exitSelection()
      setCommittedTransfer(undefined)
    }
    previousVersionIdRef.current = activeVersionId
  }, [activeVersionId, exitSelection])
  const selectionCollectionRevision = useCollectionRevision(
    multiSelect.selecting && canOpenCollection,
  )
  const ownershipIndex = useMemo(() => {
    void selectionCollectionRevision
    if (!multiSelect.selecting || !canOpenCollection) return undefined
    return buildDeckOwnershipIndex(game, cards, statsDeckKey)
  }, [
    selectionCollectionRevision,
    multiSelect.selecting,
    canOpenCollection,
    game,
    cards,
    statsDeckKey,
  ])
  const hasSelectedMissing = useMemo(
    () =>
      ownershipIndex ? ownershipIndex.hasMissingForSelection(multiSelect.selectedCards) : false,
    [ownershipIndex, multiSelect.selectedCards],
  )
  const hasDeckPlaceCopies = useMemo(
    () => (ownershipIndex ? ownershipIndex.hasCopiesInDeckPlace(multiSelect.selectedCards) : false),
    [ownershipIndex, multiSelect.selectedCards],
  )
  const queuedVersionDeckIds = useMemo(
    () =>
      new Set<string>([
        ...versionWrites.pending.map((write) => String(write.deckId)),
        ...versionWrites.failures.map((failure) => String(failure.action.deckId)),
      ]),
    [versionWrites.pending, versionWrites.failures],
  )
  useEffect(() => {
    if (
      !multiSelect.selecting ||
      !canEditCards ||
      offline ||
      access?.ready === false ||
      typeof client?.query !== "function"
    ) {
      return
    }
    let cancelled = false
    void client
      .query(api.decks.listMine, { compact: true })
      .then((result) => {
        if (cancelled || !result || !Array.isArray(result.decks)) return
        setLiveAccountDecks(
          result.decks.map((item) => ({
            deckId: String(item._id),
            deckKey: item.deckKey,
            name: item.name,
            format: item.format,
            game: item.game ?? "mtg",
            updatedAt: item.updatedAt,
          })),
        )
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [multiSelect.selecting, canEditCards, offline, access?.ready, client])
  const targetDecks = useMemo<MoveTargetDeck[]>(() => {
    if (!multiSelect.selecting || !canEditCards) return []
    const syncedTargets = mergeAccountDeckTargets({
      game,
      excludeDeckId: deckId,
      liveDecks: liveAccountDecks,
      cachedMetadata: synced.metadata,
      writeMetadata: metadataWrites.metadata,
      queuedVersionDeckIds,
      connectionBlocked: needsConnection,
      isDeleted: (id) => isDeckKnownDeleted(id, synced.metadata, metadataWrites.metadata),
    })
    const localTargets: MoveTargetDeck[] = loadGuestDecks()
      .filter((local) => (local.deck.game ?? "mtg") === game)
      .map((local) => ({
        id: local.localId,
        kind: "local" as const,
        deckKey: local.deckKey ?? local.localId,
        name: local.deck.name,
        format: local.deck.format,
        blocked: isLocalDeckSyncing(local.localId)
          ? translate("decks:actions.editsSyncing")
          : undefined,
      }))
    return [...syncedTargets, ...localTargets]
  }, [
    multiSelect.selecting,
    canEditCards,
    liveAccountDecks,
    synced.metadata,
    metadataWrites.metadata,
    queuedVersionDeckIds,
    deckId,
    game,
    needsConnection,
  ])
  const canMoveSelected = useMemo(() => {
    if (!deck || !multiSelect.selecting || multiSelect.selectedCards.length === 0) return false
    return hasMoveSelectedTargets({
      game,
      format: deck.format,
      deckKey: statsDeckKey,
      selectedCards: multiSelect.selectedCards,
      targetDecks,
      canEditCards,
      canOpenCollection,
      hasDeckPlaceCopies,
    })
  }, [
    deck,
    multiSelect.selecting,
    multiSelect.selectedCards,
    game,
    statsDeckKey,
    targetDecks,
    canEditCards,
    canOpenCollection,
    hasDeckPlaceCopies,
  ])
  const openAddToCollection = () => {
    setAddedToCollection(undefined)
    setDialog("addToCollection")
  }
  const openAddSelectedToCollection = () => {
    setAddedToCollection(undefined)
    setDialog("addSelectedToCollection")
  }
  const putSelectedInToBuy = () => {
    if (!isPlaySystemId(game) || multiSelect.selectedCards.length === 0) return
    const saved = addSelectedCardsToToBuy(game, multiSelect.selectedCards)
    setToBuyNotice({ saved })
    multiSelect.exit()
  }
  const moveSelectedToSection = (section: string, label: string) => {
    if (!deck || !canEditCards || !multiSelect.selectedKeys) return
    const count = totalQuantity(multiSelect.selectedCards)
    ensureDraft()
    const editError = edit(
      { type: "moveMany", keys: multiSelect.selectedKeys, section },
      { game, format: deck.format },
    )
    setError(editError)
    if (!editError) {
      multiSelect.exit()
      setMovedNotice({ count, target: label })
    }
  }
  const hasUnsavedCardDraft =
    view.changes.cards ||
    (draft.editing &&
      view.committedSnapshot !== undefined &&
      cardsSignature(draft.cards) !== cardsSignature(view.committedSnapshot.cards))
  const sourceTransferBlocked = hasUnsavedCardDraft
    ? translate("decks:multiSelect.saveCardsBeforeMove")
    : offline || (access && !access.ready)
      ? (needsConnection ?? translate("account:cloud.reconnect"))
      : queuedVersionDeckIds.has(deckId)
        ? translate("decks:actions.editsSyncing")
        : !view.committedSnapshot
          ? translate("decks:detail.loading")
          : undefined
  const commitSourceCardsRemoval = async (input: {
    sourceVersionId: DeckVersionRef
    sourceExpectedRevision: number
    remainingCards: DeckCard[]
    operationId: string
  }): Promise<
    | { status: "ok" }
    | { status: "conflict" }
    | { status: "rejected"; message: string }
    | { status: "unknown"; message: string }
  > => {
    if (activeVersionIdRef.current !== input.sourceVersionId) {
      return { status: "conflict" }
    }
    const resolvedServerId = serverVersionId(input.sourceVersionId, versionWrites.mappedVersionId)
    if (queuedVersionDeckIds.has(deckId)) {
      return { status: "rejected", message: translate("decks:actions.editsSyncing") }
    }
    if (
      offline ||
      access?.ready === false ||
      !resolvedServerId ||
      isProvisionalVersionId(resolvedServerId)
    ) {
      return {
        status: "rejected",
        message: needsConnection ?? translate("decks:multiSelect.moveFailed"),
      }
    }
    try {
      const result = await syncVersionWrite({
        deckId: deckId as Id<"decks">,
        versionId: resolvedServerId,
        operationId: input.operationId,
        expectedRevision: input.sourceExpectedRevision,
        cards: cleanCardsForSync(input.remainingCards),
        returnConflict: true,
      })
      if (isSyncConflictResult(result)) return { status: "conflict" }
      setCommittedTransfer({
        versionId: resolvedServerId,
        revision: result.revision,
        cards: input.remainingCards,
      })
      versionCache.record(resolvedServerId, result.revision, input.remainingCards)
      const after = latestDraft.current
      const noteChanged = after.editing && after.note !== (deck?.note ?? "")
      if (noteChanged) {
        pinnedVersionTarget.current = {
          versionId: resolvedServerId,
          expectedRevision: result.revision,
        }
        setDraft({
          ...after,
          cards: input.remainingCards,
          base: input.remainingCards,
          undo: undefined,
        })
      } else {
        pinnedVersionTarget.current = undefined
        setDraft(closeDeckDraft(after))
        forgetAccountDraft(access?.ownerId, deckId)
      }
      return { status: "ok" }
    } catch (cause) {
      const message = convexErrorMessage(cause, translate("decks:multiSelect.moveFailed"))
      if (cause instanceof ConvexError) return { status: "rejected", message }
      return { status: "unknown", message }
    }
  }
  const finishPhysicalMoveStage = (record: PersistedDeckTransfer): boolean => {
    if (
      record.kind === "deck" &&
      canOpenCollection &&
      statsDeckKey &&
      record.targetDeckKey &&
      deckPlace(statsDeckKey) &&
      deckPlace(record.targetDeckKey)
    ) {
      const physicalMoveOperationId = record.physicalMoveOperationId ?? randomUUID()
      const physicalRecord: PersistedDeckTransfer = {
        ...record,
        stage: "physical_move",
        physicalMoveOperationId,
      }
      if (!savePersistedTransfer(transferKey, physicalRecord)) {
        setPendingTransfer(physicalRecord)
        return false
      }
      try {
        moveDeckCardsFromPlace(
          game,
          statsDeckKey,
          record.movingCards,
          record.targetDeckKey,
          undefined,
          physicalMoveOperationId,
        )
      } catch {
        setPendingTransfer(physicalRecord)
        return false
      }
    }
    clearPersistedTransfer(transferKey)
    setPendingTransfer(undefined)
    return true
  }
  const moveSelectedToDeck = async (target: MoveTargetDeck) => {
    if (
      !deck ||
      !canEditCards ||
      pendingTransfer ||
      !multiSelect.selectedKeys ||
      multiSelect.selectedCards.length === 0
    ) {
      return
    }
    if (sourceTransferBlocked) {
      setError(sourceTransferBlocked)
      return
    }
    const snapshot = view.committedSnapshot
    if (!snapshot) {
      setError(translate("decks:detail.loading"))
      return
    }
    if (target.kind === "local" && isLocalDeckSyncing(target.id)) {
      setError(translate("decks:actions.editsSyncing"))
      return
    }
    if (target.kind === "synced") {
      const blocked =
        needsConnection ??
        (queuedVersionDeckIds.has(target.id) ? translate("decks:actions.editsSyncing") : undefined)
      if (blocked) {
        setError(blocked)
        return
      }
      if (access && !access.ready) {
        setError(access.message ?? translate("account:cloud.reconnect"))
        access.request()
        return
      }
    }
    const movingCards = multiSelect.selectedCards
    const deltas = deltasFromCards(movingCards)
    const count = totalQuantity(movingCards)
    const remainingCards = subtractTransferredQuantities(snapshot.cards, deltas)
    const sourceOpId = randomUUID()
    const destOpId = randomUUID()
    const physicalOpId = randomUUID()
    let record: PersistedDeckTransfer = {
      schemaVersion: 1,
      kind: "deck",
      stage: "destination",
      sourceVersionId: snapshot.versionId,
      sourceExpectedRevision: snapshot.revision,
      sourceOperationId: sourceOpId,
      sourceRemainingCards: remainingCards,
      remainingSignature: cardsSignature(remainingCards),
      destinationOperationId: destOpId,
      physicalMoveOperationId: physicalOpId,
      targetKind: target.kind,
      targetId: target.id,
      targetDeckKey: target.deckKey,
      targetName: target.name,
      deltas,
      movingCards,
      count,
      createdAt: Date.now(),
    }
    if (!savePersistedTransfer(transferKey, record)) {
      setError(translate("decks:multiSelect.moveFailed"))
      return
    }
    setBusy(true)
    setError(undefined)
    let destinationCommitted = false
    try {
      let localCommit: ReturnType<typeof commitLocalDestination> | undefined
      let syncedCommit: Awaited<ReturnType<typeof commitSyncedDestination>> | undefined
      let targetDeckKey: string | undefined = target.deckKey
      if (target.kind === "local") {
        localCommit = commitLocalDestination({
          targetLocalId: target.id,
          movingCards,
          fallbackGame: game,
          operationId: destOpId,
        })
        if (localCommit.status !== "ok") {
          clearPersistedTransfer(transferKey)
          setError(localCommit.message)
          return
        }
        targetDeckKey = localCommit.targetDeckKey
      } else {
        syncedCommit = await commitSyncedDestination({
          queryDetail: (id) => client.query(api.decks.detail, { deckId: id }),
          writeVersion: syncVersionWrite,
          targetDeckId: target.id as Id<"decks">,
          targetDeckKey: target.deckKey,
          movingCards,
          fallbackGame: game,
          operationId: destOpId,
          onPrepared: (prepared) => {
            const preparedRecord: PersistedDeckTransfer = {
              ...record,
              destinationVersionId: prepared.versionId,
              destinationExpectedRevision: prepared.expectedRevision,
              destinationCards: prepared.mergedCards,
              targetDeckKey: prepared.targetDeckKey ?? record.targetDeckKey,
            }
            if (!savePersistedTransfer(transferKey, preparedRecord)) return false
            record = preparedRecord
            return true
          },
        })
        if (syncedCommit.status === "conflict") {
          clearPersistedTransfer(transferKey)
          setError(translate("decks:multiSelect.targetChanged"))
          return
        }
        if (syncedCommit.status !== "ok") {
          clearPersistedTransfer(transferKey)
          setError(syncedCommit.message)
          return
        }
        targetDeckKey = syncedCommit.targetDeckKey
      }
      destinationCommitted = true
      record = {
        ...record,
        stage: "source_removal",
        targetDeckKey,
        sourceWriteUnknown: true,
      }
      if (!savePersistedTransfer(transferKey, record)) {
        setPendingTransfer(record)
        multiSelect.exit()
        setError(translate("decks:multiSelect.moveFailed"))
        return
      }
      const sourceResult = await commitSourceCardsRemoval({
        sourceVersionId: snapshot.versionId as DeckVersionRef,
        sourceExpectedRevision: snapshot.revision,
        remainingCards,
        operationId: sourceOpId,
      })
      if (sourceResult.status === "ok") {
        const physicalDone = finishPhysicalMoveStage(record)
        multiSelect.exit()
        if (physicalDone) setMovedNotice({ count, target: target.name })
        return
      }
      if (sourceResult.status === "unknown") {
        record = { ...record, sourceWriteUnknown: true }
        savePersistedTransfer(transferKey, record)
        setPendingTransfer(record)
        multiSelect.exit()
        return
      }
      record = { ...record, sourceWriteUnknown: false }
      const sourceError =
        sourceResult.status === "conflict"
          ? translate("decks:multiSelect.sourceChanged")
          : sourceResult.message
      if (syncedCommit?.status === "ok") {
        const rollbackOpId = randomUUID()
        const rollbackRecord: PersistedDeckTransfer = {
          ...record,
          stage: "rolling_back",
          rollbackOperationId: rollbackOpId,
          rollbackTargetVersionId: syncedCommit.targetVersionId,
          rollbackExpectedRevision: syncedCommit.newRevision,
          rollbackPreviousCards: syncedCommit.previousCards,
        }
        if (!savePersistedTransfer(transferKey, rollbackRecord)) {
          setPendingTransfer(record)
          multiSelect.exit()
          return
        }
        const rollbackResult = await rollbackSyncedDestination({
          writeVersion: syncVersionWrite,
          commit: syncedCommit,
          operationId: rollbackOpId,
        })
        if (rollbackResult.status === "ok") {
          clearPersistedTransfer(transferKey)
          setPendingTransfer(undefined)
          setError(sourceError)
          return
        }
        if (rollbackResult.status === "unknown") {
          setPendingTransfer(rollbackRecord)
          multiSelect.exit()
          return
        }
        savePersistedTransfer(transferKey, record)
        setPendingTransfer(record)
        multiSelect.exit()
        return
      }
      savePersistedTransfer(transferKey, record)
      const rolledBack =
        localCommit?.status === "ok" ? rollbackLocalDestination(localCommit, destOpId) : false
      if (rolledBack) {
        clearPersistedTransfer(transferKey)
        setPendingTransfer(undefined)
        setError(sourceError)
        return
      }
      setPendingTransfer(record)
      multiSelect.exit()
    } catch (cause) {
      if (!destinationCommitted && !record.destinationVersionId) {
        clearPersistedTransfer(transferKey)
        setError(convexErrorMessage(cause, translate("decks:multiSelect.moveFailed")))
      } else {
        setPendingTransfer(record)
        multiSelect.exit()
      }
    } finally {
      setBusy(false)
    }
  }
  const moveSelectedToPlace = async (
    binderId: string | undefined,
    label: string,
    newPlaceName?: string,
  ) => {
    if (
      !deck ||
      !canEditCards ||
      pendingTransfer ||
      !statsDeckKey ||
      !multiSelect.selectedKeys ||
      multiSelect.selectedCards.length === 0
    ) {
      return
    }
    if (sourceTransferBlocked) {
      setError(sourceTransferBlocked)
      return
    }
    const snapshot = view.committedSnapshot
    if (!snapshot) {
      setError(translate("decks:detail.loading"))
      return
    }
    const movingCards = multiSelect.selectedCards
    const deltas = deltasFromCards(movingCards)
    const remainingCards = subtractTransferredQuantities(snapshot.cards, deltas)
    const sourceOpId = randomUUID()
    const destOpId = randomUUID()
    let record: PersistedDeckTransfer = {
      schemaVersion: 1,
      kind: "place",
      stage: "destination",
      sourceVersionId: snapshot.versionId,
      sourceExpectedRevision: snapshot.revision,
      sourceOperationId: sourceOpId,
      sourceRemainingCards: remainingCards,
      remainingSignature: cardsSignature(remainingCards),
      destinationOperationId: destOpId,
      targetKind: "place",
      targetId: binderId,
      targetName: label,
      deltas,
      movingCards,
      count: totalQuantity(movingCards),
      createdAt: Date.now(),
    }
    if (!savePersistedTransfer(transferKey, record)) {
      setError(translate("decks:multiSelect.moveFailed"))
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const placeCommit = commitPlaceDestination({
        game,
        sourceDeckKey: statsDeckKey,
        movingCards,
        targetBinderId: binderId,
        newPlaceName,
        operationId: destOpId,
      })
      if (placeCommit.status === "empty") {
        clearPersistedTransfer(transferKey)
        setError(translate("decks:multiSelect.noCopiesInDeck"))
        return
      }
      if (placeCommit.status !== "ok") {
        clearPersistedTransfer(transferKey)
        setError(placeCommit.message)
        return
      }
      const targetLabel = placeCommit.targetLabel ?? label
      record = {
        ...record,
        stage: "source_removal",
        targetId: placeCommit.targetBinderId,
        targetName: targetLabel,
        count: placeCommit.totalCopies,
        sourceWriteUnknown: true,
      }
      if (!savePersistedTransfer(transferKey, record)) {
        setPendingTransfer(record)
        multiSelect.exit()
        setError(translate("decks:multiSelect.moveFailed"))
        return
      }
      const sourceResult = await commitSourceCardsRemoval({
        sourceVersionId: snapshot.versionId as DeckVersionRef,
        sourceExpectedRevision: snapshot.revision,
        remainingCards,
        operationId: sourceOpId,
      })
      if (sourceResult.status === "ok") {
        clearPersistedTransfer(transferKey)
        setPendingTransfer(undefined)
        multiSelect.exit()
        setMovedNotice({ count: placeCommit.totalCopies, target: targetLabel })
        return
      }
      if (sourceResult.status === "unknown") {
        record = { ...record, sourceWriteUnknown: true }
        savePersistedTransfer(transferKey, record)
        setPendingTransfer(record)
        multiSelect.exit()
        return
      }
      record = { ...record, sourceWriteUnknown: false }
      savePersistedTransfer(transferKey, record)
      const rolledBack = rollbackPlaceDestination(placeCommit, randomUUID())
      if (rolledBack) {
        clearPersistedTransfer(transferKey)
        setPendingTransfer(undefined)
        setError(
          sourceResult.status === "conflict"
            ? translate("decks:multiSelect.sourceChanged")
            : sourceResult.message,
        )
        return
      }
      setPendingTransfer(record)
      multiSelect.exit()
    } finally {
      setBusy(false)
    }
  }
  const retryPendingTransfer = async () => {
    if (!pendingTransfer || !deck || busy) return
    setBusy(true)
    setError(undefined)
    try {
      let record = pendingTransfer
      if (record.stage === "physical_move") {
        try {
          if (
            canOpenCollection &&
            statsDeckKey &&
            record.targetDeckKey &&
            deckPlace(statsDeckKey) &&
            deckPlace(record.targetDeckKey)
          ) {
            moveDeckCardsFromPlace(
              game,
              statsDeckKey,
              record.movingCards,
              record.targetDeckKey,
              undefined,
              record.physicalMoveOperationId,
            )
          }
          clearPersistedTransfer(transferKey)
          setPendingTransfer(undefined)
          setMovedNotice({ count: record.count, target: record.targetName })
        } catch (cause) {
          setError(convexErrorMessage(cause, translate("decks:multiSelect.placeMoveFailed")))
        }
        return
      }
      if (record.stage === "rolling_back") {
        if (offline || (access && !access.ready)) {
          setError(needsConnection ?? translate("account:cloud.reconnect"))
          return
        }
        const resumed = await resumeSyncedRollback({
          writeVersion: syncVersionWrite,
          record,
        })
        if (resumed.status === "ok") {
          clearPersistedTransfer(transferKey)
          setPendingTransfer(undefined)
          setError(translate("decks:multiSelect.sourceChanged"))
          return
        }
        if (resumed.status === "unknown") {
          setError(resumed.message)
          return
        }
        const {
          rollbackOperationId: _rollbackOp,
          rollbackTargetVersionId: _rollbackTarget,
          rollbackExpectedRevision: _rollbackRev,
          rollbackPreviousCards: _rollbackCards,
          ...withoutRollback
        } = record
        const nextRecord: PersistedDeckTransfer = {
          ...withoutRollback,
          stage: "source_removal",
          sourceWriteUnknown: false,
        }
        savePersistedTransfer(transferKey, nextRecord)
        setPendingTransfer(nextRecord)
        setError(translate("decks:multiSelect.targetChanged"))
        return
      }
      if (record.stage === "destination") {
        if (
          record.targetKind === "synced" &&
          record.destinationVersionId &&
          record.destinationExpectedRevision !== undefined &&
          record.destinationCards
        ) {
          if (offline || (access && !access.ready)) {
            setError(needsConnection ?? translate("account:cloud.reconnect"))
            return
          }
          const resumed = await resumeSyncedDestination({
            writeVersion: syncVersionWrite,
            record,
          })
          if (resumed.status === "conflict") {
            clearPersistedTransfer(transferKey)
            setPendingTransfer(undefined)
            setError(translate("decks:multiSelect.targetChanged"))
            return
          }
          if (resumed.status !== "ok") {
            setError(resumed.message)
            return
          }
          record = { ...record, stage: "source_removal", sourceWriteUnknown: true }
          savePersistedTransfer(transferKey, record)
          setPendingTransfer(record)
        } else if (
          record.targetKind === "local" &&
          isLocalDestinationCommitted(record.targetId, record.destinationOperationId)
        ) {
          record = { ...record, stage: "source_removal", sourceWriteUnknown: true }
          savePersistedTransfer(transferKey, record)
          setPendingTransfer(record)
        } else if (record.targetKind === "place") {
          const receipt = loadPlaceDestinationReceipt(record.destinationOperationId)
          const movedTotal = receipt?.reduce((sum, item) => sum + item.quantity, 0) ?? 0
          if (movedTotal > 0) {
            record = {
              ...record,
              stage: "source_removal",
              count: movedTotal,
              sourceWriteUnknown: true,
            }
            savePersistedTransfer(transferKey, record)
            setPendingTransfer(record)
          } else {
            clearPersistedTransfer(transferKey)
            setPendingTransfer(undefined)
            setError(translate("decks:multiSelect.moveFailed"))
            return
          }
        } else {
          clearPersistedTransfer(transferKey)
          setPendingTransfer(undefined)
          setError(translate("decks:multiSelect.moveFailed"))
          return
        }
      }
      if (queuedVersionDeckIds.has(deckId)) {
        setError(translate("decks:actions.editsSyncing"))
        return
      }
      if (offline || (access && !access.ready)) {
        setError(needsConnection ?? translate("account:cloud.reconnect"))
        return
      }
      const snapshot = view.committedSnapshot
      if (!snapshot || snapshot.versionId !== record.sourceVersionId) {
        if (
          view.hasVersionRows &&
          !view.versionRows.some((row) => row._id === record.sourceVersionId)
        ) {
          clearPersistedTransfer(transferKey)
          setPendingTransfer(undefined)
          return
        }
        setError(translate("decks:multiSelect.sourceChanged"))
        return
      }
      if (
        record.sourceExpectedRevision !== undefined &&
        record.sourceRemainingCards &&
        (snapshot.revision === record.sourceExpectedRevision || record.sourceWriteUnknown)
      ) {
        const replay = await commitSourceCardsRemoval({
          sourceVersionId: record.sourceVersionId as DeckVersionRef,
          sourceExpectedRevision: record.sourceExpectedRevision,
          remainingCards: record.sourceRemainingCards,
          operationId: record.sourceOperationId,
        })
        if (replay.status === "ok") {
          const physicalDone = finishPhysicalMoveStage(record)
          if (physicalDone) setMovedNotice({ count: record.count, target: record.targetName })
          return
        }
        if (replay.status === "unknown") {
          setError(replay.message)
          return
        }
        record = { ...record, sourceWriteUnknown: false }
        savePersistedTransfer(transferKey, record)
        setPendingTransfer(record)
        if (replay.status === "rejected") {
          setError(replay.message)
          return
        }
        if (snapshot.revision === record.sourceExpectedRevision) {
          setError(translate("decks:multiSelect.sourceChanged"))
          return
        }
      }
      const remainingCards = subtractTransferredQuantities(snapshot.cards, record.deltas)
      const nextOpId = randomUUID()
      record = {
        ...record,
        sourceExpectedRevision: snapshot.revision,
        sourceOperationId: nextOpId,
        sourceRemainingCards: remainingCards,
        remainingSignature: cardsSignature(remainingCards),
        sourceWriteUnknown: true,
      }
      if (!savePersistedTransfer(transferKey, record)) {
        setError(translate("decks:multiSelect.moveFailed"))
        return
      }
      setPendingTransfer(record)
      const result = await commitSourceCardsRemoval({
        sourceVersionId: record.sourceVersionId as DeckVersionRef,
        sourceExpectedRevision: snapshot.revision,
        remainingCards,
        operationId: nextOpId,
      })
      if (result.status !== "ok") {
        if (result.status === "conflict" || result.status === "rejected") {
          record = { ...record, sourceWriteUnknown: false }
          savePersistedTransfer(transferKey, record)
          setPendingTransfer(record)
        }
        setError(
          result.status === "conflict"
            ? translate("decks:multiSelect.sourceChanged")
            : result.message,
        )
        return
      }
      const physicalDone = finishPhysicalMoveStage(record)
      if (physicalDone) setMovedNotice({ count: record.count, target: record.targetName })
    } finally {
      setBusy(false)
    }
  }
  const removeCards = (keys: ReadonlySet<string>) => {
    if (!deck || !canEditCards) return
    ensureDraft()
    const editError = edit({ type: "removeMany", keys, undo: true }, { game, format: deck.format })
    setError(editError)
    if (!editError) multiSelect.exit()
  }
  const place = useDeckPlace(deck ? statsDeckKey : undefined, deck?.name ?? "")
  const deckStats = useDeckKeyStats(statsDeckKey, tracksResults(game) && (access?.ready ?? false))
  const deckRecord = deckStats && allRecord(deckStats)
  const markFocusedOwned = useMarkCardOwned(
    { deckKey: statsDeckKey, name: deck?.name ?? "", game },
    canOpenCollection ? focusedCard : undefined,
  )
  const copyDeckList = () => {
    setLinkCopied(false)
    void Clipboard.setStringAsync(exportDeckText(game, cards)).then(
      (copied) => {
        if (!copied) return
        setDialog("none")
        setListCopied(true)
      },
      () => {},
    )
  }
  function shareTo(mode: ShareMode) {
    setDialog("none")
    setLinkCopied(false)
    if (mode === "pull") {
      const title = deck?.name ?? translate("decks:pullList.title")
      const built = buildDeckPullListItems(game, cards, title, statsDeckKey)
      if (!built.ok) {
        setError(pullListBuildErrorMessage(built, "deck"))
        return
      }
      void run(async () => {
        const { token } = await createPullList({
          title,
          game,
          ...(statsDeckKey ? { sourceDeckKey: statsDeckKey } : {}),
          items: built.items,
        })
        setPullListToken(token)
        const outcome = await sharePullListLink(title, token)
        if (outcome === "copied") setLinkCopied(true)
      }, translate("decks:pullList.createFailed"))
      return
    }
    void run(async () => {
      const { token } = await shareDeck({ deckId: deckId as Id<"decks">, mode })
      const config = readPublicCloudConfig()
      const url = config.configured ? shareUrl(config.value.inviteOrigin, token) : undefined
      if (!url) throw new Error(translate("decks:shared.shareFailed"))
      // why: browsers without a share sheet (desktop Firefox) reject Share.share, so the link is copied instead.
      if (Platform.OS === "web" && typeof navigator.share !== "function") {
        await Clipboard.setStringAsync(url)
        setLinkCopied(true)
        return
      }
      const name = deck?.name ?? ""
      // why: the message already holds the link; also passing `url` makes iOS Messages attach it twice.
      await Share.share({
        message: translate("decks:shared.message", { name, url }),
      }).catch((cause: unknown) => {
        // why: closing the browser's share sheet rejects with AbortError, which is not a failure.
        if (!(cause instanceof Error && cause.name === "AbortError")) throw cause
      })
    }, translate("decks:shared.shareFailed"))
  }
  const latestVersionNumber = Math.max(...view.versionRows.map((row) => row.versionNumber))
  const shelfDeck = synced.decks.find((candidate) => candidate._id === deckId)
  const savedBringingId = detail
    ? detail.deck.bringingVersionId
    : shelfDeck && "bringingVersionId" in shelfDeck
      ? shelfDeck.bringingVersionId
      : undefined
  const bringingId =
    bringingPending ??
    view.versionRows.find((row) => row._id === savedBringingId)?._id ??
    view.versionRows.find((row) => row.versionNumber === latestVersionNumber)?._id
  const playVersionId = matchVersionId && detail && bringingId ? bringingId : matchVersionId
  function openVersions() {
    if (latestDraft.current.editing) discardEdits()
    setDialog("versions")
  }
  const deckActions: DeckAction[] = [
    ...(canSelect
      ? [
          {
            id: "selectCards",
            label: translate("decks:multiSelect.selectCards"),
            onPress: () => {
              setDialog("none")
              multiSelect.enter()
            },
          },
        ]
      : []),
    ...(onAddMatch && playVersionId
      ? [
          {
            id: "addResult",
            label: translate("decks:deckView.addMatch"),
            onPress: () => {
              setDialog("none")
              onAddMatch(playVersionId, deck?.name ?? "")
            },
          },
        ]
      : []),
    ...(statsDeckKey && canOpenCollection
      ? [
          {
            id: "built",
            label: translate("decks:built.label"),
            detail: translate(place ? "decks:built.on" : "decks:built.off"),
            selected: Boolean(place),
            onPress: () => setDialog(place ? "takeApart" : "gather"),
          },
        ]
      : []),
    ...(view.hasVersionRows
      ? [
          {
            id: "versions",
            label: translate("decks:detail.versions"),
            onPress: openVersions,
          },
        ]
      : []),
    {
      id: "details",
      label: translate("decks:actions.nameAndFormat"),
      blocked: queuedOrOnline,
      onPress: () => {
        settingsSaveStarted.current = false
        setSettingsMetadataRevision(view.currentMetadataRevision)
        setDialog("settings")
      },
    },
    ...(canAddToCollection
      ? [
          {
            id: "addToCollection",
            label: translate("decks:collection.addToCollection"),
            onPress: openAddToCollection,
          },
        ]
      : []),
    ...(onMovedToDevice
      ? [
          {
            id: "move",
            label: translate("decks:actions.moveToDevice"),
            blocked:
              needsConnection ??
              (hasQueuedEdits ? translate("decks:actions.editsSyncing") : undefined),
            onPress: () => setDialog("moveDeck"),
          },
        ]
      : []),
    ...(sideboard?.canSwap
      ? [
          {
            id: "sideboard",
            label: translate("decks:sideboard.open"),
            onPress: () => setDialog("sideboard"),
          },
        ]
      : []),
    ...(cards.length > 0
      ? [
          {
            id: "copyList",
            label: translate("decks:collection.copyList"),
            onPress: copyDeckList,
          },
        ]
      : []),
    {
      id: "share",
      label: translate("decks:actions.share"),
      blocked: needsConnection ?? (detail ? undefined : translate("decks:detail.loading")),
      onPress: () => setDialog("shareDeck"),
    },
    ...(onOpenSuggestions && pendingSuggestions
      ? [
          {
            id: "suggestions",
            label: translate("decks:suggestions.withCount", { count: pendingSuggestions }),
            onPress: () => {
              setDialog("none")
              onOpenSuggestions()
            },
          },
        ]
      : []),
    ...(detail?.shared
      ? [
          {
            id: "unshare",
            label: translate("decks:actions.stopSharing"),
            blocked: needsConnection,
            onPress: () => {
              setDialog("none")
              setLinkCopied(false)
              void run(async () => {
                await unshareDeck({ deckId: deckId as Id<"decks"> })
              }, translate("decks:shared.stopFailed"))
            },
          },
        ]
      : []),
    ...(canEditCards && cards.length > 0
      ? [
          {
            id: "clear",
            label: translate("decks:actions.clear"),
            destructive: true,
            onPress: () => {
              setDialog("none")
              removeCards(new Set(cards.map(printingKey)))
            },
          },
        ]
      : []),
    {
      id: "delete",
      label: translate("decks:actions.delete"),
      destructive: true,
      blocked: queuedOrOnline,
      onPress: () => setDialog("deleteDeck"),
    },
  ]

  async function keepOnDevice() {
    if (!onMovedToDevice) return
    await run(async () => {
      const localId = await moveToDevice(deckId as Id<"decks">)
      setDialog("none")
      onMovedToDevice(localId)
    }, translate("decks:deckLimit.moveFailed"))
  }

  async function deleteDeck() {
    if (view.canQueueMetadata) {
      try {
        setError(undefined)
        metadataWrites.remove(deckId)
        if (statsDeckKey) deleteBinderKeepingCards(statsDeckKey)
        setDialog("none")
        onBack()
      } catch (cause) {
        fail(cause, translate("decks:detail.deleteFailed"))
      }
      return
    }
    await run(async () => {
      await archiveDeck({ deckId: deckId as Id<"decks"> })
      if (statsDeckKey) deleteBinderKeepingCards(statsDeckKey)
      setDialog("none")
      onBack()
    }, translate("decks:detail.deleteFailed"))
  }

  if (!deck)
    return (
      <DeckDetailPlaceholder
        summary={summary}
        onBack={onBack}
        access={access}
        failure={knownDeleted ? { kind: "missing", retry: onBack } : undefined}
      />
    )

  const configuredSections = localizedDeckSections(deck.game, deck.format)
  const { accountMetadata, versionConflict, versionCardConflict, failureMessage } = view
  const copyFromVersion = activeVersionSummary ?? version
  const syncError =
    failedEdit || failedCardEdit ? (
      <Button tx="decks:detail.reviewChanges" onPress={() => setDialog("syncConflict")} />
    ) : undefined

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={themed($screen)}
    >
      <DeckView
        name={deck.name}
        deckKey={statsDeckKey}
        game={deck.game}
        format={deck.format}
        cards={cards}
        note={view.note}
        changes={changes}
        busy={busy}
        cardsUnavailable={cardsUnavailable}
        cardsLoading={detailQueryActive ? !offline || firstConnectionPending : access?.loading}
        addUnavailable={
          offline && !detail && offlineCandidates.length === 0 && !localCatalogReady
            ? translate("decks:detail.noOfflineCards")
            : undefined
        }
        editingDisabled={knownDeleted || Boolean(pendingTransfer)}
        detailsDisabled={view.changes.any || Boolean(pendingTransfer)}
        version={
          view.versionRows.length >= 2 && activeVersionSummary
            ? {
                label: translate("decks:deckView.versionShort", {
                  number: activeVersionSummary.versionNumber,
                }),
                onPress:
                  view.changes.any || multiSelect.selecting || busy || Boolean(pendingTransfer)
                    ? undefined
                    : () => setDialog("playingNext"),
              }
            : undefined
        }
        record={deckRecord}
        built={Boolean(place)}
        match={
          sideboard && {
            swaps: swapCount(sideboard.swaps.in),
            onPress: sideboard.canSwap ? () => setDialog("sideboard") : undefined,
          }
        }
        onBack={onBack}
        onSave={save}
        onDiscard={discardEdits}
        onStartGame={
          knownDeleted
            ? undefined
            : () =>
                finishCurrent.finishCurrentThen((previous) => openSetupWithDeck(deckId, previous))
        }
        onDetails={() => {
          if (knownDeleted) return
          setError(undefined)
          setDialog("actions")
        }}
        onMarkOwned={canOpenCollection ? openAddToCollection : undefined}
        cardSearch={{
          deckId,
          offlineCandidates,
          onAdd: (card) => keepSearchEdit(addCard(card)),
          onRemove: (card) => keepSearchEdit(removeCard(card)),
          onReplace: (previous, next) => keepSearchEdit(replaceCard(previous, next)),
          cards: () => (latestDraft.current.editing ? latestDraft.current.cards : displayCards),
          subscribe: subscribeDraft,
        }}
        canChooseCommander={view.singleCommander && !cardsUnavailable && !editableCached}
        commanderWarnings={view.commanderWarnings}
        onNoteChange={(note) => {
          ensureDraft()
          edit({ type: "note", note }, { game, format: deck.format })
        }}
        onFocus={focusCard}
        multiSelect={
          canSelect
            ? {
                selectedKeys: multiSelect.selectedKeys,
                selectedCount: totalQuantity(multiSelect.selectedCards),
                onStart: multiSelect.enter,
                onExit: multiSelect.exit,
                onToggleCard: multiSelect.toggleCard,
                onToggleSection: multiSelect.toggleSection,
                onMarkOwned:
                  canOpenCollection && hasSelectedMissing ? openAddSelectedToCollection : undefined,
                onPutInToBuy:
                  canOpenCollection && isPlaySystemId(game) ? putSelectedInToBuy : undefined,
                onMoveTo: canMoveSelected ? () => setDialog("moveSelected") : undefined,
                onRemove: canEditCards
                  ? () => removeCards(new Set(multiSelect.selectedKeys))
                  : undefined,
                onRemoveCard: canEditCards
                  ? (card) => removeCards(new Set([printingKey(card)]))
                  : undefined,
              }
            : undefined
        }
        undo={
          draft.undo
            ? {
                name: draft.undo.name,
                restore: () => edit({ type: "undo" }, { game, format: deck.format }),
              }
            : undefined
        }
        error={
          dialog === "none" &&
          (error ||
            pendingTransfer ||
            syncError ||
            newListNotice ||
            linkCopied ||
            listCopied ||
            addedToCollection !== undefined ||
            toBuyNotice !== undefined ||
            movedNotice !== undefined ||
            pullListToken) ? (
            <View style={themed($syncFailure)}>
              {pendingTransfer ? (
                pendingTransfer.stage === "physical_move" ? (
                  <>
                    <AlertNote
                      testID="deck-transfer-physical-recovery"
                      text={translate("decks:multiSelect.physicalMoveRecovery", {
                        target: pendingTransfer.targetName,
                      })}
                    />
                    <Button
                      testID="deck-transfer-retry"
                      tx="decks:multiSelect.retryPhysicalMove"
                      disabled={busy}
                      onPress={() => void retryPendingTransfer()}
                    />
                  </>
                ) : (
                  <>
                    <AlertNote
                      testID="deck-transfer-recovery"
                      text={translate(
                        pendingTransfer.stage === "destination" ||
                          pendingTransfer.stage === "rolling_back"
                          ? "decks:multiSelect.interruptedTransferRecovery"
                          : "decks:multiSelect.partialTransferRecovery",
                        {
                          target: pendingTransfer.targetName,
                        },
                      )}
                    />
                    <Button
                      testID="deck-transfer-retry"
                      tx={
                        pendingTransfer.stage === "destination" ||
                        pendingTransfer.stage === "rolling_back"
                          ? "decks:multiSelect.resumeTransfer"
                          : "decks:multiSelect.retryRemove"
                      }
                      disabled={busy}
                      onPress={() => void retryPendingTransfer()}
                    />
                  </>
                )
              ) : null}
              {error ? <AlertNote text={error} /> : null}
              {linkCopied ? (
                <AlertNote tone="info" text={translate("decks:shared.linkCopied")} />
              ) : null}
              {listCopied ? (
                <AlertNote tone="info" text={translate("account:settings.copied")} />
              ) : null}
              {newListNotice ? (
                <AlertNote tone="info" text={translate("decks:detail.newList")} />
              ) : null}
              {addedToCollection !== undefined ? (
                <AlertNote
                  tone="info"
                  testID="deck-added-to-collection-notice"
                  text={translate("decks:addToCollection.added", { count: addedToCollection })}
                />
              ) : null}
              {toBuyNotice !== undefined ? (
                <AlertNote
                  tone="info"
                  testID="deck-to-buy-notice"
                  text={
                    toBuyNotice.saved > 0
                      ? translate("decks:checkout.savedToBuy", { count: toBuyNotice.saved })
                      : translate("decks:checkout.alreadyOnToBuy")
                  }
                />
              ) : null}
              {movedNotice !== undefined ? (
                <AlertNote
                  tone="info"
                  testID="deck-moved-notice"
                  text={translate("decks:multiSelect.moved", {
                    count: movedNotice.count,
                    target: movedNotice.target,
                  })}
                />
              ) : null}
              {pullListToken ? (
                <View style={themed($pullListBanner)}>
                  <AlertNote
                    tone="info"
                    testID="deck-pull-list-notice"
                    text={translate("decks:pullList.createdNotice")}
                  />
                  <Button
                    testID="deck-open-pull-list"
                    tx="decks:pullList.openList"
                    onPress={() =>
                      router.push({ pathname: "/deck/[token]", params: { token: pullListToken } })
                    }
                  />
                </View>
              ) : null}
              {syncError}
            </View>
          ) : undefined
        }
      />
      {dialogs.shown === "syncConflict" && failedCardEdit && !failedEdit ? (
        <Sheet
          visible={dialogs.visible}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
          testID="version-sync-conflict"
        >
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $syncFailure])}
          >
            <Text
              preset="subheading"
              tx={
                versionCardConflict ? "decks:conflict.keepWhichCards" : "decks:conflict.reviewCards"
              }
            />
            <Text
              size="sm"
              text={
                knownDeleted
                  ? translate("decks:conflict.deletedCards")
                  : versionCardConflict
                    ? translate("decks:conflict.changedCards")
                    : failureMessage
              }
            />
            <View style={themed($conflictVersion)}>
              <Text
                size="sm"
                tx="decks:conflict.cardsSummary"
                txOptions={{
                  cards: failedCardEdit.action.cards.reduce(
                    (total, card) => total + card.quantity,
                    0,
                  ),
                  entries: failedCardEdit.action.cards.length,
                }}
              />
              <Text
                size="sm"
                text={
                  formatList(failedCardEdit.action.cards.slice(0, 3).map((card) => card.name)) ||
                  translate("decks:conflict.noCards")
                }
                numberOfLines={2}
              />
              {view.failedVersionSnapshot ? (
                <Text
                  size="sm"
                  tx="decks:conflict.accountCopy"
                  txOptions={{
                    cards: view.failedVersionSnapshot.cardQuantity,
                    entries: view.failedVersionSnapshot.cardCount,
                    revision: view.failedVersionSnapshot.revision,
                  }}
                />
              ) : null}
            </View>
            {error ? <AlertNote text={error} /> : null}
            <Button
              testID="reapply-version-cards"
              tx={versionCardConflict ? "decks:conflict.keepMine" : "decks:conflict.retrySync"}
              preset="primary"
              onPress={() => {
                try {
                  versionWrites.reapplyFailure(failedCardEdit.action.operationId)
                  setDialog("none")
                } catch (cause) {
                  fail(cause, translate("decks:conflict.saveCardsFailed"))
                }
              }}
            />
            <Button
              testID="discard-version-cards"
              tx={
                versionCardConflict ? "decks:conflict.keepAccount" : "decks:conflict.discardLocal"
              }
              onPress={() => {
                try {
                  versionWrites.discardFailure(failedCardEdit.action.operationId)
                  setDialog("none")
                } catch (cause) {
                  fail(cause, translate("decks:conflict.discardCardsFailed"))
                }
              }}
            />
            <Button tx="decks:conflict.later" onPress={() => setDialog("none")} />
          </ScrollView>
        </Sheet>
      ) : null}
      {dialogs.shown === "syncConflict" && failedEdit ? (
        <Sheet
          visible={dialogs.visible}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
          testID="deck-sync-conflict"
        >
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $syncFailure])}
          >
            <Text
              preset="subheading"
              tx={
                versionConflict ? "decks:conflict.keepWhichVersion" : "decks:conflict.reviewLocal"
              }
            />
            {versionConflict && !knownDeleted && accountMetadata ? (
              <>
                <View style={themed($comparisonRow)}>
                  <Text
                    weight="bold"
                    size="sm"
                    tx="decks:conflict.thisDevice"
                    style={$comparisonCell}
                  />
                  <Text
                    weight="bold"
                    size="sm"
                    tx="decks:conflict.account"
                    style={$comparisonCell}
                  />
                </View>
                {view.comparedFields.map((field) => (
                  <View key={field.label} style={themed($conflictVersion)}>
                    <Text weight="medium" size="xs" text={field.label} />
                    <View style={themed($comparisonRow)}>
                      <Text
                        size="sm"
                        text={field.local || translate("decks:conflict.empty")}
                        accessibilityLabel={translate("decks:conflict.localValue", {
                          field: field.label,
                          value: field.local || translate("decks:conflict.empty"),
                        })}
                        style={$comparisonCell}
                      />
                      <Text
                        size="sm"
                        text={field.account || translate("decks:conflict.empty")}
                        accessibilityLabel={translate("decks:conflict.accountValue", {
                          field: field.label,
                          value: field.account || translate("decks:conflict.empty"),
                        })}
                        style={$comparisonCell}
                      />
                    </View>
                  </View>
                ))}
                {view.comparedFields.length === 0 ? (
                  <Text size="sm" tx="decks:conflict.bothMatch" />
                ) : null}
              </>
            ) : (
              <>
                <Text
                  size="sm"
                  text={knownDeleted ? translate("decks:conflict.deletedEdit") : failureMessage}
                />
                <View style={themed($conflictVersion)}>
                  <Text
                    size="sm"
                    tx="decks:conflict.nameLine"
                    txOptions={{ name: failedEdit.action.name }}
                  />
                  <Text
                    size="sm"
                    tx="decks:conflict.formatLine"
                    txOptions={{
                      format: formatName(failedEdit.action.game, failedEdit.action.format),
                    }}
                  />
                  <Text
                    size="sm"
                    tx="decks:conflict.noteLine"
                    txOptions={{
                      note: failedEdit.action.note || translate("decks:conflict.noNote"),
                    }}
                  />
                </View>
              </>
            )}
            {error ? <AlertNote text={error} /> : null}
            <Button
              testID="reapply-deck-metadata"
              tx={versionConflict ? "decks:conflict.keepMine" : "decks:conflict.retrySync"}
              preset="primary"
              disabled={knownDeleted || !accountMetadata}
              onPress={() => {
                try {
                  metadataWrites.reapplyFailure(failedEdit.action.operationId)
                  setDialog("none")
                } catch (cause) {
                  fail(cause, translate("decks:conflict.saveFailed"))
                }
              }}
            />
            <Button
              testID="discard-deck-metadata"
              tx={
                versionConflict && !knownDeleted
                  ? "decks:conflict.keepAccount"
                  : "decks:conflict.discardLocal"
              }
              onPress={() => {
                try {
                  metadataWrites.discardFailure(failedEdit.action.operationId)
                  setDialog("none")
                } catch (cause) {
                  fail(cause, translate("decks:conflict.discardFailed"))
                }
              }}
            />
            <Button tx="decks:conflict.later" onPress={() => setDialog("none")} />
          </ScrollView>
        </Sheet>
      ) : null}
      {focusedCard ? (
        <CardFocusDialog
          key={printingKey(focusedCard)}
          card={{
            game: detail?.deck.game ?? deck.game ?? focusedCard.game ?? "mtg",
            cardId:
              focusedCard.scryfallId ??
              focusedCard.cardId ??
              focusedCard.printingId ??
              focusedCard.providerCardId,
            oracleId: focusedCard.oracleId,
            name: focusedCard.name,
            imageUrl: focusedCard.imageUrl,
            smallImageUrl: focusedCard.smallImageUrl,
            quantity: focusedCard.quantity,
            boardLabel: boardLabel(configuredSections, cardSection(focusedCard)),
            commanderColor: focusedCard.commanderColor,
          }}
          details={details}
          detailsError={detailsError}
          detailsRetryAfterMs={detailsRetryAfterMs}
          onRetryDetails={retryDetails}
          format={deck.format}
          allowBackground={choosesBackground(currentCommanderDetails)}
          hasUncommonPrinting={
            deck.format === "paupercommander" &&
            cardHasUncommonPrinting(
              detail?.deck.game ?? deck.game ?? focusedCard.game ?? "mtg",
              focusedCard,
              details,
              magicCards,
            )
          }
          onSetCommander={
            view.singleCommander && !busy && !cardsUnavailable && !editableCached && !knownDeleted
              ? chooseCommander
              : undefined
          }
          {...(busy || cardsUnavailable || editableCached || knownDeleted
            ? {}
            : {
                onIncrement: isCommanderPick(deck, focusedCard)
                  ? undefined
                  : () => addCard(focusedCard),
                onDecrement: () => decrementFocusedCard(focusedCard),
                move: focusedMove,
              })}
          onMarkOwned={
            markFocusedOwned &&
            (() => {
              setAddedToCollection(markFocusedOwned())
              setFocusedKey(undefined)
            })
          }
          onChangePrinting={
            changePrinting.available &&
            !busy &&
            !cardsUnavailable &&
            !editableCached &&
            !knownDeleted
              ? () => changePrinting.start(focusedCard, () => setFocusedKey(undefined))
              : undefined
          }
          visible={focus.visible}
          onClose={() => setFocusedKey(undefined)}
          onDismissed={() => {
            focus.onDismissed()
            changePrinting.focusDismissed()
          }}
        />
      ) : null}
      {changePrinting.sheet(reprintCard)}

      {dialogs.shown === "actions" ? (
        <DeckActionsSheet
          visible={dialogs.visible}
          header={
            view.saveStatus ? (
              <Text testID="deck-save-status" size="xs" tone="dim" text={view.saveStatus} />
            ) : undefined
          }
          actions={deckActions}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "shareDeck" ? (
        <ShareDeckSheet
          visible={dialogs.visible}
          initialMode={detail?.shared ? detail.shareMode : "suggest"}
          onShare={shareTo}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "addToCollection" ? (
        <AddDeckToCollectionSheet
          visible={dialogs.visible}
          deck={{ deckKey: statsDeckKey, name: deck.name, game: deck.game }}
          cards={cards}
          onAdded={setAddedToCollection}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "addSelectedToCollection" ? (
        <AddDeckToCollectionSheet
          visible={dialogs.visible}
          deck={{ deckKey: statsDeckKey, name: deck.name, game: deck.game }}
          cards={multiSelect.selectedCards}
          title={translate("decks:addToCollection.titleSelected", {
            count: totalQuantity(multiSelect.selectedCards),
          })}
          onAdded={(count) => {
            setAddedToCollection(count)
            multiSelect.exit()
          }}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "moveSelected" ? (
        <DeckMoveSelectedSheet
          visible={dialogs.visible}
          game={deck.game}
          format={deck.format}
          deckKey={statsDeckKey}
          selectedCards={multiSelect.selectedCards}
          targetDecks={targetDecks}
          canEditCards={canEditCards}
          canOpenCollection={canOpenCollection}
          externalMoveBlocked={sourceTransferBlocked}
          onMoveToSection={moveSelectedToSection}
          onMoveToDeck={(target) => void moveSelectedToDeck(target)}
          onMoveToPlace={(binderId, label) => void moveSelectedToPlace(binderId, label)}
          onNewPlace={() => setDialog("newPlace")}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "newPlace" ? (
        <NewPlaceDialog
          visible
          onSubmitName={(name) => void moveSelectedToPlace(undefined, name, name)}
          onClose={() => setDialog("none")}
        />
      ) : null}

      {dialogs.shown === "playingNext" ? (
        <PlayingNextSheet
          visible={dialogs.visible}
          onDismissed={dialogs.onDismissed}
          onClose={() => setDialog("none")}
          versions={view.versionRows.map((row) => ({
            id: row._id,
            label: versionTitle(row, latestVersionNumber),
            detail: joinParts([
              "updatedAt" in row ? statsDate(row.updatedAt) : undefined,
              cardCountLabel(row.cardQuantity),
            ]),
            record: row.record && allRecord(row.record),
          }))}
          bringingId={bringingId}
          bringDisabled={!detail || busy || knownDeleted}
          onBring={(versionId) => {
            void bringVersion(versionId)
            if (latestDraft.current.editing) discardEdits()
            chooseVersion(versionId)
          }}
          onCompare={() => setDialog("compareVersions")}
          onManage={openVersions}
          tracked={tracksResults(deck.game)}
        />
      ) : null}

      {dialogs.shown === "takeApart" && statsDeckKey ? (
        <TakeApartSheet
          deck={{ deckKey: statsDeckKey, name: deck.name, game: deck.game }}
          visible={dialogs.visible}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "gather" && statsDeckKey ? (
        <DeckPullSheet
          deck={{ deckKey: statsDeckKey, name: deck.name, game: deck.game }}
          cards={view.displayCards}
          visible={dialogs.visible}
          onAddToCollection={view.displayCards.length > 0 ? openAddToCollection : undefined}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
        />
      ) : null}

      {dialogs.shown === "sideboard" && sideboard ? (
        <SideboardSwapSheet
          visible={dialogs.visible}
          onDismissed={dialogs.onDismissed}
          pool={sideboard.pool}
          swaps={sideboard.swaps}
          onApply={(swaps) => {
            sideboard.apply(swaps)
            setDialog("none")
          }}
          onClose={() => setDialog("none")}
        />
      ) : null}

      {dialogs.shown === "settings" ? (
        <DeckSettingsDialog
          visible={dialogs.visible}
          onDismissed={dialogs.onDismissed}
          game={deck.game}
          initial={{
            name: deck.name,
            format: deck.format,
          }}
          busy={busy}
          error={error}
          onSubmit={submitSettings}
          onClose={() => setDialog("none")}
        />
      ) : null}

      <DeckVersionsDialogs
        visible={dialogs.visible}
        onDismissed={dialogs.onDismissed}
        dialog={dialogs.shown ?? "none"}
        rows={view.versionRows.map((row) => {
          // Live records only; cached rows must not present unknown stats as fresh.
          const counts = row.record ? allRecord(row.record) : undefined
          return {
            id: row._id,
            label: deckVersionLabel(row, latestVersionNumber),
            note: row.note,
            record: counts?.games
              ? recordText(counts)
              : detail
                ? translate("decks:detail.unplayed")
                : undefined,
            cardQuantity: row.cardQuantity,
          }
        })}
        activeId={activeVersionId}
        busy={busy}
        error={error}
        chooseDisabled={
          view.changes.any || multiSelect.selecting || busy || Boolean(pendingTransfer)
        }
        newDisabled={view.changes.any || multiSelect.selecting || busy || Boolean(pendingTransfer)}
        copyFromLabel={
          copyFromVersion ? deckVersionLabel(copyFromVersion, latestVersionNumber) : undefined
        }
        rename={
          activeVersionSummary && {
            name: deckVersionLabel(
              activeVersionSummary,
              activeVersionSummary.versionNumber,
              translateForStorage,
            ),
            note: activeVersionSummary.note ?? "",
            notesLocked: !view.premium,
          }
        }
        onChoose={(versionId) => {
          chooseVersion(versionId)
          setDialog("none")
        }}
        onNew={detail || view.canQueueVersions ? startNewVersion : undefined}
        onCreate={submitNewVersion}
        onManage={
          view.canManageVersion
            ? () => {
                if (!draft.editing) pinVersionTarget()
                setDialog("renameVersion")
              }
            : undefined
        }
        onCompare={view.versionRows.length >= 2 ? () => setDialog("compareVersions") : undefined}
        onRename={submitRenameVersion}
        onDelete={view.canDeleteVersion ? startDeleteVersion : undefined}
        onConfirmDelete={confirmDeleteVersion}
        onClose={() => setDialog("none")}
      />

      {dialogs.shown === "compareVersions" ? (
        <DeckVersionCompareSheet
          visible={dialogs.visible}
          onClose={() => setDialog("none")}
          onDismissed={dialogs.onDismissed}
          game={deck.game}
          format={deck.format}
          versions={view.versionRows.map((row) => ({
            id: row._id,
            versionNumber: row.versionNumber,
            label: versionTitle(row, latestVersionNumber),
            cardQuantity: row.cardQuantity,
          }))}
          activeId={activeVersionId}
          getCachedCards={getCachedCompareCards}
          loadCards={loadCompareCards}
        />
      ) : null}

      {dialogs.shown === "moveDeck" ? (
        <DialogCard
          visible
          onClose={() => setDialog("none")}
          closeDisabled={busy}
          backdropAccessibilityLabel={translate("common:cancel")}
          dialogTestID="move-deck-dialog"
          dialogAccessibilityRole="alert"
          accessibilityViewIsModal
        >
          <Text
            preset="subheading"
            tx="decks:deckLimit.confirmTitle"
            txOptions={{ name: deck.name }}
            style={themed($dialogText)}
          />
          <Text size="sm" tx="decks:deckLimit.moveBody" style={themed($dialogText)} />
          {error ? <AlertNote text={error} /> : null}
          <View style={themed($dialogActions)}>
            <Button
              tx="common:cancel"
              style={themed($dialogButton)}
              disabled={busy}
              onPress={() => setDialog("none")}
            />
            <Button
              tx={busy ? "decks:deckLimit.moving" : "decks:deckLimit.move"}
              testID="move-deck-confirm"
              preset="primary"
              style={themed($dialogButton)}
              disabled={busy}
              onPress={() => void keepOnDevice()}
            />
          </View>
        </DialogCard>
      ) : null}
      {dialogs.shown === "deleteDeck" ? (
        <DialogCard
          visible
          onClose={() => setDialog("none")}
          closeDisabled={busy}
          backdropTestID="delete-deck-backdrop"
          backdropAccessibilityLabel={translate("decks:detail.keepDeck")}
          dialogTestID="delete-deck-dialog"
          dialogAccessibilityRole="alert"
          accessibilityViewIsModal
        >
          <Text preset="subheading" tx="decks:detail.deleteDeckTitle" style={themed($dialogText)} />
          <Text size="sm" tx="decks:deleteDeck.body" style={themed($dialogText)} />
          {error ? <AlertNote text={error} /> : null}
          <View style={themed($dialogActions)}>
            <Button
              tx="common:cancel"
              style={themed($dialogButton)}
              disabled={busy}
              onPress={() => setDialog("none")}
            />
            <Button
              tx="common:delete"
              testID="delete-deck-confirm"
              preset="destructive"
              style={themed($dialogButton)}
              disabled={busy}
              onPress={deleteDeck}
            />
          </View>
        </DialogCard>
      ) : null}
      <OpenDeckAction requested={openAction} actions={deckActions} />
      {finishCurrent.sheet}
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = () => ({ flex: 1, width: "100%" })

const $loadingContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.lg,
})

const $queryFailure: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.md,
  alignItems: "flex-start",
})
const $headerBlock: ThemedStyle<ViewStyle> = () => ({})
const $titleBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.sm,
})
const $loadingActionsRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
  paddingTop: spacing.md,
})
const $loadingActionBar: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  flex: 1,
  minHeight: 44,
  borderRadius: radius.md,
  backgroundColor: colors.separator,
})
const $loadingTools: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
const $loadingToolBar: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  minHeight: 44,
  borderRadius: radius.md,
  backgroundColor: colors.separator,
})
const $loadingOwnershipBar: ViewStyle = { minHeight: 32 }

const $syncFailure: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })

const $conflictVersion: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xs,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})

const $comparisonCell: TextStyle = { flex: 1, flexShrink: 1 }
const $comparisonRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.md,
})
const $pullListBanner: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
})
