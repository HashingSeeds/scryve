import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import * as Clipboard from "expo-clipboard"
import { randomUUID } from "expo-crypto"
import { useFocusEffect } from "expo-router"
import { useConvex, useConvexConnectionState, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { DeckSettingsDialog } from "@/components/DeckSettingsDialog"
import type { DeckVersionDraft } from "@/components/DeckVersionDialog"
import { EmptyState } from "@/components/EmptyState"
import { Header, HeaderBack } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import type { CloudAccess } from "@/features/auth/CloudScreen"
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
import { loadCardDetails } from "@/features/decks/cardDetailsCache"
import { clearUnresolvedLostCards } from "@/features/decks/CardSearchScreen"
import { choosesBackground, getCommanderWarnings } from "@/features/decks/commanderSelection"
import { countCardChanges } from "@/features/decks/deckBuild"
import {
  cardDetailsKey,
  cardSection,
  printingKey,
  totalQuantity,
  type DeckCard,
} from "@/features/decks/deckCards"
import { cardCountLabel, deckVersionLabel, versionTitle } from "@/features/decks/deckCopy"
import { canChooseCommander, isCommanderPick, moveTarget } from "@/features/decks/deckDraft"
import {
  useLocalDeckDraft,
  type LocalDeckDraft as GuestDraft,
} from "@/features/decks/deckDraftStore"
import { exportDeckText } from "@/features/decks/deckExport"
import {
  DeckMoveSelectedSheet,
  hasMoveSelectedTargets,
  NewPlaceDialog,
  type MoveTargetDeck,
} from "@/features/decks/DeckMoveSelectedSheet"
import { addSelectedCardsToToBuy } from "@/features/decks/deckMultiSelect"
import { DeckSyncRepository } from "@/features/decks/decksSync"
import { allRecord } from "@/features/decks/deckStatLines"
import { queuedVersionWriteDeckIds } from "@/features/decks/decksVersionWrites"
import {
  cardsSignature,
  clearPersistedTransfer,
  commitLocalDestination,
  commitPlaceDestination,
  commitSyncedDestination,
  deltasFromCards,
  isLocalDestinationCommitted,
  loadPersistedTransfer,
  loadPlaceDestinationReceipt,
  localTransferKey,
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
  type SyncVersionWriteArgs,
} from "@/features/decks/deckTransfer"
import { DeckVersionCompareSheet } from "@/features/decks/DeckVersionCompareSheet"
import { type DeckVersionRename, DeckVersionsDialogs } from "@/features/decks/DeckVersionsDialogs"
import { DeckView } from "@/features/decks/DeckView"
import { deviceDeckSyncReadiness } from "@/features/decks/deviceDeckSyncReadiness"
import {
  addGuestDeckVersion,
  deleteGuestDeck,
  deleteGuestDeckVersion,
  guestDeckBringing,
  guestDeckRouteId,
  guestDeckVersions,
  hasAppliedTransferOp,
  loadGuestDeck,
  loadGuestDecks,
  saveGuestDeck,
  setGuestDeckBringing,
  updateGuestDeckVersion,
  useGuestDeck,
  type GuestDeck,
  type GuestDeckPayload,
} from "@/features/decks/guestDeck"
import { isLocalDeckSyncing, useLocalDeckSyncing } from "@/features/decks/localDeckSync"
import { swapCount, useMatchSideboard } from "@/features/decks/matchSideboard"
import { PlayingNextSheet } from "@/features/decks/PlayingNextSheet"
import {
  forgetLocalDraft,
  keepLocalDraft,
  loadLocalDraft,
  type SavedLocalDraft,
} from "@/features/decks/savedDeckDrafts"
import { SideboardSwapSheet } from "@/features/decks/SideboardSwapSheet"
import { cardHasUncommonPrinting } from "@/features/decks/uncommonPrinting"
import { useCardDetails } from "@/features/decks/useCardDetails"
import { useChangePrinting } from "@/features/decks/useChangePrinting"
import { useDeckKeyStats } from "@/features/decks/useDeckKeyStats"
import { useDeckMultiSelect } from "@/features/decks/useDeckMultiSelect"
import { useLocalDeckSyncAction } from "@/features/decks/useLocalDeckSyncAction"
import { useMagicCards } from "@/features/decks/useMagicCards"
import { useTimedNotice } from "@/features/decks/useTimedNotice"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { openSetupWithDeck } from "@/features/game/gameSetup"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { isPlaySystemId, localizedDeckSections } from "@/features/game/playSystems"
import type { LocalGame } from "@/features/game/types"
import { statsDate } from "@/features/stats/DeckStatsParts"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { joinParts } from "@/i18n/format"
import { translate, translateForStorage } from "@/i18n/translate"
import { cardKvStorage } from "@/storage/cardStorage"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { DEFAULT_DECK_GAME } from "../../convex/lib/deckGames"
import { FREE_DECK_VERSIONS, MAX_DECK_VERSIONS } from "../../convex/lib/policy"
import { picksCommander, tracksResults } from "../../convex/lib/systems"

type GuestDeckDetailScreenProps = {
  localId: string
  access?: CloudAccess
  onBack: () => void
  onSynced?: (deckId: Id<"decks">) => void
  onAddMatch?: (deckName: string) => void
}
type GuestCard = GuestDeckPayload["cards"][number]

const EMPTY_DECK_CARDS: readonly DeckCard[] = []

function deckOf({ undo: _undo, commanderSelected: _selected, ...deck }: GuestDraft) {
  return deck
}

function versionList(stored: GuestDeck, number: number): GuestDeckPayload {
  const version = guestDeckVersions(stored).find((candidate) => candidate.number === number)
  return { ...stored.deck, cards: version?.cards ?? stored.deck.cards }
}

function cardQuantity(cards: GuestDeckPayload["cards"]) {
  return cards.reduce((total, card) => total + card.quantity, 0)
}

function keepDraft(
  localId: string,
  draft: GuestDraft | undefined,
  base: GuestDeckPayload | undefined,
  revision: SavedLocalDraft["revision"] | undefined,
  version: number,
) {
  if (draft && base && revision && !sameDraft(draft, base))
    keepLocalDraft(localId, { deck: deckOf(draft), base, revision, version })
  else forgetLocalDraft(localId)
}

function sameDraft(a: GuestDraft | undefined, b: GuestDraft | undefined) {
  const contents = (draft: GuestDraft | undefined) =>
    draft && { ...deckOf(draft), cards: draft.cards.map((card) => JSON.stringify(card)).sort() }
  return JSON.stringify(contents(a)) === JSON.stringify(contents(b))
}

export function GuestDeckDetailScreen({
  localId,
  access,
  onBack,
  onSynced,
  onAddMatch,
}: GuestDeckDetailScreenProps) {
  const { themed, theme } = useAppTheme()
  const stored = useGuestDeck(localId)
  const [restored] = useState(() => (stored ? loadLocalDraft(localId) : undefined))
  const {
    draft,
    latest: draftRef,
    setDraft,
    edit,
    subscribe: subscribeDraft,
  } = useLocalDeckDraft({ localId })
  const versions = useMemo(() => (stored ? guestDeckVersions(stored) : []), [stored])
  const latestNumber = versions.at(-1)?.number ?? 1
  const [chosen, setChosen] = useState(restored?.version)
  const active = versions.find((version) => version.number === chosen) ?? versions.at(-1)
  const activeNumber = active?.number ?? latestNumber
  const activeNumberRef = useRef(activeNumber)
  activeNumberRef.current = activeNumber
  const saved = useMemo(
    () => (stored ? versionList(stored, activeNumber) : undefined),
    [stored, activeNumber],
  )
  const revisionRef = useRef(
    restored?.revision ??
      (stored ? { localId: stored.localId, updatedAt: stored.updatedAt } : undefined),
  )
  const baseRef = useRef(restored?.base ?? saved)
  const [error, setError] = useState<string>()
  const [conflict, setConflict] = useState(false)
  const [sheet, setSheet] = useState<
    | "actions"
    | "settings"
    | "sideboard"
    | "addToCollection"
    | "addSelectedToCollection"
    | "moveSelected"
    | "newPlace"
    | "versions"
    | "compareVersions"
    | "newVersion"
    | "renameVersion"
    | "deleteVersion"
    | "playingNext"
    | "takeApart"
    | "gather"
  >()
  const sheets = useSheetPresence(sheet, (open) => open !== "deleteVersion" && open !== "newPlace")
  const client = useConvex()
  const [addedToCollection, setAddedToCollection] = useTimedNotice<number>()
  const [toBuyNotice, setToBuyNotice] = useTimedNotice<{ saved: number }>()
  const [movedNotice, setMovedNotice] = useTimedNotice<{ count: number; target: string }>()
  const [listCopied, setListCopied] = useTimedNotice<true>()
  const [deleting, setDeleting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [movingBusy, setMovingBusy] = useState(false)
  const transferKey = localTransferKey(localId)
  const [pendingTransfer, setPendingTransfer] = useState<PersistedDeckTransfer | undefined>(() =>
    loadPersistedTransfer(transferKey),
  )
  useEffect(() => {
    setPendingTransfer(loadPersistedTransfer(transferKey))
  }, [transferKey])
  useEffect(() => {
    if (!pendingTransfer || chosen !== undefined) return
    const targetVersion = Number(pendingTransfer.sourceVersionId)
    if (
      Number.isInteger(targetVersion) &&
      targetVersion !== activeNumber &&
      versions.some((version) => version.number === targetVersion)
    ) {
      setChosen(targetVersion)
    }
  }, [pendingTransfer, chosen, activeNumber, versions])
  const [liveAccountDecks, setLiveAccountDecks] = useState<LiveAccountDeckTarget[]>([])
  const syncingElsewhere = useLocalDeckSyncing(localId)
  const deckSync = useLocalDeckSyncAction({
    access,
    localId,
    modalBlocked: Boolean(sheets.shown),
    onSynced: (deckId) => onSynced?.(deckId),
    onSyncingChange: setSyncing,
  })
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const entitlements = useQuery(api.entitlements.current, access?.ready ? {} : "skip")
  const pro = entitlements?.deckVersions === true
  const versionLimit = pro ? MAX_DECK_VERSIONS : FREE_DECK_VERSIONS
  const [activeGame, setActiveGame] = useState<LocalGame | null>(null)
  useFocusEffect(useCallback(() => setActiveGame(new LocalGameRepository().loadActiveGame()), []))
  const finishCurrent = useFinishCurrentGame({ ownerId: access?.ownerId, gamesOnly: true })
  const deckKey = stored && (stored.deckKey ?? stored.localId)
  const sideboard = useMatchSideboard(
    deckKey !== undefined && activeGame?.account?.deckKey === deckKey ? activeGame : undefined,
    { game: (draft ?? stored?.deck)?.game ?? DEFAULT_DECK_GAME, format: saved?.format },
  )
  const [leaving, setLeaving] = useState(false)
  const [focusedKey, setFocusedKey] = useState<string>()
  const focus = useSheetPresence(focusedKey)
  const focusedCard = (draft ?? stored?.deck)?.cards.find(
    (card) => printingKey(card) === focus.shown,
  )
  // why: a details sheet whose card vanished can't animate out, so its request goes with it.
  useEffect(() => {
    if (focus.shown && !focusedCard) setFocusedKey(undefined)
  }, [focus.shown, focusedCard])
  const focusedGame = (draft ?? stored?.deck)?.game ?? DEFAULT_DECK_GAME
  const { details, detailsError, detailsRetryAfterMs, retryDetails } = useCardDetails(
    focusedCard
      ? {
          ...focusedCard,
          detailKey: cardDetailsKey(focusedCard, focusedGame),
          legacyDetailKey: `${focusedGame}:${printingKey(focusedCard)}`,
          game: focusedGame,
          catalogCardId: focusedCard.cardId ?? focusedCard.printingId ?? focusedCard.providerCardId,
        }
      : undefined,
    picksCommander(focusedGame, (draft ?? stored?.deck)?.format),
  )
  const currentCommander = (draft ?? stored?.deck)?.cards.find(
    (card) => cardSection(card) === "commander",
  )
  const { details: currentCommanderDetails } = useCardDetails(
    currentCommander
      ? {
          ...currentCommander,
          detailKey: cardDetailsKey(currentCommander, focusedGame),
          game: focusedGame,
          catalogCardId:
            currentCommander.cardId ??
            currentCommander.printingId ??
            currentCommander.providerCardId,
        }
      : undefined,
    true,
  )
  const pauperCommander = (draft ?? stored?.deck)?.format === "paupercommander"
  const magicCards = useMagicCards(pauperCommander ? focusedGame : "")
  useCatalogSync(focusedGame, pauperCommander)
  const [deleteRevision, setDeleteRevision] = useState<typeof revisionRef.current>()
  useEffect(() => {
    if (stored && saved && sameDraft(draftRef.current, baseRef.current)) {
      setDraft({ ...saved, commanderSelected: draftRef.current?.commanderSelected })
      baseRef.current = saved
      revisionRef.current = { localId: stored.localId, updatedAt: stored.updatedAt }
    } else if (!stored && sameDraft(draftRef.current, baseRef.current)) {
      setDraft(undefined)
      baseRef.current = undefined
      revisionRef.current = undefined
    }
  }, [draftRef, setDraft, saved, stored])

  useEffect(() => {
    keepDraft(localId, draft, baseRef.current, revisionRef.current, activeNumber)
  }, [activeNumber, draft, localId])

  useEffect(() => {
    if (leaving) onBack()
  }, [leaving, onBack])

  const changePrinting = useChangePrinting<GuestCard>(
    (draft ?? stored?.deck)?.game ?? DEFAULT_DECK_GAME,
  )
  const deckName = (draft ?? stored?.deck)?.name ?? ""
  const deckStats = useDeckKeyStats(deckKey, tracksResults(focusedGame) && Boolean(access?.ready))
  const place = useDeckPlace(prereleaseBuild() ? deckKey : undefined, stored?.deck.name ?? "")
  const markFocusedOwned = useMarkCardOwned(
    { deckKey, name: deckName, game: focusedGame },
    prereleaseBuild() ? focusedCard : undefined,
  )
  const activeCards: readonly DeckCard[] = (draft ?? stored?.deck)?.cards ?? EMPTY_DECK_CARDS
  const activeFormat = (draft ?? stored?.deck)?.format ?? ""
  const syncInFlightEarly = syncing || syncingElsewhere || deckSync.busy
  const canOpenCollectionEarly = prereleaseBuild()
  const canEditCardsEarly = !syncInFlightEarly && !movingBusy && !pendingTransfer
  const canSelect =
    activeCards.length > 0 && !pendingTransfer && (canEditCardsEarly || canOpenCollectionEarly)
  const multiSelect = useDeckMultiSelect(activeCards, canSelect)
  const exitSelection = multiSelect.exit
  const previousActiveNumberRef = useRef(activeNumber)
  useEffect(() => {
    if (previousActiveNumberRef.current !== activeNumber) {
      exitSelection()
    }
    previousActiveNumberRef.current = activeNumber
  }, [activeNumber, exitSelection])
  const selectionCollectionRevision = useCollectionRevision(
    multiSelect.selecting && canOpenCollectionEarly,
  )
  const ownershipIndex = useMemo(() => {
    void selectionCollectionRevision
    if (!multiSelect.selecting || !canOpenCollectionEarly) return undefined
    return buildDeckOwnershipIndex(focusedGame, activeCards, deckKey)
  }, [
    selectionCollectionRevision,
    multiSelect.selecting,
    canOpenCollectionEarly,
    focusedGame,
    activeCards,
    deckKey,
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
  useEffect(() => {
    if (
      !multiSelect.selecting ||
      !canEditCardsEarly ||
      offline ||
      !access?.ready ||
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
            game: item.game ?? DEFAULT_DECK_GAME,
            updatedAt: item.updatedAt,
          })),
        )
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [multiSelect.selecting, canEditCardsEarly, offline, access?.ready, client])
  const targetDecks = useMemo<MoveTargetDeck[]>(() => {
    if (!multiSelect.selecting || !canEditCardsEarly) return []
    const localTargets: MoveTargetDeck[] = loadGuestDecks()
      .filter(
        (other) =>
          other.localId !== localId && (other.deck.game ?? DEFAULT_DECK_GAME) === focusedGame,
      )
      .map((other) => ({
        id: other.localId,
        kind: "local" as const,
        deckKey: other.deckKey ?? other.localId,
        name: other.deck.name,
        format: other.deck.format,
        blocked: isLocalDeckSyncing(other.localId)
          ? translate("decks:actions.editsSyncing")
          : undefined,
      }))
    const canUseSynced =
      Boolean(access?.ownerId || access?.ready) &&
      typeof client?.query === "function" &&
      typeof client?.mutation === "function"
    const cachedMetadata = access?.ownerId
      ? new DeckSyncRepository(access.ownerId, cardKvStorage, client?.url).loadMetadata()
      : []
    const queuedSyncedDeckIds = access?.ownerId
      ? queuedVersionWriteDeckIds(access.ownerId, client?.url)
      : new Set<string>()
    const syncedTargets = canUseSynced
      ? mergeAccountDeckTargets({
          game: focusedGame,
          liveDecks: liveAccountDecks,
          cachedMetadata,
          queuedVersionDeckIds: queuedSyncedDeckIds,
          connectionBlocked:
            offline || !access?.ready
              ? (access?.message ?? translate("account:cloud.reconnect"))
              : undefined,
        })
      : []
    return [...localTargets, ...syncedTargets]
  }, [
    multiSelect.selecting,
    canEditCardsEarly,
    localId,
    focusedGame,
    access,
    client,
    offline,
    liveAccountDecks,
  ])
  const canMoveSelected = useMemo(() => {
    if (!multiSelect.selecting || multiSelect.selectedCards.length === 0 || !activeFormat)
      return false
    return hasMoveSelectedTargets({
      game: focusedGame,
      format: activeFormat,
      deckKey,
      selectedCards: multiSelect.selectedCards,
      targetDecks,
      canEditCards: canEditCardsEarly,
      canOpenCollection: canOpenCollectionEarly,
      hasDeckPlaceCopies,
    })
  }, [
    multiSelect.selecting,
    multiSelect.selectedCards,
    activeFormat,
    focusedGame,
    deckKey,
    targetDecks,
    canEditCardsEarly,
    canOpenCollectionEarly,
    hasDeckPlaceCopies,
  ])

  if (!stored && !draft) {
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
        />
        <EmptyState
          style={themed($empty)}
          headingTx="decks:guestDetail.unavailable"
          contentTx="decks:guestDetail.unavailableDetail"
          buttonTx="common:back"
          buttonOnPress={onBack}
        />
      </Screen>
    )
  }

  const current: GuestDraft | undefined = draft ?? stored?.deck
  if (!current) return null
  const game = current.game ?? DEFAULT_DECK_GAME
  const rules = { game, format: current.format }
  const singleCommander = canChooseCommander(rules, current.cards)
  const cachedRules = current.commanderSelected ? loadCardDetails() : {}
  const commanderWarnings = current.commanderSelected
    ? getCommanderWarnings(current.cards, (card) => cachedRules[cardDetailsKey(card, game)])
    : []
  const sections = localizedDeckSections(game, current.format)
  const sectionLabel = (card: GuestCard) => {
    const id = card.section ?? card.board ?? "main"
    return sections.find((section) => section.id === id)?.label ?? id
  }

  const update = (changes: Partial<GuestDeckPayload>) =>
    setDraft({ ...(draftRef.current ?? current), ...changes })
  const addCard = (card: GuestCard) => edit({ type: "add", card }, rules)
  // why: /cards edits the draft while this screen is frozen, and the persist effect waits until it shows again.
  const keepSearchEdit = <Result,>(result: Result) => {
    keepDraft(localId, draftRef.current, baseRef.current, revisionRef.current, activeNumber)
    return result
  }
  const removeCard = (card: GuestCard) => edit({ type: "remove", card }, rules)
  const replaceCard = (previous: GuestCard, next: GuestCard) =>
    edit({ type: "replace", previous, next }, rules)
  const reprintCard = (previous: GuestCard, next: GuestCard) =>
    edit({ type: "reprint", previous, next }, rules)
  const chooseCommander = (color?: GuestCard["commanderColor"]) => {
    if (!focusedCard) return
    setFocusedKey(undefined)
    setError(edit({ type: "chooseCommander", card: focusedCard, details, color }, rules))
  }
  const save = () => {
    setError(undefined)
    setConflict(false)
    if (!current.name.trim()) {
      setError(translate("decks:guestDetail.nameRequired"))
      return
    }
    const latest = loadGuestDeck(localId)
    const revision = revisionRef.current
    if (
      !latest ||
      !revision ||
      latest.localId !== revision.localId ||
      latest.updatedAt !== revision.updatedAt
    ) {
      setError(translate("decks:guestDetail.changedBeforeSave"))
      setConflict(true)
      return
    }
    try {
      const list = { ...deckOf(current), name: current.name.trim() }
      const written = saveGuestDeck(list, { localId: revision.localId, version: activeNumber })
      setDraft({ ...list, commanderSelected: current.commanderSelected })
      baseRef.current = list
      revisionRef.current = { localId: written.localId, updatedAt: written.updatedAt }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : translate("decks:guestStorage.saveFailed"))
    }
  }

  const discard = () => {
    baseRef.current = saved
    revisionRef.current = stored
      ? { localId: stored.localId, updatedAt: stored.updatedAt }
      : undefined
    setDraft(saved)
    setError(undefined)
  }
  const versionAction = (run: () => void, failure: string) => {
    setError(undefined)
    try {
      run()
      setSheet(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failure)
    }
  }
  const startNewVersion = () => {
    setError(undefined)
    if (versions.length >= versionLimit) {
      setError(translate("decks:detail.versionLimit", { count: versionLimit }))
      return
    }
    setSheet("newVersion")
  }
  const createVersion = ({ name, note, copyCards }: DeckVersionDraft) =>
    versionAction(() => {
      const next = addGuestDeckVersion(
        localId,
        { name, note, cards: copyCards ? (saved?.cards ?? []) : [] },
        versionLimit,
      )
      setChosen(next.versions?.at(-1)?.number)
    }, translate("decks:detail.createVersionFailed"))
  const renameVersion = (details: DeckVersionRename) =>
    versionAction(
      () => updateGuestDeckVersion(localId, activeNumber, details),
      translate("decks:detail.updateVersionFailed"),
    )
  const deleteVersion = () =>
    versionAction(() => {
      deleteGuestDeckVersion(localId, activeNumber)
      clearUnresolvedLostCards(deckKey, `guest:${localId}:v${activeNumber}`)
      setChosen(undefined)
    }, translate("decks:detail.deleteVersionFailed"))
  const base = baseRef.current
  const dirty = !sameDraft(current, base)
  const changes = dirty
    ? Math.max(
        1,
        countCardChanges(base?.cards ?? [], current.cards) +
          (["name", "format", "note"] as const).filter(
            (field) => (current[field] ?? "") !== (base?.[field] ?? ""),
          ).length,
      )
    : 0
  const savedDeck = saved ?? current
  const canOpenCollection = prereleaseBuild()
  const canAddToCollection = canOpenCollection && current.cards.length > 0
  const openAddToCollection = () => {
    setAddedToCollection(undefined)
    setSheet("addToCollection")
  }
  const openAddSelectedToCollection = () => {
    setAddedToCollection(undefined)
    setSheet("addSelectedToCollection")
  }
  const putSelectedInToBuy = () => {
    if (!isPlaySystemId(game) || multiSelect.selectedCards.length === 0) return
    const savedCount = addSelectedCardsToToBuy(game, multiSelect.selectedCards)
    setToBuyNotice({ saved: savedCount })
    multiSelect.exit()
  }
  const moveSelectedToSection = (section: string, label: string) => {
    if (!canEditCardsEarly || !multiSelect.selectedKeys) return
    const count = totalQuantity(multiSelect.selectedCards)
    const editError = edit({ type: "moveMany", keys: multiSelect.selectedKeys, section }, rules)
    setError(editError)
    if (!editError) {
      multiSelect.exit()
      setMovedNotice({ count, target: label })
    }
  }
  const hasUnsavedCardDraft =
    countCardChanges(base?.cards ?? [], current.cards) > 0 ||
    (saved !== undefined && cardsSignature(current.cards) !== cardsSignature(saved.cards))
  const externalMoveBlocked = hasUnsavedCardDraft
    ? translate("decks:multiSelect.saveCardsBeforeMove")
    : syncInFlightEarly || isLocalDeckSyncing(localId)
      ? translate("decks:actions.editsSyncing")
      : undefined
  const commitSourceCardsRemoval = (input: {
    sourceVersionNumber: number
    sourceUpdatedAt: number | undefined
    remainingCards: DeckCard[]
    operationId: string
  }): { status: "ok" } | { status: "conflict" } | { status: "error"; message: string } => {
    if (activeNumberRef.current !== input.sourceVersionNumber) {
      return { status: "conflict" }
    }
    if (isLocalDeckSyncing(localId)) {
      return { status: "error", message: translate("decks:actions.editsSyncing") }
    }
    const latest = loadGuestDeck(localId)
    if (!latest) return { status: "conflict" }
    if (hasAppliedTransferOp(latest, input.operationId)) {
      const committed = versionList(latest, input.sourceVersionNumber)
      baseRef.current = committed
      revisionRef.current = { localId: latest.localId, updatedAt: latest.updatedAt }
      const latestDraft = draftRef.current ?? current
      const nextDraft: GuestDraft = {
        ...latestDraft,
        cards: committed.cards,
        undo: undefined,
      }
      setDraft(nextDraft)
      keepDraft(localId, nextDraft, committed, revisionRef.current, input.sourceVersionNumber)
      return { status: "ok" }
    }
    if (input.sourceUpdatedAt !== undefined && latest.updatedAt !== input.sourceUpdatedAt) {
      return { status: "conflict" }
    }
    try {
      const baseDeck = versionList(latest, input.sourceVersionNumber)
      const listToSave: GuestDeckPayload = { ...baseDeck, cards: input.remainingCards }
      const written = saveGuestDeck(listToSave, {
        localId,
        version: input.sourceVersionNumber,
        operationId: input.operationId,
      })
      baseRef.current = listToSave
      revisionRef.current = { localId: written.localId, updatedAt: written.updatedAt }
      const latestDraft = draftRef.current ?? current
      const nextDraft: GuestDraft = {
        ...latestDraft,
        cards: input.remainingCards,
        undo: undefined,
      }
      setDraft(nextDraft)
      keepDraft(localId, nextDraft, listToSave, revisionRef.current, input.sourceVersionNumber)
      return { status: "ok" }
    } catch (cause) {
      return {
        status: "error",
        message:
          cause instanceof Error ? cause.message : translate("decks:guestStorage.saveFailed"),
      }
    }
  }
  const finishPhysicalMoveStage = (record: PersistedDeckTransfer): boolean => {
    if (
      record.kind === "deck" &&
      canOpenCollection &&
      deckKey &&
      record.targetDeckKey &&
      deckPlace(deckKey) &&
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
          deckKey,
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
      !canEditCardsEarly ||
      pendingTransfer ||
      !multiSelect.selectedKeys ||
      multiSelect.selectedCards.length === 0
    ) {
      return
    }
    if (externalMoveBlocked) {
      setError(externalMoveBlocked)
      return
    }
    if (isLocalDeckSyncing(localId)) {
      setError(translate("decks:actions.editsSyncing"))
      return
    }
    if (target.kind === "local" && isLocalDeckSyncing(target.id)) {
      setError(translate("decks:actions.editsSyncing"))
      return
    }
    if (target.kind === "synced") {
      if (offline || !access?.ready) {
        setError(access?.message ?? translate("account:cloud.reconnect"))
        return
      }
      if (
        access?.ownerId &&
        queuedVersionWriteDeckIds(access.ownerId, client?.url).has(target.id)
      ) {
        setError(translate("decks:actions.editsSyncing"))
        return
      }
      if (typeof client?.query !== "function" || typeof client?.mutation !== "function") {
        setError(translate("decks:multiSelect.moveFailed"))
        return
      }
    }
    const sourceVersionNumber = activeNumber
    const latestSource = loadGuestDeck(localId)
    if (!latestSource) {
      setError(translate("decks:detail.notFound"))
      return
    }
    const committedSourceList = versionList(latestSource, sourceVersionNumber)
    const sourceUpdatedAt = latestSource.updatedAt
    const movingCards = multiSelect.selectedCards
    const deltas = deltasFromCards(movingCards)
    const count = totalQuantity(movingCards)
    const remainingCards = subtractTransferredQuantities(committedSourceList.cards, deltas)
    const sourceOpId = randomUUID()
    const destOpId = randomUUID()
    const physicalOpId = randomUUID()
    let record: PersistedDeckTransfer = {
      schemaVersion: 1,
      kind: "deck",
      stage: "destination",
      sourceVersionId: String(sourceVersionNumber),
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
    setMovingBusy(true)
    setError(undefined)
    let destinationCommitted = false
    try {
      let localCommit: ReturnType<typeof commitLocalDestination> | undefined
      let syncedCommit: Awaited<ReturnType<typeof commitSyncedDestination>> | undefined
      let targetDeckKey: string | undefined = target.deckKey
      const writeSyncedVersion = (args: SyncVersionWriteArgs) =>
        client.mutation(api.decks.syncVersionWrite, args)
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
          writeVersion: writeSyncedVersion,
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
      }
      savePersistedTransfer(transferKey, record)
      const sourceResult = commitSourceCardsRemoval({
        sourceVersionNumber,
        sourceUpdatedAt,
        remainingCards,
        operationId: sourceOpId,
      })
      if (sourceResult.status === "ok") {
        const physicalDone = finishPhysicalMoveStage(record)
        multiSelect.exit()
        if (physicalDone) setMovedNotice({ count, target: target.name })
        return
      }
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
          writeVersion: writeSyncedVersion,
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
      setMovingBusy(false)
    }
  }
  const moveSelectedToPlace = (
    binderId: string | undefined,
    label: string,
    newPlaceName?: string,
  ) => {
    if (
      !canEditCardsEarly ||
      pendingTransfer ||
      !deckKey ||
      !multiSelect.selectedKeys ||
      multiSelect.selectedCards.length === 0
    ) {
      return
    }
    if (externalMoveBlocked) {
      setError(externalMoveBlocked)
      return
    }
    if (isLocalDeckSyncing(localId)) {
      setError(translate("decks:actions.editsSyncing"))
      return
    }
    const sourceVersionNumber = activeNumber
    const latestSource = loadGuestDeck(localId)
    if (!latestSource) {
      setError(translate("decks:detail.notFound"))
      return
    }
    const committedSourceList = versionList(latestSource, sourceVersionNumber)
    const sourceUpdatedAt = latestSource.updatedAt
    const movingCards = multiSelect.selectedCards
    const deltas = deltasFromCards(movingCards)
    const remainingCards = subtractTransferredQuantities(committedSourceList.cards, deltas)
    const sourceOpId = randomUUID()
    const destOpId = randomUUID()
    let record: PersistedDeckTransfer = {
      schemaVersion: 1,
      kind: "place",
      stage: "destination",
      sourceVersionId: String(sourceVersionNumber),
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
    setError(undefined)
    const placeCommit = commitPlaceDestination({
      game,
      sourceDeckKey: deckKey,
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
    }
    savePersistedTransfer(transferKey, record)
    const sourceResult = commitSourceCardsRemoval({
      sourceVersionNumber,
      sourceUpdatedAt,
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
  }
  const retryPendingTransfer = async () => {
    if (!pendingTransfer || movingBusy) return
    setMovingBusy(true)
    setError(undefined)
    try {
      let record = pendingTransfer
      if (record.stage === "physical_move") {
        try {
          if (
            canOpenCollection &&
            deckKey &&
            record.targetDeckKey &&
            deckPlace(deckKey) &&
            deckPlace(record.targetDeckKey)
          ) {
            moveDeckCardsFromPlace(
              game,
              deckKey,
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
        if (offline || !access?.ready || typeof client?.mutation !== "function") {
          setError(access?.message ?? translate("account:cloud.reconnect"))
          return
        }
        const resumed = await resumeSyncedRollback({
          writeVersion: (args: SyncVersionWriteArgs) =>
            client.mutation(api.decks.syncVersionWrite, args),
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
          if (offline || !access?.ready || typeof client?.mutation !== "function") {
            setError(access?.message ?? translate("account:cloud.reconnect"))
            return
          }
          const resumed = await resumeSyncedDestination({
            writeVersion: (args: SyncVersionWriteArgs) =>
              client.mutation(api.decks.syncVersionWrite, args),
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
          record = { ...record, stage: "source_removal" }
          savePersistedTransfer(transferKey, record)
          setPendingTransfer(record)
        } else if (
          record.targetKind === "local" &&
          isLocalDestinationCommitted(record.targetId, record.destinationOperationId)
        ) {
          record = { ...record, stage: "source_removal" }
          savePersistedTransfer(transferKey, record)
          setPendingTransfer(record)
        } else if (record.targetKind === "place") {
          const receipt = loadPlaceDestinationReceipt(record.destinationOperationId)
          const movedTotal = receipt?.reduce((sum, item) => sum + item.quantity, 0) ?? 0
          if (movedTotal > 0) {
            record = { ...record, stage: "source_removal", count: movedTotal }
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
      const sourceVersionNumber = Number(record.sourceVersionId)
      if (activeNumberRef.current !== sourceVersionNumber) {
        setError(translate("decks:multiSelect.sourceChanged"))
        return
      }
      const latest = loadGuestDeck(localId)
      if (!latest) {
        setError(translate("decks:detail.notFound"))
        return
      }
      const currentList = versionList(latest, sourceVersionNumber)
      const remainingCards = hasAppliedTransferOp(latest, record.sourceOperationId)
        ? currentList.cards
        : subtractTransferredQuantities(currentList.cards, record.deltas)
      const result = commitSourceCardsRemoval({
        sourceVersionNumber,
        sourceUpdatedAt: latest.updatedAt,
        remainingCards,
        operationId: record.sourceOperationId,
      })
      if (result.status !== "ok") {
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
      setMovingBusy(false)
    }
  }
  const removeSelected = () => {
    if (!canEditCardsEarly || !multiSelect.selectedKeys) return
    const editError = edit(
      { type: "removeMany", keys: multiSelect.selectedKeys, undo: true },
      rules,
    )
    setError(editError)
    if (!editError) multiSelect.exit()
  }
  const focusedTarget = focusedCard && moveTarget(rules, focusedCard)
  const moveFocused = () => {
    if (!focusedCard) return
    setError(edit({ type: "move", card: focusedCard }, rules))
    setFocusedKey(undefined)
  }
  const copyDeckList = () => {
    void Clipboard.setStringAsync(exportDeckText(game, current.cards)).then(
      (copied) => {
        if (!copied) return
        setSheet(undefined)
        setListCopied(true)
      },
      () => {},
    )
  }
  const syncInFlight = syncing || syncingElsewhere || deckSync.busy
  const canSync = (access?.signedIn ?? Boolean(access?.ownerId)) && Boolean(onSynced)
  const syncReadiness = deviceDeckSyncReadiness({
    syncing: syncInFlight,
    offline,
    access: access && { ready: access.ready, message: access.message },
    dirty,
    capacity: deckSync.syncCapacity,
    versions:
      entitlements && stored?.versions ? { count: versions.length, premium: pro } : undefined,
  })
  const syncBlocked =
    syncReadiness && syncReadiness.reason !== "accountFull" ? syncReadiness.message : undefined
  const deckActions: DeckAction[] = [
    ...(canSelect
      ? [
          {
            id: "selectCards",
            label: translate("decks:multiSelect.selectCards"),
            onPress: () => {
              setSheet(undefined)
              multiSelect.enter()
            },
          },
        ]
      : []),
    ...(onAddMatch && access?.ready && stored
      ? [
          {
            id: "addResult",
            label: translate("decks:deckView.addMatch"),
            onPress: () => {
              setSheet(undefined)
              onAddMatch(savedDeck.name)
            },
          },
        ]
      : []),
    ...(deckKey && canOpenCollection
      ? [
          {
            id: "built",
            label: translate("decks:built.label"),
            detail: translate(place ? "decks:built.on" : "decks:built.off"),
            selected: Boolean(place),
            onPress: () => setSheet(place ? "takeApart" : "gather"),
          },
        ]
      : []),
    {
      id: "versions",
      label: translate("decks:detail.versions"),
      onPress: () => {
        setError(undefined)
        setSheet("versions")
      },
    },
    {
      id: "details",
      label: translate("decks:actions.nameAndFormat"),
      onPress: () => setSheet("settings"),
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
    ...(canSync
      ? [
          {
            id: "sync",
            label: translate("decks:actions.sync"),
            detail:
              syncReadiness?.reason === "accountFull"
                ? syncReadiness.message
                : deckSync.capacityLabel,
            blocked: syncBlocked,
            onPress: () => {
              if (syncReadiness && syncReadiness.reason !== "accountFull") return
              setSheet(undefined)
              deckSync.sync()
            },
          },
        ]
      : []),
    ...(sideboard?.canSwap
      ? [
          {
            id: "sideboard",
            label: translate("decks:sideboard.open"),
            onPress: () => setSheet("sideboard"),
          },
        ]
      : []),
    ...(current.cards.length > 0
      ? [
          {
            id: "copyList",
            label: translate("decks:collection.copyList"),
            onPress: copyDeckList,
          },
        ]
      : []),
    {
      id: "delete",
      label: translate("decks:actions.delete"),
      destructive: true,
      onPress: () => {
        setSheet(undefined)
        setDeleteRevision(revisionRef.current)
        setDeleting(true)
      },
    },
  ]

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={themed($screen)}
    >
      <DeckView
        name={current.name}
        deckKey={deckKey}
        game={game}
        format={current.format}
        cards={current.cards}
        note={current.note ?? ""}
        changes={changes}
        busy={movingBusy}
        editingDisabled={syncing || syncingElsewhere || Boolean(pendingTransfer)}
        detailsDisabled={dirty || Boolean(pendingTransfer)}
        version={
          versions.length >= 2 && active
            ? {
                label: translate("decks:deckView.versionShort", { number: active.number }),
                onPress:
                  dirty || multiSelect.selecting || movingBusy || Boolean(pendingTransfer)
                    ? undefined
                    : () => setSheet("playingNext"),
              }
            : undefined
        }
        record={deckStats && allRecord(deckStats)}
        built={Boolean(place)}
        match={
          sideboard && {
            swaps: swapCount(sideboard.swaps.in),
            onPress: sideboard.canSwap ? () => setSheet("sideboard") : undefined,
          }
        }
        onStartGame={
          stored
            ? () =>
                finishCurrent.finishCurrentThen((previous) =>
                  openSetupWithDeck(guestDeckRouteId(stored.localId), previous),
                )
            : undefined
        }
        onBack={onBack}
        onSave={save}
        onDiscard={discard}
        onDetails={() => setSheet("actions")}
        onMarkOwned={canOpenCollection ? openAddToCollection : undefined}
        cardSearch={{
          deckId: guestDeckRouteId(localId),
          deckVersionKey: `guest:${localId}:v${activeNumber}`,
          onAdd: (card) => keepSearchEdit(addCard(card)),
          onRemove: (card) => keepSearchEdit(removeCard(card)),
          onReplace: (previous, next) => keepSearchEdit(replaceCard(previous, next)),
          cards: () => (draftRef.current ?? current).cards,
          subscribe: subscribeDraft,
        }}
        canChooseCommander={singleCommander}
        commanderWarnings={commanderWarnings}
        onNoteChange={(note) => edit({ type: "note", note }, rules)}
        onFocus={(card) => setFocusedKey(printingKey(card))}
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
                onMoveTo: canMoveSelected ? () => setSheet("moveSelected") : undefined,
                onRemove: canEditCardsEarly ? removeSelected : undefined,
              }
            : undefined
        }
        undo={
          current.undo
            ? { name: current.undo.name, restore: () => edit({ type: "undo" }, rules) }
            : undefined
        }
        error={
          pendingTransfer ||
          deckSync.busy ||
          deckSync.error ||
          addedToCollection !== undefined ||
          toBuyNotice !== undefined ||
          movedNotice !== undefined ||
          listCopied ||
          error ||
          conflict ? (
            <>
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
                      disabled={movingBusy}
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
                      disabled={movingBusy}
                      onPress={() => void retryPendingTransfer()}
                    />
                  </>
                )
              ) : null}
              {deckSync.busy ? <Text size="xs" tone="dim" tx="decks:localSync.syncing" /> : null}
              {deckSync.error ? (
                <Text
                  testID="guest-deck-sync-error"
                  accessibilityRole="alert"
                  size="xs"
                  style={themed($error)}
                  text={deckSync.error}
                />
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
              {listCopied ? (
                <AlertNote tone="info" text={translate("account:settings.copied")} />
              ) : null}
              {error ? (
                <Text testID="guest-deck-error" style={themed($error)} text={error} />
              ) : null}
              {conflict ? (
                <Button
                  testID="guest-deck-reload"
                  tx="decks:guestDetail.reload"
                  onPress={() => {
                    const latest = loadGuestDeck(localId)
                    if (!latest) return
                    const list = versionList(latest, activeNumber)
                    setDraft(list)
                    baseRef.current = list
                    revisionRef.current = { localId: latest.localId, updatedAt: latest.updatedAt }
                    setError(undefined)
                    setConflict(false)
                  }}
                />
              ) : null}
            </>
          ) : undefined
        }
      />
      {sheets.shown === "actions" ? (
        <DeckActionsSheet
          visible={sheets.visible}
          header={
            <Text
              testID="deck-save-status"
              size="xs"
              tone="dim"
              tx="decks:deckView.savedOnDevice"
            />
          }
          actions={deckActions}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "addToCollection" ? (
        <AddDeckToCollectionSheet
          visible={sheets.visible}
          deck={{ deckKey, name: current.name, game }}
          cards={current.cards}
          onAdded={setAddedToCollection}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "addSelectedToCollection" ? (
        <AddDeckToCollectionSheet
          visible={sheets.visible}
          deck={{ deckKey, name: current.name, game }}
          cards={multiSelect.selectedCards}
          title={translate("decks:addToCollection.titleSelected", {
            count: totalQuantity(multiSelect.selectedCards),
          })}
          onAdded={(count) => {
            setAddedToCollection(count)
            multiSelect.exit()
          }}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "moveSelected" ? (
        <DeckMoveSelectedSheet
          visible={sheets.visible}
          game={game}
          format={current.format}
          deckKey={deckKey}
          selectedCards={multiSelect.selectedCards}
          targetDecks={targetDecks}
          canEditCards={canEditCardsEarly}
          canOpenCollection={canOpenCollection}
          externalMoveBlocked={externalMoveBlocked}
          onMoveToSection={moveSelectedToSection}
          onMoveToDeck={(target) => void moveSelectedToDeck(target)}
          onMoveToPlace={(binderId, label) => moveSelectedToPlace(binderId, label)}
          onNewPlace={() => setSheet("newPlace")}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "newPlace" ? (
        <NewPlaceDialog
          visible
          onSubmitName={(name) => moveSelectedToPlace(undefined, name, name)}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      {sheets.shown === "playingNext" ? (
        <PlayingNextSheet
          visible={sheets.visible}
          onDismissed={sheets.onDismissed}
          onClose={() => setSheet(undefined)}
          versions={versions.map((version) => ({
            id: String(version.number),
            label: versionTitle({ ...version, versionNumber: version.number }, latestNumber),
            detail: joinParts([
              statsDate(version.updatedAt),
              cardCountLabel(cardQuantity(version.cards)),
            ]),
          }))}
          bringingId={stored ? String(guestDeckBringing(stored)) : undefined}
          bringDisabled={syncing || syncingElsewhere}
          onBring={(number) => {
            try {
              setGuestDeckBringing(localId, Number(number))
              setChosen(Number(number))
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : translate("decks:play.bringFailed"))
            }
          }}
          onCompare={() => setSheet("compareVersions")}
          onManage={() => setSheet("versions")}
          tracked={tracksResults(game)}
        />
      ) : null}
      {sheets.shown === "takeApart" && deckKey ? (
        <TakeApartSheet
          deck={{ deckKey, name: savedDeck.name, game }}
          visible={sheets.visible}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "gather" && deckKey ? (
        <DeckPullSheet
          deck={{ deckKey, name: savedDeck.name, game }}
          cards={savedDeck.cards}
          visible={sheets.visible}
          onAddToCollection={savedDeck.cards.length > 0 ? openAddToCollection : undefined}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
        />
      ) : null}
      {sheets.shown === "sideboard" && sideboard ? (
        <SideboardSwapSheet
          visible={sheets.visible}
          onDismissed={sheets.onDismissed}
          pool={sideboard.pool}
          swaps={sideboard.swaps}
          onApply={(swaps) => {
            sideboard.apply(swaps)
            setSheet(undefined)
          }}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      <DeckVersionsDialogs
        visible={sheets.visible}
        onDismissed={sheets.onDismissed}
        dialog={sheets.shown}
        rows={versions.map((version) => ({
          id: String(version.number),
          label: deckVersionLabel({ ...version, versionNumber: version.number }, latestNumber),
          note: version.note,
          cardQuantity: cardQuantity(version.cards),
        }))}
        activeId={String(activeNumber)}
        error={error}
        chooseDisabled={dirty || multiSelect.selecting || movingBusy || Boolean(pendingTransfer)}
        newDisabled={
          dirty ||
          syncing ||
          syncingElsewhere ||
          multiSelect.selecting ||
          movingBusy ||
          Boolean(pendingTransfer)
        }
        copyFromLabel={
          active && deckVersionLabel({ ...active, versionNumber: active.number }, latestNumber)
        }
        rename={
          active && {
            name: deckVersionLabel(
              { ...active, versionNumber: active.number },
              active.number,
              translateForStorage,
            ),
            note: active.note ?? "",
            notesLocked: !pro,
          }
        }
        onChoose={(number) => {
          setChosen(Number(number))
          setSheet(undefined)
        }}
        onNew={startNewVersion}
        onCreate={createVersion}
        onManage={
          dirty || syncing || syncingElsewhere ? undefined : () => setSheet("renameVersion")
        }
        onCompare={versions.length >= 2 ? () => setSheet("compareVersions") : undefined}
        onRename={renameVersion}
        onDelete={versions.length > 1 ? () => setSheet("deleteVersion") : undefined}
        onConfirmDelete={deleteVersion}
        onClose={() => {
          setSheet(undefined)
          setError(undefined)
        }}
      />
      {sheets.shown === "compareVersions" ? (
        <DeckVersionCompareSheet
          visible={sheets.visible}
          onClose={() => setSheet(undefined)}
          onDismissed={sheets.onDismissed}
          game={game}
          format={savedDeck.format}
          versions={versions.map((version) => ({
            id: String(version.number),
            versionNumber: version.number,
            label: versionTitle({ ...version, versionNumber: version.number }, latestNumber),
            cardQuantity: cardQuantity(version.cards),
          }))}
          activeId={String(activeNumber)}
          getCachedCards={(id) => versions.find((v) => String(v.number) === id)?.cards}
          loadCards={async (id) => versions.find((v) => String(v.number) === id)?.cards}
        />
      ) : null}
      {sheets.shown === "settings" ? (
        <DeckSettingsDialog
          visible={sheets.visible}
          onDismissed={sheets.onDismissed}
          game={game}
          initial={{ name: current.name, format: current.format }}
          onClose={() => setSheet(undefined)}
          onSubmit={(settingsChange) => {
            update(settingsChange)
            setSheet(undefined)
          }}
        />
      ) : null}
      {deckSync.dialogs}
      {focusedCard ? (
        <CardFocusDialog
          key={printingKey(focusedCard)}
          card={{
            game,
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
            boardLabel: sectionLabel(focusedCard),
            commanderColor: focusedCard.commanderColor,
          }}
          details={details}
          detailsError={detailsError}
          detailsRetryAfterMs={detailsRetryAfterMs}
          onRetryDetails={retryDetails}
          format={rules.format}
          allowBackground={choosesBackground(currentCommanderDetails)}
          hasUncommonPrinting={
            rules.format === "paupercommander" &&
            cardHasUncommonPrinting(game, focusedCard, details, magicCards)
          }
          visible={focus.visible}
          onClose={() => setFocusedKey(undefined)}
          onDismissed={() => {
            focus.onDismissed()
            changePrinting.focusDismissed()
          }}
          // why: an edit made mid-sync is lost when the sync lands, so the card's edit controls wait for it.
          {...(syncInFlight
            ? {}
            : {
                onChangePrinting: changePrinting.available
                  ? () => changePrinting.start(focusedCard, () => setFocusedKey(undefined))
                  : undefined,
                onSetCommander: singleCommander ? chooseCommander : undefined,
                onIncrement: isCommanderPick(rules, focusedCard)
                  ? undefined
                  : () => setError(addCard(focusedCard)),
                onDecrement: () => {
                  if (focusedCard.quantity <= 1) setFocusedKey(undefined)
                  setError(removeCard(focusedCard))
                },
                move: focusedTarget
                  ? {
                      label: translate("decks:cardFocus.moveTo", {
                        section:
                          sections.find((section) => section.id === focusedTarget)?.label ??
                          focusedTarget,
                      }),
                      onPress: moveFocused,
                    }
                  : undefined,
              })}
          onMarkOwned={
            markFocusedOwned &&
            (() => {
              setAddedToCollection(markFocusedOwned())
              setFocusedKey(undefined)
            })
          }
        />
      ) : null}
      {changePrinting.sheet((previous, next) =>
        syncInFlight ? translate("decks:localSync.syncing") : reprintCard(previous, next),
      )}
      <ConfirmDialog
        visible={deleting && !sheets.shown}
        title={translate("decks:guestDetail.deleteTitle")}
        backdropAccessibilityLabel={translate("decks:guestDetail.cancelDelete")}
        message={translate("decks:guestDetail.deleteBody")}
        confirmText={translate("common:delete")}
        destructive
        cancelTestID="confirm-dialog-cancel"
        confirmTestID="guest-deck-confirm-delete"
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          try {
            const latest = loadGuestDeck(localId)
            if (
              !latest ||
              !deleteRevision ||
              latest.localId !== deleteRevision.localId ||
              latest.updatedAt !== deleteRevision.updatedAt
            ) {
              setError(translate("decks:guestDetail.changedBeforeDelete"))
              setConflict(true)
              setDeleting(false)
              return
            }
            deleteGuestDeck(localId)
            deleteBinderKeepingCards(latest.deckKey ?? latest.localId)
            forgetLocalDraft(localId)
            setLeaving(true)
          } catch (cause) {
            setError(
              cause instanceof Error ? cause.message : translate("decks:guestStorage.deleteFailed"),
            )
            setDeleting(false)
          }
        }}
      />
      {finishCurrent.sheet}
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flex: 1,
  backgroundColor: colors.surface,
})
const $empty: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  justifyContent: "center",
  paddingHorizontal: spacing.md,
})
const $error: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
