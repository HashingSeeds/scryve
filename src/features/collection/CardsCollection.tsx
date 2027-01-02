import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import type { TextStyle, TouchableOpacityProps, ViewStyle } from "react-native"
import { Platform, Pressable, ScrollView, TouchableOpacity, View } from "react-native"
import * as Clipboard from "expo-clipboard"
import { useConvex } from "convex/react"
import { useMMKVBoolean } from "react-native-mmkv"

import { ActionMenu } from "@/components/ActionMenu"
import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardFocusDialog, type BuyPrinting } from "@/components/CardFocusDialog"
import { ChoiceButton } from "@/components/ChoiceButton"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { DialogCard } from "@/components/DialogCard"
import { Icon, PressableIcon } from "@/components/Icon"
import {
  NUMBER_LANE_WIDTH,
  SectionAddButton,
  SectionHeader,
  TrailingNumber,
} from "@/components/NumberLane"
import { PortalHost, usePortalHost, type PortalHandle } from "@/components/Portal"
import { PressMenu } from "@/components/PressMenu"
import { SelectBox } from "@/components/SelectBox"
import { SelectField } from "@/components/SelectField"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { isConfirmedFree, useRevenueCat } from "@/features/billing/RevenueCatContext"
import {
  COLLECTION_GAMES,
  collectionGameLabel,
  type CollectionSystem,
} from "@/features/collection/collectionGames"
import {
  supportsCardScanning,
  systemCommerceCapabilities,
  type CollectionGame,
} from "@/features/collection/systemCapabilities"
import {
  addToToBuy,
  changeToBuyQuantity,
  listToBuy,
  removeToBuyEntries,
  setToBuyCondition,
  setToBuyDone,
  toBuyPrice,
  toBuyQuantity,
  useToBuyRevision,
  type ToBuyEntry,
} from "@/features/collection/toBuyStore"
import { CardSearch, type CardSearchCollection } from "@/features/decks/CardSearchScreen"
import { cardDetailsKey } from "@/features/decks/deckCards"
import { MyDecksSection } from "@/features/decks/MyDecksSection"
import {
  buildToBuyPullListItems,
  pullListBuildErrorMessage,
  sharePullListLink,
} from "@/features/decks/pullList"
import type { SearchCard } from "@/features/decks/searchCardEntry"
import { useCardDetails } from "@/features/decks/useCardDetails"
import { playSystemFormat } from "@/features/game/playSystems"
import type { BackAction } from "@/features/game/useBackToBoard"
import type { TxKeyPath } from "@/i18n"
import { formatCopies, formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import type { DeckSelection } from "@/screens/DecksScreen"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"
import { storage } from "@/utils/storage"
import { useCloseOnBack } from "@/utils/useCloseOnBack"

import {
  bestCardPrice,
  countedCents,
  lookupPrintingPrice,
  normalizePrintingName,
  preferredFinish,
  resolveCardPrinting,
  resolveCardPrintings,
  type CardPrintingRef,
} from "./cardPricing"
import { useCatalogSync } from "./catalogSync"
import { AndroidBackupPrompt, SyncLimitNote } from "./CollectionBackup"
import { CollectionClaimPrompt } from "./CollectionClaimPrompt"
import { CollectionEntryRow, entryDetail } from "./CollectionEntryRow"
import {
  exportCollectionCsv,
  exportCollectionText,
  importCollectionText,
} from "./collectionImportExport"
import {
  listPlaces,
  placeActions,
  type OpenedCards,
  type PlaceItem,
  type PlaceMenu,
} from "./collectionPlaces"
import type { ScanPlace } from "./CollectionScanner"
import {
  addCollectionCard,
  addCollectionCards,
  createBinder,
  currentCollectionScope,
  deleteBinderKeepingCards,
  getCollectionEntry,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  moveCollectionEntries,
  removeCollectionEntries,
  renameBinder,
  updateCollectionEntry,
  useCollectionRevision,
  type StoredBinder,
  type StoredCollectionEntry,
} from "./collectionStore"
import { type CollectionSyncStatus, useCollectionSyncStatus } from "./collectionSync"
import { collectionPage, collectionPricesSettling, collectionTotals } from "./collectionView"
import { CopySheets, type OpenCopy } from "./CopySheets"
import type { DeckOwnershipItem } from "./deckOwnership"
import { cardPriceText, PriceText, UnpricedDetail } from "./MissingPrice"
import { useOtherStores } from "./otherStores"
import { OtherStoresPrompt } from "./OtherStoresPrompt"
import { NO_STORE_PICKS, type StorePicks } from "./storeCheckout"
import { StoreCheckoutSheet } from "./StoreCheckoutSheet"
import { WhenTabActive } from "./tabActive"
import { TradeCalculatorModal } from "./TradeCalculatorModal"
import type { OwnedCards } from "./useOwnedCards"
import { api } from "../../../convex/_generated/api"
import type { CardCondition } from "../../../convex/lib/cardPricing"
import { systemDefinition } from "../../../convex/lib/systems"
import { canReadCardText } from "../../../modules/card-text-reader"

export type CollectionSurface = "myCards" | "search"

type SortMode = OwnedCards["sort"]
const SORTS = [
  { id: "value", tx: "decks:collection.sortValue" },
  { id: "valueLow", tx: "decks:collection.sortValueLow" },
  { id: "name", tx: "decks:collection.sortName" },
  { id: "recent", tx: "decks:collection.sortRecent" },
] as const satisfies readonly { id: SortMode; tx: string }[]

const DEFAULT_SCAN_GAME: CollectionGame =
  COLLECTION_GAMES.find((id) => supportsCardScanning(id)) ?? "mtg"

const COLLECTION_SYNC_TEXT = {
  syncing: "decks:collection.syncingCollection",
  failed: "decks:collection.collectionSyncFailed",
  limit: "decks:collection.collectionSyncFull",
} as const satisfies Record<NonNullable<CollectionSyncStatus>, TxKeyPath>

interface PlaceSum {
  cards: number
  unconfirmedCards: number
  retailCents: number
}

function placeValue(place: PlaceSum | undefined) {
  const total = formatCurrency(place?.retailCents ?? 0, "USD")
  return place?.unconfirmedCards ? translate("decks:collection.partialTotal", { total }) : total
}

type Menu =
  | {
      kind: "move"
      ids: readonly string[]
      games: ReadonlySet<string>
      from: ReadonlySet<string | undefined>
    }
  | { kind: "tradeGame" }
  | { kind: "importExportGame" }
  | { kind: "pullListGame" }
type Dialog =
  | { kind: "name"; binder?: StoredBinder; moveIds?: readonly string[] }
  | { kind: "importExport"; game: CollectionGame }
type ScopedToBuy = { game: CollectionGame; entry: ToBuyEntry }

type CollectionProps = {
  surface?: CollectionSurface
  game: CollectionSystem
  format?: string
  initialQuery?: string
  back: BackAction
  onGameChange?: (game: CollectionSystem) => void
  view?: OpenedCards
  startsUnconfirmed?: boolean
  onOpenCards?: (cards: OpenedCards, unconfirmed?: boolean) => void
  headerUtility?: ReactNode
  ownerId?: string
  onSelectDeck?: (deck: DeckSelection) => void
  onAddDeck?: () => void
  canSharePullList?: boolean
  onRequestSignIn?: (reason: string) => void
  onOpenPullList?: (token: string) => void
  scanning: boolean
  onScan: (place?: ScanPlace) => void
}

export function CardsCollection(props: CollectionProps) {
  const { surface = "myCards", game } = props
  // why: picking a system in the Filters dialog remounts the view, so what the dialog shows is kept here.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sort, setSort] = useState<SortMode>("value")
  const filtersHost = usePortalHost()
  return (
    <>
      <CollectionView
        key={`${surface}:${game}`}
        {...props}
        surface={surface}
        filtersOpen={filtersOpen}
        onFiltersOpen={setFiltersOpen}
        filtersHost={filtersHost}
        sort={sort}
        setSort={setSort}
      />
      <PortalHost host={filtersHost} />
    </>
  )
}

function CloseOnBack({ onClose }: { onClose: () => void }) {
  useCloseOnBack(true, onClose)
  return null
}

function CollectionView({
  surface = "myCards",
  game,
  format,
  initialQuery,
  back,
  onGameChange,
  view,
  startsUnconfirmed = false,
  onOpenCards,
  headerUtility,
  ownerId,
  onSelectDeck,
  onAddDeck,
  canSharePullList = false,
  onRequestSignIn,
  onOpenPullList,
  scanning,
  onScan,
  filtersOpen,
  onFiltersOpen,
  filtersHost,
  sort,
  setSort,
}: CollectionProps & {
  filtersOpen: boolean
  onFiltersOpen: (open: boolean) => void
  filtersHost: PortalHandle
  sort: SortMode
  setSort: (sort: SortMode) => void
}) {
  const { themed, theme } = useAppTheme()
  const convex = useConvex()
  const isSearch = surface === "search"
  const isAll = !isSearch && game === "all"
  const concreteGame: CollectionGame = game === "all" ? DEFAULT_SCAN_GAME : game
  const activeFormat = format ?? playSystemFormat(concreteGame)
  const activeGames = useMemo<readonly CollectionGame[]>(
    () => (isAll ? COLLECTION_GAMES : [concreteGame]),
    [isAll, concreteGame],
  )
  const liveRevision = useCollectionRevision()
  const sync = useCatalogSync(concreteGame, true)
  const collectionSync = useCollectionSyncStatus()
  const billing = useRevenueCat()
  // why: the scope knows the account from launch, before sign-in finishes loading, so a Pro player never sees the notice flash.
  const savedHereOnly =
    Platform.OS === "web" ||
    currentCollectionScope() === LOCAL_COLLECTION_SCOPE ||
    isConfirmedFree(billing)

  const [tab, setTab] = useState<"places" | "buy">("places")
  const [bindersCollapsed = false, setBindersCollapsed] = useMMKVBoolean(
    "collection.bindersCollapsed",
    storage,
  )
  const toBuyRevision = useToBuyRevision(isAll ? "all" : concreteGame)
  const [toBuyCopiedAt, setToBuyCopiedAt] = useState<{
    game: CollectionSystem
    revision: number
  }>()
  const [creatingPullList, setCreatingPullList] = useState(false)
  const [toBuyPullList, setToBuyPullList] = useState<{
    game: CollectionSystem
    token?: string
    notice?: string
    needsSignIn?: boolean
    error?: string
  }>()
  const [movedBought, setMovedBought] = useState<{ game: CollectionSystem; copies: number }>()
  const movedBoughtCopies = movedBought?.game === game ? movedBought.copies : undefined
  const [showsUnconfirmed, setShowsUnconfirmed] = useState(startsUnconfirmed)
  const [selection, setSelection] =
    useState<ReadonlyMap<string, StoredCollectionEntry["quantity"]>>()
  const [placeSelection, setPlaceSelection] = useState<ReadonlyMap<string, PlaceItem>>()
  const [placeMenu, setPlaceMenu] = useState<PlaceMenu>()
  const [deleting, setDeleting] = useState<{ items: PlaceItem[]; busy?: boolean; error?: string }>()
  const [cardMenu, setCardMenu] = useState<{ entry: StoredCollectionEntry; x: number; y: number }>()
  const [removing, setRemoving] = useState<{ ids: readonly string[]; copies: number }>()
  const [menu, setMenu] = useState<Menu>()
  const afterSheet = useRef<() => void>(undefined)
  const [dialog, setDialog] = useState<Dialog>()
  const [placeName, setPlaceName] = useState("")
  const [importText, setImportText] = useState("")
  const [importMessage, setImportMessage] = useState<string>()
  const capabilities = systemCommerceCapabilities(concreteGame)
  const showValue = isAll || capabilities.printingsAndPrices
  const systemLabel = isAll
    ? translate("decks:collection.allGames")
    : collectionGameLabel(concreteGame)
  const [tradeOpen, setTradeOpen] = useState(false)
  const [tradeGame, setTradeGame] = useState<CollectionGame>(concreteGame)
  const [scanUnavailableOpen, setScanUnavailableOpen] = useState(false)
  const [buyCheckoutOpen, setBuyCheckoutOpen] = useState(false)
  const [buyPicks, setBuyPicks] = useState<StorePicks>(NO_STORE_PICKS)
  const [openEntry, setOpenEntry] = useState<OpenCopy<StoredCollectionEntry>>()
  // why: a To buy row names the card; tapping it opens the same dialog Search uses, so the player can see what they queued.
  const [buyFocus, setBuyFocus] = useState<ScopedToBuy>()
  const [conditionFocus, setConditionFocus] = useState<ScopedToBuy>()
  const buyFocusSheet = useSheetPresence(buyFocus)
  const shownBuyFocus = buyFocusSheet.shown
  const buyFocusDetails = useCardDetails(
    shownBuyFocus
      ? {
          detailKey: cardDetailsKey(shownBuyFocus.entry, shownBuyFocus.game),
          name: shownBuyFocus.entry.name,
          game: shownBuyFocus.game,
          printingId: shownBuyFocus.entry.printingId,
          catalogCardId: shownBuyFocus.entry.cardId ?? shownBuyFocus.entry.printingId,
        }
      : undefined,
  )
  const buyFocusPrinting = shownBuyFocus
    ? resolveCardPrinting(
        shownBuyFocus.game,
        {
          name: shownBuyFocus.entry.name,
          printingId: shownBuyFocus.entry.printingId,
        },
        { match: "statedOnly" },
      ).printing
    : undefined

  // why: the list stays mounted under the scanner; following each scan's revision re-listed and re-valued the whole collection behind it.
  const [listRevision, setListRevision] = useState(liveRevision)
  if (!scanning && listRevision !== liveRevision) setListRevision(liveRevision)
  const revision = scanning ? listRevision : liveRevision

  const places = useMemo(() => {
    void revision
    return listPlaces(isSearch ? concreteGame : game)
  }, [revision, isSearch, concreteGame, game])
  const nameOf = (binderId: string | undefined) =>
    places.find((binder) => binder.id === binderId)?.name ?? translate("decks:collection.unsorted")
  // why: another device can delete a place while this one still has cards in it; those cards show as Unsorted.
  const placeOf = useCallback(
    (entry: Pick<StoredCollectionEntry, "binderId">) =>
      places.some((binder) => binder.id === entry.binderId) ? entry.binderId : undefined,
    [places],
  )
  const openPlace = useMemo(
    () => (view?.kind === "place" ? { kind: view.kind, binderId: placeOf(view) } : undefined),
    [view, placeOf],
  )
  const openBinder = places.find((binder) => binder.id === openPlace?.binderId)
  const otherStores = useOtherStores()
  const { placeTotals, totals, owned, settling } = useMemo(() => {
    void revision
    void sync.version
    void otherStores.choice
    const rows = collectionTotals(activeGames)
    const byPlace = new Map<string | undefined, PlaceSum>()
    for (const row of rows) {
      const place = placeOf(row)
      const total = byPlace.get(place) ?? { cards: 0, unconfirmedCards: 0, retailCents: 0 }
      total.cards += row.cards
      total.unconfirmedCards += row.unconfirmedCards
      total.retailCents += row.retailCents
      byPlace.set(place, total)
    }
    const shown = openPlace ? rows.filter((row) => placeOf(row) === openPlace.binderId) : rows
    const sum = {
      entries: 0,
      cards: 0,
      unconfirmedCards: 0,
      retailCents: 0,
      otherCards: 0,
      otherCents: 0,
      buylistCents: 0,
    }
    for (const row of shown) {
      sum.entries += row.entries
      sum.cards += row.cards
      sum.unconfirmedCards += row.unconfirmedCards
      sum.retailCents += row.retailCents
      sum.otherCards += row.otherCards
      sum.otherCents += row.otherCents
      sum.buylistCents += row.buylistCents
    }
    return {
      placeTotals: byPlace,
      totals: sum,
      owned: {
        view: `${sort}/${showsUnconfirmed}/${openPlace ? `place:${openPlace.binderId ?? ""}` : "all"}`,
        places: shown,
        sort,
        unconfirmedOnly: showsUnconfirmed,
      },
      settling: collectionPricesSettling(activeGames),
    }
  }, [
    revision,
    sync.version,
    otherStores.choice,
    activeGames,
    placeOf,
    openPlace,
    sort,
    showsUnconfirmed,
  ])
  // why: confirming the last card empties the filtered list, so the whole place shows again.
  if (showsUnconfirmed && totals.unconfirmedCards === 0) setShowsUnconfirmed(false)
  const syncingPrices = sync.syncing || settling
  const otherStoresIncluded =
    showValue && !settling && otherStores.choice === "count" && totals.otherCents > 0
      ? translate("decks:collection.otherStoresIncluded", {
          total: formatCurrency(totals.otherCents, "USD"),
        })
      : ""
  const otherStoresPrompt =
    showValue &&
    !otherStores.asked &&
    !syncingPrices &&
    !showsUnconfirmed &&
    totals.otherCards > 0 ? (
      <OtherStoresPrompt
        cards={totals.otherCards}
        cents={totals.otherCents}
        onChoose={otherStores.choose}
      />
    ) : null

  function exportEntries(exportGame: CollectionGame) {
    const exportPlaces = collectionTotals([exportGame]).filter(
      (row) => !openPlace || placeOf(row) === openPlace.binderId,
    )
    return collectionPage({
      places: exportPlaces,
      sort,
      offset: 0,
      limit: exportPlaces.reduce((sum, { entries }) => sum + entries, 0),
    }).map(({ entry }) => entry)
  }

  function closeMenu(then?: () => void) {
    afterSheet.current = then
    setMenu(undefined)
  }

  function openDialog(next: Dialog) {
    setImportMessage(undefined)
    setPlaceName(next.kind === "name" ? (next.binder?.name ?? "") : "")
    setDialog(next)
  }

  const openBinderGame = COLLECTION_GAMES.find((id) => id === openBinder?.game)
  const scopedGame: CollectionGame | undefined = isAll ? openBinderGame : concreteGame

  function scanInto(place?: ScanPlace) {
    if (!isAll && !capabilities.scanning) setScanUnavailableOpen(true)
    else onScan(place)
  }

  function searchPrintingRef(card: SearchCard): CardPrintingRef {
    if ("scryfallId" in card) return { name: card.name, scryfallId: card.scryfallId }
    return {
      name: card.name,
      printingId: card.printingId,
      setCode: card.setCode,
      collectorNumber: card.collectorNumber,
    }
  }

  function addFromCatalog(card: SearchCard) {
    const resolved = resolveCardPrinting(concreteGame, searchPrintingRef(card))
    const printing = resolved.printing
    addCollectionCard({
      game: concreteGame,
      cardId: printing?.cardId ?? ("oracleId" in card ? card.oracleId : card.cardId),
      printingId: printing?.printingId ?? resolved.statedId ?? `name:${resolved.nameKey}`,
      name: printing?.name ?? card.name,
      setCode: printing?.setCode ?? card.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? card.collectorNumber ?? "",
      binderId: openPlace?.binderId,
      finish: preferredFinish(printing),
      imageUrl: printing?.imageUrl ?? card.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? card.smallImageUrl,
    })
  }

  function moveTo(ids: readonly string[], binderId: string | undefined) {
    moveCollectionEntries(ids, binderId)
    setSelection(undefined)
  }

  function selectAll() {
    const rows = collectionPage({ ...owned, offset: 0, limit: totals.entries })
    setSelection(new Map(rows.map(({ entry }) => [entry.id, entry.quantity])))
  }

  const selectedEntries = () =>
    [...(selection?.keys() ?? [])].flatMap((id) => getCollectionEntry(id) ?? [])
  // why: a place deleted on another device leaves its id on cards that show as Unsorted, so the store can't look these up by place.
  const openPlaceEntries = () =>
    activeGames
      .flatMap((id) => listCollectionEntries({ game: id }))
      .filter((entry) => placeOf(entry) === openPlace?.binderId)

  function openMove(entries: readonly StoredCollectionEntry[]) {
    setMenu({
      kind: "move",
      ids: entries.map((entry) => entry.id),
      games: new Set(entries.map((entry) => entry.game)),
      from: new Set(entries.map(placeOf)),
    })
  }

  function confirmRemove(entries: readonly StoredCollectionEntry[]) {
    setRemoving({
      ids: entries.map((entry) => entry.id),
      copies: entries.reduce((sum, entry) => sum + entry.quantity, 0),
    })
  }

  function openImportExport() {
    if (scopedGame) openDialog({ kind: "importExport", game: scopedGame })
    else setMenu({ kind: "importExportGame" })
  }

  function togglePlace(item: PlaceItem) {
    const next = new Map(placeSelection)
    if (!next.delete(item.id)) next.set(item.id, item)
    setPlaceSelection(next)
  }

  async function deletePlaces(items: PlaceItem[]) {
    setDeleting({ items, busy: true })
    const failed: PlaceItem[] = []
    let error: string | undefined
    for (const item of items) {
      try {
        await item.remove()
      } catch (cause) {
        failed.push(item)
        error ??= convexErrorMessage(cause, translate("decks:detail.deleteFailed"))
      }
    }
    setPlaceSelection(
      placeSelection && failed.length > 0
        ? new Map(failed.map((item) => [item.id, item]))
        : undefined,
    )
    setDeleting(failed.length > 0 ? { items: failed, error } : undefined)
  }

  const collectionActions = (): DeckAction[] => [
    ...(tab === "places" && !view && !placeSelection
      ? [
          {
            id: "select-places",
            label: translate("decks:collection.select"),
            onPress: () => setPlaceSelection(new Map()),
          },
        ]
      : []),
    ...(tab === "buy" && !view && toBuyRemaining.length > 0
      ? [
          {
            id: "copy-list",
            label: translate("decks:collection.copyList"),
            onPress: copyToBuyList,
          },
        ]
      : []),
    {
      id: "import-export",
      label: translate("decks:collection.importExport"),
      onPress: openImportExport,
    },
    {
      id: "trade",
      label: translate("decks:collection.trade"),
      onPress: () => {
        if (scopedGame) {
          setTradeGame(scopedGame)
          setTradeOpen(true)
        } else {
          setMenu({ kind: "tradeGame" })
        }
      },
    },
    ...(openPlace && totals.entries > 0
      ? [
          {
            id: "move-all",
            label: translate("decks:collection.moveAll"),
            onPress: () => openMove(openPlaceEntries()),
          },
        ]
      : []),
    ...(openBinder
      ? [
          ...(openBinder.kind === "deck"
            ? []
            : [
                {
                  id: "rename-place",
                  label: translate("decks:collection.renamePlace"),
                  onPress: () => openDialog({ kind: "name", binder: openBinder }),
                },
              ]),
        ]
      : []),
    ...(openPlace && totals.entries > 0
      ? [
          {
            id: "clear-place",
            label: translate("decks:collection.clearPlace"),
            detail: translate("decks:collection.clearPlaceDetail"),
            destructive: true,
            onPress: () => confirmRemove(openPlaceEntries()),
          },
        ]
      : []),
    ...(openBinder
      ? [
          {
            id: "delete-place",
            label: translate("decks:collection.deletePlace"),
            detail: translate("decks:collection.deletePlaceDetail"),
            destructive: true,
            onPress: () => {
              deleteBinderKeepingCards(openBinder.id)
              back.onPress()
            },
          },
        ]
      : []),
  ]
  const tradeGameActions = (): DeckAction[] =>
    COLLECTION_GAMES.map((id) => ({
      id: `trade-game-${id}`,
      label: collectionGameLabel(id),
      onPress: () =>
        closeMenu(() => {
          setTradeGame(id)
          setTradeOpen(true)
        }),
    }))
  const importExportGameActions = (): DeckAction[] =>
    COLLECTION_GAMES.map((game) => ({
      id: `import-export-game-${game}`,
      label: collectionGameLabel(game),
      onPress: () => closeMenu(() => openDialog({ kind: "importExport", game })),
    }))

  const moveActions = ({ ids, games, from }: Extract<Menu, { kind: "move" }>): DeckAction[] => {
    const compatiblePlaces = places.filter(
      (binder) => !binder.game || [...games].every((selectedGame) => binder.game === selectedGame),
    )
    return [
      ...placeActions(
        compatiblePlaces,
        (binderId) => placeTotals.get(binderId)?.cards ?? 0,
        "move",
        (binderId) => closeMenu(() => moveTo(ids, binderId)),
      ).filter(
        ({ id }) =>
          from.size > 1 || ![...from].some((place) => id === `move-${place ?? "unsorted"}`),
      ),
      {
        id: "move-new",
        label: translate("decks:collection.newPlace"),
        onPress: () => closeMenu(() => openDialog({ kind: "name", moveIds: ids })),
      },
    ]
  }

  const placeRow = (binderId: string | undefined) => {
    const total = placeTotals.get(binderId)
    const binder = places.find((place) => place.id === binderId)
    const item = binder && {
      id: binder.id,
      name: binder.name,
      remove: () => deleteBinderKeepingCards(binder.id),
    }
    return (
      <PlaceRow
        key={binderId ?? "unsorted"}
        testID={`collection-place-${binderId ?? "unsorted"}`}
        name={nameOf(binderId)}
        cards={total?.cards ?? 0}
        value={placeValue(total)}
        showValue={showValue}
        selected={placeSelection && binder ? placeSelection.has(binder.id) : undefined}
        disabled={placeSelection !== undefined && !binder}
        onPress={() =>
          placeSelection && item ? togglePlace(item) : onOpenCards?.({ kind: "place", binderId })
        }
        onLongPress={
          binder && item && !placeSelection
            ? ({ nativeEvent }) =>
                setPlaceMenu({
                  item,
                  x: nativeEvent.pageX,
                  y: nativeEvent.pageY,
                  actions: [
                    {
                      id: "rename",
                      label: translate("decks:collection.renamePlace"),
                      onPress: () => openDialog({ kind: "name", binder }),
                    },
                  ],
                })
            : undefined
        }
      />
    )
  }

  const selectedCopies = [...(selection?.values() ?? [])].reduce((sum, copies) => sum + copies, 0)
  const allCardsHeading = translate("decks:collection.allCards")
  const entriesSummary = (
    <>
      <View style={themed($summary)}>
        <View style={$flex1}>
          <Text
            preset="subheading"
            numberOfLines={1}
            text={openPlace ? nameOf(openPlace.binderId) : allCardsHeading}
          />
          <Text
            testID="collection-summary"
            size="sm"
            tone="dim"
            numberOfLines={2}
            text={joinParts([
              translate("decks:cardCount", { count: totals.cards }),
              // why: Select all needs the prices' room; wrapping them would shift the list.
              ...(selection
                ? []
                : [
                    showValue ? placeValue(totals) : "",
                    otherStoresIncluded,
                    showValue && totals.buylistCents > 0
                      ? translate("decks:collection.buylistTotal", {
                          total: formatCurrency(totals.buylistCents, "USD"),
                        })
                      : "",
                    !showValue
                      ? translate("decks:collection.pricingUnavailable", { game: systemLabel })
                      : "",
                    syncingPrices ? translate("decks:collection.syncingPrices") : "",
                  ]),
            ])}
          />
        </View>
        {selection ? (
          <TextAction
            testID="collection-select-all"
            tx="decks:addToCollection.selectAll"
            onPress={selectAll}
          />
        ) : null}
        {totals.entries > 0 ? (
          <TextAction
            testID="collection-select"
            tx={selection ? "common:cancel" : "decks:collection.select"}
            onPress={() => setSelection(selection ? undefined : new Map())}
          />
        ) : null}
      </View>
      {otherStoresPrompt}
      {totals.unconfirmedCards > 0 ? (
        <TextAction
          testID="collection-confirm-printings"
          tx={
            owned.unconfirmedOnly
              ? "decks:collection.showAllCards"
              : "decks:collection.confirmPrintings"
          }
          txOptions={{ count: totals.unconfirmedCards }}
          onPress={() => {
            setSelection(undefined)
            setShowsUnconfirmed(!owned.unconfirmedOnly)
          }}
        />
      ) : null}
      {totals.entries === 0 ? (
        <Text
          size="sm"
          tone="dim"
          tx={
            canReadCardText && (isAll || capabilities.scanning)
              ? "decks:collection.emptyCollection"
              : "decks:collection.emptyCollectionNoScan"
          }
        />
      ) : null}
    </>
  )
  const toBuyItems = useMemo<ScopedToBuy[]>(() => {
    void toBuyRevision
    return activeGames.flatMap((id) => listToBuy(id).map((entry) => ({ game: id, entry })))
  }, [activeGames, toBuyRevision])
  const toBuyRemaining = useMemo(() => toBuyItems.filter(({ entry }) => !entry.done), [toBuyItems])
  const boughtItems = useMemo(() => toBuyItems.filter(({ entry }) => entry.done), [toBuyItems])
  const toBuyCopies = toBuyRemaining.reduce((sum, { entry }) => sum + entry.quantity, 0)
  const toBuyTotal = toBuyRemaining.reduce(
    (sum, { entry }) => sum + (countedCents(toBuyPrice(entry)) ?? 0) * entry.quantity,
    0,
  )
  const toBuyCopied = toBuyCopiedAt?.game === game && toBuyCopiedAt.revision === toBuyRevision
  const activeToBuyPullList =
    toBuyPullList?.game === game && !(toBuyPullList.needsSignIn && canSharePullList)
      ? toBuyPullList
      : undefined
  const copyToBuyList = () => {
    const lines = toBuyRemaining.map(({ entry }) => {
      const price = toBuyRowPrice(entry)
      return joinParts([
        entry.quantity > 1 ? `${formatCopies(entry.quantity)} ${entry.name}` : entry.name,
        entry.setCode ? entry.setCode.toUpperCase() : "",
        entry.collectorNumber ? `#${entry.collectorNumber}` : "",
        entry.condition ? translate(`decks:cardScan.condition.${entry.condition}`) : "",
        price && cardPriceText(price),
      ])
    })
    void Clipboard.setStringAsync(lines.join("\n")).then(
      (copied) => {
        if (copied) setToBuyCopiedAt({ game, revision: toBuyRevision })
      },
      () => {},
    )
  }
  async function createToBuyPullListForGame(targetGame: CollectionGame) {
    if (creatingPullList) return
    if (!canSharePullList || !convex) {
      const reason = translate("decks:collection.signInToSharePullList")
      setToBuyPullList({ game, error: reason, needsSignIn: true })
      onRequestSignIn?.(reason)
      return
    }
    const entriesForGame = toBuyRemaining
      .filter((item) => item.game === targetGame)
      .map((item) => item.entry)
    const title = translate("decks:collection.toBuy")
    const built = buildToBuyPullListItems(targetGame, entriesForGame, title)
    if (!built.ok) {
      setToBuyPullList({ game, error: pullListBuildErrorMessage(built, "toBuy") })
      return
    }
    setCreatingPullList(true)
    setToBuyPullList({ game })
    try {
      const { token } = await convex.mutation(api.pullLists.create, {
        title,
        game: targetGame,
        items: built.items,
      })
      try {
        const outcome = await sharePullListLink(title, token)
        setToBuyPullList({
          game,
          token,
          notice: translate(
            outcome === "copied" ? "decks:shared.linkCopied" : "decks:pullList.createdNotice",
          ),
        })
      } catch (shareCause) {
        setToBuyPullList({
          game,
          token,
          error: convexErrorMessage(shareCause, translate("decks:pullList.shareFailed")),
        })
      }
    } catch (cause) {
      setToBuyPullList({
        game,
        error: convexErrorMessage(cause, translate("decks:pullList.createFailed")),
      })
    } finally {
      setCreatingPullList(false)
    }
  }
  function createToBuyPullList() {
    if (creatingPullList) return
    if (!canSharePullList || !convex) {
      const reason = translate("decks:collection.signInToSharePullList")
      setToBuyPullList({ game, error: reason, needsSignIn: true })
      onRequestSignIn?.(reason)
      return
    }
    if (!isAll) {
      void createToBuyPullListForGame(concreteGame)
      return
    }
    if (remainingGames.length === 0) return
    if (remainingGames.length === 1) {
      void createToBuyPullListForGame(remainingGames[0])
      return
    }
    setMenu({ kind: "pullListGame" })
  }
  const pullListGameActions = (): DeckAction[] =>
    remainingGames.map((id) => {
      const copies = toBuyRemaining
        .filter((item) => item.game === id)
        .reduce((sum, item) => sum + item.entry.quantity, 0)
      return {
        id: `pull-list-game-${id}`,
        label: collectionGameLabel(id),
        detail: translate("decks:cardCount", { count: copies }),
        onPress: () => closeMenu(() => void createToBuyPullListForGame(id)),
      }
    })
  function addPrintingToBuy(
    targetGame: CollectionGame,
    { name }: { name: string },
    printing: BuyPrinting,
  ) {
    addToToBuy(targetGame, {
      ...printing,
      name,
      quantity: 1,
      priceCents: printing.priceCents && printing.priceCents > 0 ? printing.priceCents : undefined,
    })
  }
  // why: adding and removing are separate transactions so a failed add never loses bought rows.
  function moveBoughtToCollection() {
    if (boughtItems.length === 0) return
    const byGame = new Map<CollectionGame, ToBuyEntry[]>()
    for (const item of boughtItems) {
      const list = byGame.get(item.game) ?? []
      list.push(item.entry)
      byGame.set(item.game, list)
    }
    let movedCopies = 0
    for (const [entryGame, gameBought] of byGame) {
      const resolved = resolveCardPrintings(
        entryGame,
        gameBought.map((entry) => ({
          name: entry.name,
          cardId: entry.cardId,
          printingId: entry.printingId,
        })),
        { match: "keepStated" },
      )
      const inputs = gameBought.map((entry, index) => {
        const match = resolved[index]
        const printing = match.printing
        return {
          game: entryGame,
          cardId: printing?.cardId ?? entry.cardId ?? `name:${match.nameKey}`,
          printingId: printing?.printingId ?? match.statedId ?? `name:${match.nameKey}`,
          ...(match.guessed ? { printingUnconfirmed: true } : {}),
          name: printing?.name ?? entry.name,
          setCode: printing?.setCode ?? entry.setCode ?? "",
          collectorNumber: printing?.collectorNumber ?? entry.collectorNumber ?? "",
          finish: preferredFinish(printing),
          ...(entry.condition ? { condition: entry.condition } : {}),
          quantity: entry.quantity,
          imageUrl: printing?.imageUrl,
          smallImageUrl: printing?.smallImageUrl,
        }
      })
      addCollectionCards(inputs)
      removeToBuyEntries(entryGame, new Set(gameBought.map((entry) => entry.id)))
      movedCopies += inputs.reduce((sum, input) => sum + (input.quantity ?? 1), 0)
    }
    setMovedBought({ game, copies: movedCopies })
  }
  function printingCount(
    targetGame: CollectionGame,
    { name }: { name: string },
    printing: BuyPrinting,
  ) {
    const gameList = toBuyItems.filter((item) => item.game === targetGame).map((item) => item.entry)
    return toBuyQuantity(gameList, { name, printingId: printing.printingId })
  }
  function pickToBuyCondition(target: ScopedToBuy, nextCondition: CardCondition | undefined) {
    const { game: entryGame, entry } = target
    const printing = entry.printingId
      ? resolveCardPrinting(entryGame, {
          name: entry.name,
          cardId: entry.cardId,
          printingId: entry.printingId,
        }).printing
      : undefined
    const price = printing
      ? bestCardPrice(catalogDb.getPricesForPrinting(entryGame, printing.printingId), nextCondition)
      : undefined
    setToBuyCondition(entryGame, entry.id, nextCondition, price)
    setConditionFocus(undefined)
  }
  function renderBuyRow(item: ScopedToBuy) {
    const { game: entryGame, entry } = item
    return (
      <ToBuyRow
        key={`${entryGame}:${entry.id}`}
        entry={entry}
        gameLabel={isAll ? collectionGameLabel(entryGame) : undefined}
        onToggle={() => {
          setMovedBought(undefined)
          setToBuyDone(entryGame, entry.id, !entry.done)
        }}
        onChangeQuantity={(delta) => changeToBuyQuantity(entryGame, entry.id, delta)}
        onEditCondition={() => setConditionFocus(item)}
        onShow={() => setBuyFocus(item)}
      />
    )
  }
  const remainingGames = useMemo(
    () => [...new Set(toBuyRemaining.map((item) => item.game))],
    [toBuyRemaining],
  )
  const checkoutGame: CollectionGame | undefined = isAll
    ? remainingGames.length === 1
      ? remainingGames[0]
      : undefined
    : concreteGame
  const checkoutCapabilities = checkoutGame ? systemCommerceCapabilities(checkoutGame) : undefined
  const toBuyCheckoutItems = useMemo<DeckOwnershipItem[]>(
    () =>
      toBuyRemaining
        .filter((item) => item.game === checkoutGame)
        .map(({ entry }) => ({
          name: entry.name,
          cardId: entry.cardId ?? `name:${normalizePrintingName(entry.name)}`,
          printingId: entry.printingId,
          card: {
            name: entry.name,
            quantity: entry.quantity,
            ...(entry.cardId ? { cardId: entry.cardId } : {}),
            ...(entry.printingId ? { printingId: entry.printingId } : {}),
            ...(entry.setCode ? { setCode: entry.setCode } : {}),
            ...(entry.collectorNumber ? { collectorNumber: entry.collectorNumber } : {}),
          },
          needed: entry.quantity,
          owned: 0,
          missing: entry.quantity,
        })),
    [toBuyRemaining, checkoutGame],
  )
  const canCheckoutToBuy = useMemo(() => {
    void sync.version
    return Boolean(
      checkoutGame &&
      checkoutCapabilities &&
      checkoutCapabilities.stores.length > 0 &&
      catalogDb.hasPrintings(checkoutGame) &&
      catalogDb.hasPrices(checkoutGame),
    )
  }, [checkoutCapabilities, checkoutGame, sync.version])
  const buySummary = (
    <>
      <View style={themed($summary)}>
        <View style={$flex1}>
          <Text preset="subheading" tx="decks:collection.toBuy" />
          <Text
            testID="collection-buy-total"
            size="sm"
            tone="dim"
            numberOfLines={1}
            text={joinParts([
              translate("decks:cardCount", { count: toBuyCopies }),
              toBuyTotal > 0 ? formatCurrency(toBuyTotal, "USD") : "",
            ])}
          />
        </View>
        {toBuyRemaining.length > 0 ? (
          <PressableIcon
            testID="collection-share-pull-list"
            icon="share"
            size={22}
            color={theme.colors.tint}
            accessibilityRole="button"
            accessibilityLabel={translate("decks:collection.sharePullList")}
            accessibilityState={{ disabled: creatingPullList }}
            containerStyle={[$tabAction, creatingPullList && $dimmed]}
            disabled={creatingPullList}
            onPress={createToBuyPullList}
          />
        ) : null}
      </View>
      {toBuyCopied ? (
        <AlertNote
          tone="info"
          testID="collection-list-copied"
          text={translate("account:settings.copied")}
        />
      ) : null}
      {activeToBuyPullList?.error ? (
        <AlertNote testID="collection-pull-list-error" text={activeToBuyPullList.error} />
      ) : null}
      {activeToBuyPullList?.token ? (
        <View style={themed($toBuyPullListBanner)}>
          <AlertNote
            tone="info"
            testID="collection-pull-list-notice"
            text={activeToBuyPullList.notice ?? translate("decks:pullList.createdNotice")}
          />
          {onOpenPullList ? (
            <TextAction
              testID="collection-open-pull-list"
              tx="decks:pullList.openList"
              onPress={() => onOpenPullList(activeToBuyPullList.token!)}
            />
          ) : null}
        </View>
      ) : null}
      {toBuyRemaining.length > 0 && canCheckoutToBuy ? (
        <Button
          testID="collection-buy-checkout"
          preset="primary"
          tx="decks:collection.buyCards"
          onPress={() => setBuyCheckoutOpen(true)}
        />
      ) : null}
      {!isAll && capabilities.stores.length === 0 ? (
        <Text
          testID="collection-to-buy-checkout-unavailable"
          size="xs"
          tone="dim"
          text={translate("decks:collection.toBuyCheckoutUnavailable", { game: systemLabel })}
        />
      ) : null}
      {toBuyItems.length === 0 ? (
        <Text size="sm" tone="dim" tx="decks:collection.emptyToBuy" />
      ) : null}
      {movedBoughtCopies !== undefined ? (
        <Text
          testID="collection-moved-bought"
          size="sm"
          tone="dim"
          tx="decks:collection.movedToCollection"
          txOptions={{ count: movedBoughtCopies }}
        />
      ) : null}
      {toBuyRemaining.map(renderBuyRow)}
      {boughtItems.length > 0 ? (
        <SectionHeader
          label={translate("decks:collection.bought")}
          count={boughtItems.length}
          style={themed($placesHeader)}
          action={
            <TextAction
              testID="collection-move-bought"
              tx="decks:collection.moveBoughtToCollection"
              onPress={moveBoughtToCollection}
            />
          }
        />
      ) : null}
      {boughtItems.map(renderBuyRow)}
    </>
  )
  const searchSummary = (
    <View style={themed($catalogLanding)}>
      <Icon icon="search" size={40} color={theme.colors.textDim} />
      {totals.entries === 0 ? (
        <Text
          size="sm"
          tone="dim"
          tx={
            canReadCardText && capabilities.scanning
              ? "decks:collection.emptyCollection"
              : "decks:collection.emptyCollectionNoScan"
          }
        />
      ) : (
        <Text size="sm" tone="dim" tx="decks:collection.catalogHint" />
      )}
    </View>
  )
  const binders = places.filter((binder) => binder.kind === "binder")
  const placesSummary = (
    <>
      <PlaceRow
        testID="collection-place-all"
        name={allCardsHeading}
        detail={joinParts([
          !showValue ? translate("decks:collection.pricingUnavailable", { game: systemLabel }) : "",
          otherStoresIncluded,
          showValue && totals.buylistCents > 0
            ? translate("decks:collection.buylistTotal", {
                total: formatCurrency(totals.buylistCents, "USD"),
              })
            : "",
          syncingPrices ? translate("decks:collection.syncingPrices") : "",
          collectionSync ? translate(COLLECTION_SYNC_TEXT[collectionSync]) : "",
          savedHereOnly && totals.entries > 0
            ? translate(
                Platform.OS === "web"
                  ? "decks:collection.savedInBrowser"
                  : "decks:collection.savedOnDevice",
              )
            : "",
        ])}
        cards={totals.cards}
        value={placeValue(totals)}
        showValue={showValue}
        disabled={placeSelection !== undefined}
        onPress={() => onOpenCards?.({ kind: "all" })}
      />
      {savedHereOnly && Platform.OS === "android" ? (
        <AndroidBackupPrompt
          revision={revision}
          onExport={() => setMenu({ kind: "importExportGame" })}
        />
      ) : null}
      {otherStoresPrompt}
      {totals.unconfirmedCards > 0 ? (
        <TextAction
          testID="collection-confirm-printings"
          tx="decks:collection.confirmPrintings"
          txOptions={{ count: totals.unconfirmedCards }}
          onPress={() => onOpenCards?.({ kind: "all" }, true)}
        />
      ) : null}
      {placeRow(undefined)}
      {onSelectDeck && onAddDeck ? (
        <View style={themed($placesHeader)}>
          <MyDecksSection
            system={game}
            ownerId={ownerId}
            onSelect={onSelectDeck}
            onAddDeck={onAddDeck}
            selection={placeSelection}
            onToggle={togglePlace}
            onMenu={setPlaceMenu}
          />
        </View>
      ) : null}
      <View style={themed($placesHeader)}>
        <SectionHeader
          testID="my-cards-binders"
          collapsed={bindersCollapsed}
          onToggle={() => setBindersCollapsed(!bindersCollapsed)}
          label={translate("decks:collection.binders")}
          action={
            <SectionAddButton
              testID="collection-new-place"
              label={translate("decks:collection.newPlace")}
              onPress={() => openDialog({ kind: "name" })}
            />
          }
        />
        {bindersCollapsed ? null : binders.length === 0 ? (
          <Text
            testID="collection-binders-empty"
            size="sm"
            tone="dim"
            tx="decks:collection.noBinders"
            style={themed($emptyBinders)}
          />
        ) : (
          binders.map((binder) => placeRow(binder.id))
        )}
      </View>
    </>
  )
  const summary = isSearch
    ? searchSummary
    : view
      ? entriesSummary
      : tab === "buy"
        ? buySummary
        : placesSummary

  const systemOptions = isSearch
    ? COLLECTION_GAMES.map((id) => ({ id, label: collectionGameLabel(id) }))
    : [
        { id: "all", label: translate("decks:collection.allGames") },
        ...COLLECTION_GAMES.map((id) => ({ id, label: collectionGameLabel(id) })),
      ]
  const filterExtras = (
    <>
      {onGameChange ? (
        <View style={$filterSection}>
          <SelectField
            testID="collection-filter-system"
            label={translate("decks:shelf.system")}
            field="system"
            options={systemOptions}
            value={isSearch ? concreteGame : game}
            onSelect={(value) => {
              if (!isSearch && value === "all") {
                onGameChange("all")
                return
              }
              const next = COLLECTION_GAMES.find((id) => id === value)
              if (next) onGameChange(next)
            }}
          />
          {isAll && owned.places.some(({ game: id }) => systemDefinition(id)?.cardFilters) ? (
            <Text size="xs" tone="dim" tx="decks:collection.moreFilters" />
          ) : null}
        </View>
      ) : null}
      <View style={$filterSection}>
        <Text preset="sectionLabel" tx="decks:collection.sortByLabel" />
        {SORTS.map((option) => (
          <ChoiceButton
            key={option.id}
            text={translate(option.tx)}
            selected={option.id === sort}
            onPress={() => setSort(option.id)}
          />
        ))}
      </View>
    </>
  )

  const pageActions = (
    <View style={$tabActions}>
      {canReadCardText && view ? (
        <PressableIcon
          testID="collection-scan-button"
          icon="camera"
          size={22}
          color={theme.colors.tint}
          accessibilityRole="button"
          accessibilityLabel={
            openPlace
              ? translate("decks:collection.scanInto", { place: nameOf(openPlace.binderId) })
              : translate("decks:cardSearch.scanLabel")
          }
          containerStyle={$tabAction}
          onPress={() => scanInto(openPlace)}
        />
      ) : null}
      <ActionMenu
        testID="collection-actions-button"
        menuTestID="collection-actions-menu"
        accessibilityLabel={translate("decks:collection.actions")}
        actions={collectionActions()}
        style={$tabAction}
      >
        <Icon icon="more" size={22} color={theme.colors.tint} />
      </ActionMenu>
    </View>
  )
  const tabs =
    isSearch || view ? undefined : (
      <Tabs
        testID="collection-tabs"
        tabs={[
          { id: "places", label: translate("decks:collection.places") },
          {
            id: "buy",
            label: translate("decks:collection.toBuy"),
            count: toBuyCopies || undefined,
          },
        ]}
        selectedId={tab}
        onSelect={(id) => {
          setPlaceSelection(undefined)
          setToBuyCopiedAt(undefined)
          setMovedBought(undefined)
          setTab(id)
        }}
        trailing={pageActions}
      />
    )

  const systemActions: DeckAction[] = [
    {
      id: "system-all",
      label: translate("decks:collection.allGames"),
      selected: isAll,
      onPress: () => {
        if (!isAll) onGameChange?.("all")
      },
    },
    ...COLLECTION_GAMES.map((id) => ({
      id: `system-${id}`,
      label: collectionGameLabel(id),
      selected: !isAll && id === concreteGame,
      onPress: () => {
        if (game !== id) onGameChange?.(id)
      },
    })),
  ]

  const buying = !isSearch && tab === "buy" && !view
  const hideSearch = !isSearch && !view
  const layer: CardSearchCollection = {
    priceOrder: sort === "value" ? "desc" : sort === "valueLow" ? "asc" : undefined,
    headerTitle: isSearch ? undefined : onGameChange ? systemLabel : "",
    headerTitleActions: isSearch ? undefined : onGameChange ? systemActions : [],
    ownedOnlySearch: isAll,
    hideGameFilters: isAll,
    filterExtras,
    filtersOpen,
    onFiltersOpen,
    filtersHost,
    extraFilterCount: Number(sort !== "value"),
    onClearFilters: () => setSort("value"),
    tabs,
    summary,
    hideSearch,
    owned: hideSearch ? undefined : owned,
    // why: Search hides owned rows until a search or filter matches them; drill-ins show every owned row right away.
    entriesOnSearch: isSearch,
    onBuy: (card, printing) => addPrintingToBuy(concreteGame, card, printing),
    toBuyCount: (card, printing) => printingCount(concreteGame, card, printing),
    rowState: buying ? toBuyRevision : selection,
    renderEntry: ({ entry, retailCents, otherCents }) => {
      const entryGame = COLLECTION_GAMES.find((id) => id === entry.game)
      const placeLabel = openPlace
        ? isAll && entryGame
          ? collectionGameLabel(entryGame)
          : undefined
        : joinParts([
            isAll && entryGame ? collectionGameLabel(entryGame) : "",
            nameOf(entry.binderId),
          ])
      return (
        <CollectionEntryRow
          entry={entry}
          retailCents={retailCents * entry.quantity}
          otherCents={otherCents}
          place={placeLabel || undefined}
          selected={selection ? selection.has(entry.id) : undefined}
          onPress={() => {
            if (!selection) return setOpenEntry({ copy: entry, sheet: "card" })
            const next = new Map(selection)
            if (!next.delete(entry.id)) next.set(entry.id, entry.quantity)
            setSelection(next)
          }}
          onLongPress={
            isSearch || selection
              ? undefined
              : ({ nativeEvent }) =>
                  setCardMenu({ entry, x: nativeEvent.pageX, y: nativeEvent.pageY })
          }
        />
      )
    },
    catalogDetail: (card) => {
      const printing = resolveCardPrinting(concreteGame, searchPrintingRef(card)).printing
      if (!printing) return undefined
      const { retailCents, otherCents } = lookupPrintingPrice(
        concreteGame,
        printing.printingId,
        preferredFinish(printing),
        "NM",
      )
      const setAndNumber = [
        printing.setCode.toUpperCase(),
        printing.collectorNumber ? `#${printing.collectorNumber}` : "",
      ]
      if (retailCents && !otherCents)
        return joinParts([...setAndNumber, formatCurrency(retailCents, "USD")])
      return (
        <UnpricedDetail
          size="meta"
          game={concreteGame}
          printingId={printing.printingId}
          finish={preferredFinish(printing)}
          countedCents={retailCents}
          detail={joinParts(setAndNumber)}
        />
      )
    },
    catalogAction: (card) => (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={translate("decks:collection.addCard", { card: card.name })}
        style={themed($addButton)}
        onPress={() => addFromCatalog(card)}
      >
        <Icon icon="plus" size={20} color={theme.colors.tint} />
      </TouchableOpacity>
    ),
  }

  return (
    <View style={$flex1}>
      <WhenTabActive>
        {scanning ? null : <CollectionClaimPrompt />}
        {placeSelection ? <CloseOnBack onClose={() => setPlaceSelection(undefined)} /> : null}
        {selection ? <CloseOnBack onClose={() => setSelection(undefined)} /> : null}
      </WhenTabActive>
      <CardSearch
        game={concreteGame}
        format={activeFormat}
        initialQuery={initialQuery}
        presentation="screen"
        back={back}
        headerUtility={view ? pageActions : headerUtility}
        collection={layer}
        onGameChange={onGameChange}
        onClose={back.onPress}
      />

      {selection ? (
        <View style={themed([$selectionBar, $selectionBarRow])}>
          <Button
            testID="collection-move-selected"
            preset="primary"
            style={$flex1}
            text={translate("decks:collection.moveSelected", { count: selectedCopies })}
            disabled={selection.size === 0}
            onPress={() => openMove(selectedEntries())}
          />
          <Button
            testID="collection-remove-selected"
            preset="destructive"
            style={$flex1}
            tx="decks:collection.removeCards"
            disabled={selection.size === 0}
            onPress={() => confirmRemove(selectedEntries())}
          />
        </View>
      ) : null}

      {placeSelection ? (
        <View style={themed([$selectionBar, $selectionBarRow])}>
          <Button
            testID="places-select-cancel"
            tx="common:cancel"
            style={$flex1}
            onPress={() => setPlaceSelection(undefined)}
          />
          <Button
            testID="places-delete-selected"
            preset="destructive"
            style={$flex1}
            text={translate("decks:collection.deleteSelected", { count: placeSelection.size })}
            disabled={placeSelection.size === 0}
            onPress={() => setDeleting({ items: [...placeSelection.values()] })}
          />
        </View>
      ) : null}

      <PressMenu
        menu={
          placeMenu && {
            testID: "place-menu",
            title: placeMenu.item.name,
            x: placeMenu.x,
            y: placeMenu.y,
            onClose: () => setPlaceMenu(undefined),
            actions: [
              ...placeMenu.actions,
              {
                id: "select",
                label: translate("decks:collection.select"),
                onPress: () => togglePlace(placeMenu.item),
              },
              {
                id: "delete",
                label: translate("common:delete"),
                destructive: true,
                onPress: () => setDeleting({ items: [placeMenu.item] }),
              },
            ],
          }
        }
      />
      <PressMenu
        menu={
          cardMenu && {
            testID: "card-menu",
            title: cardMenu.entry.name,
            x: cardMenu.x,
            y: cardMenu.y,
            onClose: () => setCardMenu(undefined),
            actions: [
              {
                id: "move",
                label: translate("decks:collection.move"),
                onPress: () => openMove([cardMenu.entry]),
              },
              {
                id: "select",
                label: translate("decks:collection.select"),
                onPress: () =>
                  setSelection(new Map([[cardMenu.entry.id, cardMenu.entry.quantity]])),
              },
              {
                id: "remove",
                label: translate("decks:collection.removeCards"),
                destructive: true,
                onPress: () => confirmRemove([cardMenu.entry]),
              },
            ],
          }
        }
      />
      {removing ? (
        <ConfirmDialog
          visible
          destructive
          title={translate("decks:collection.removeCardsTitle", { count: removing.copies })}
          message={translate("decks:collection.removeCardsBody")}
          confirmText={translate("decks:collection.removeCards")}
          confirmTestID="collection-confirm-remove"
          backdropAccessibilityLabel={translate("common:cancel")}
          onClose={() => setRemoving(undefined)}
          onConfirm={() => {
            removeCollectionEntries(removing.ids)
            setRemoving(undefined)
            setSelection(undefined)
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          visible
          destructive
          busy={deleting.busy}
          title={
            deleting.items.length === 1
              ? translate("decks:collection.deleteItemTitle", { name: deleting.items[0].name })
              : translate("decks:collection.deleteItemsTitle", { count: deleting.items.length })
          }
          message={translate("decks:collection.deleteItemsBody")}
          notice={deleting.error ? <AlertNote text={deleting.error} /> : undefined}
          confirmText={translate("common:delete")}
          confirmTestID="places-confirm-delete"
          backdropAccessibilityLabel={translate("common:cancel")}
          onClose={() => setDeleting(undefined)}
          onConfirm={() => void deletePlaces(deleting.items)}
        />
      ) : null}

      <DeckActionsSheet
        testID="collection-menu"
        visible={menu !== undefined}
        actions={
          menu?.kind === "move"
            ? moveActions(menu)
            : menu?.kind === "tradeGame"
              ? tradeGameActions()
              : menu?.kind === "importExportGame"
                ? importExportGameActions()
                : menu?.kind === "pullListGame"
                  ? pullListGameActions()
                  : []
        }
        onClose={() => closeMenu()}
        onDismissed={() => {
          const then = afterSheet.current
          afterSheet.current = undefined
          then?.()
        }}
      />

      {dialog?.kind === "name" ? (
        <DialogCard
          visible
          onClose={() => setDialog(undefined)}
          backdropAccessibilityLabel={translate("common:close")}
        >
          <Text
            preset="subheading"
            tx={dialog.binder ? "decks:collection.renamePlace" : "decks:collection.newPlace"}
          />
          <TextField
            testID="place-name-input"
            value={placeName}
            onChangeText={setPlaceName}
            placeholderTx="decks:collection.placeNamePlaceholder"
          />
          <Button
            testID="place-name-submit"
            preset="primary"
            tx={dialog.binder ? "common:save" : "decks:collection.createBinder"}
            disabled={!placeName.trim()}
            onPress={() => {
              setDialog(undefined)
              if (dialog.binder) {
                renameBinder(dialog.binder.id, placeName)
                return
              }
              const created = createBinder({
                kind: "binder",
                name: placeName,
                ...(isAll ? {} : { game: concreteGame }),
              })
              if (dialog.moveIds) moveTo(dialog.moveIds, created.id)
              else onOpenCards?.({ kind: "place", binderId: created.id })
            }}
          />
        </DialogCard>
      ) : null}

      {dialog?.kind === "importExport" ? (
        <DialogCard
          visible
          onClose={() => setDialog(undefined)}
          backdropAccessibilityLabel={translate("common:close")}
        >
          <View style={$dialogHeader}>
            <Text preset="subheading" tx="decks:collection.importTitle" />
            <PressableIcon
              testID="collection-import-close"
              icon="x"
              size={24}
              accessibilityRole="button"
              accessibilityLabel={translate("common:close")}
              onPress={() => setDialog(undefined)}
            />
          </View>
          <ScrollView
            style={$dialogScroll}
            contentContainerStyle={themed($dialogScrollContent)}
            keyboardShouldPersistTaps="handled"
          >
            <TextField
              testID="collection-import-input"
              value={importText}
              onChangeText={setImportText}
              placeholderTx="decks:collection.importPlaceholder"
              multiline
              style={$multiline}
            />
            {savedHereOnly && Platform.OS !== "web" ? <SyncLimitNote /> : null}
            {importMessage ? <Text size="xs" style={themed($tint)} text={importMessage} /> : null}
            <View style={themed($dialogButtons)}>
              <Button
                testID="collection-import-submit"
                preset="primary"
                tx="decks:collection.importAction"
                disabled={!importText.trim()}
                onPress={() => {
                  const { imported, skipped } = importCollectionText(
                    importText,
                    dialog.game,
                    openPlace?.binderId,
                  )
                  setImportText("")
                  setImportMessage(
                    translate("decks:collection.importedSummary", { imported, skipped }),
                  )
                }}
              />
              <Button
                testID="collection-export-copy"
                tx="decks:collection.exportCopy"
                onPress={() => {
                  const scopedEntries = exportEntries(dialog.game)
                  void Clipboard.setStringAsync(exportCollectionCsv(scopedEntries)).then(() =>
                    setImportMessage(translate("decks:collection.exportCopied")),
                  )
                }}
              />
              <Button
                testID="collection-export-list-copy"
                tx="decks:collection.copyList"
                onPress={() => {
                  const scopedEntries = exportEntries(dialog.game)
                  void Clipboard.setStringAsync(exportCollectionText(scopedEntries)).then(
                    (copied) => {
                      if (copied) setImportMessage(translate("account:settings.copied"))
                    },
                    () => {},
                  )
                }}
              />
            </View>
          </ScrollView>
        </DialogCard>
      ) : null}

      <CopySheets
        open={openEntry}
        onOpen={setOpenEntry}
        onSave={(entry, { printing, finish, condition }) =>
          updateCollectionEntry(entry.id, {
            cardId: printing.cardId,
            printingId: printing.printingId,
            setCode: printing.setCode,
            collectorNumber: printing.collectorNumber,
            finish,
            condition,
            imageUrl: printing.imageUrl,
            smallImageUrl: printing.smallImageUrl,
          })
        }
        onDismissed={() => {
          const then = afterSheet.current
          afterSheet.current = undefined
          then?.()
        }}
      >
        {(entry) => {
          const copies = listCollectionEntries({ game: entry.game, cardId: entry.cardId })
          return (
            <View>
              <SectionHeader
                label={translate("decks:collection.where")}
                count={copies.reduce((sum, copy) => sum + copy.quantity, 0)}
              />
              {copies.map((copy) => (
                <View key={copy.id} style={themed($whereRow)}>
                  <View style={$flex1}>
                    <Text size="sm" numberOfLines={1} text={nameOf(copy.binderId)} />
                    <Text size="meta" tone="dim" numberOfLines={1} text={entryDetail(copy, 0)} />
                  </View>
                  <TrailingNumber size="sm" value={copy.quantity} />
                  <TextAction
                    testID={`collection-where-move-${copy.id}`}
                    tx="decks:collection.move"
                    onPress={() => {
                      afterSheet.current = () => openMove([copy])
                      setOpenEntry(undefined)
                    }}
                  />
                </View>
              ))}
            </View>
          )
        }}
      </CopySheets>

      <TradeCalculatorModal
        visible={tradeOpen}
        game={tradeGame}
        onClose={() => setTradeOpen(false)}
      />
      {checkoutGame && toBuyCheckoutItems.length > 0 ? (
        <StoreCheckoutSheet
          visible={buyCheckoutOpen}
          game={checkoutGame}
          items={toBuyCheckoutItems}
          picks={buyPicks}
          onPicksChange={setBuyPicks}
          titleTx="decks:collection.buyCards"
          showAddToBuy={false}
          changeCardLabel={(card) => translate("decks:cardSearch.showCard", { card: card.name })}
          onChangeCard={(card) => {
            const found = card.printingId
              ? toBuyRemaining.find(
                  (item) => item.game === checkoutGame && item.entry.printingId === card.printingId,
                )
              : toBuyRemaining.find(
                  (item) => item.game === checkoutGame && item.entry.name === card.name,
                )
            if (found) setBuyFocus(found)
          }}
          onClose={() => setBuyCheckoutOpen(false)}
        />
      ) : null}
      <DialogCard
        visible={scanUnavailableOpen}
        onClose={() => setScanUnavailableOpen(false)}
        backdropAccessibilityLabel={translate("common:close")}
      >
        <View testID="collection-scan-unavailable-dialog" style={themed($dialogButtons)}>
          <Text preset="subheading" tx="decks:collection.scanUnavailableTitle" />
          <Text
            size="sm"
            tone="dim"
            text={translate("decks:collection.scanUnavailableBody", { game: systemLabel })}
          />
          <Button
            testID="collection-scan-unavailable-close"
            preset="primary"
            tx="common:close"
            onPress={() => setScanUnavailableOpen(false)}
          />
        </View>
      </DialogCard>
      {shownBuyFocus ? (
        <CardFocusDialog
          key={`${shownBuyFocus.game}:${shownBuyFocus.entry.id}`}
          card={{
            game: shownBuyFocus.game,
            cardId: shownBuyFocus.entry.cardId ?? shownBuyFocus.entry.printingId,
            printingId: shownBuyFocus.entry.printingId,
            setCode: shownBuyFocus.entry.setCode,
            collectorNumber: shownBuyFocus.entry.collectorNumber,
            name: shownBuyFocus.entry.name,
            imageUrl: buyFocusPrinting?.imageUrl,
            smallImageUrl: buyFocusPrinting?.smallImageUrl,
            quantity: 0,
            boardLabel: translate("decks:collection.toBuy"),
          }}
          details={buyFocusDetails.details}
          detailsError={buyFocusDetails.detailsError}
          detailsRetryAfterMs={buyFocusDetails.detailsRetryAfterMs}
          onRetryDetails={buyFocusDetails.retryDetails}
          visible={buyFocusSheet.visible}
          onClose={() => setBuyFocus(undefined)}
          onDismissed={buyFocusSheet.onDismissed}
          showQuantity={false}
          format={playSystemFormat(shownBuyFocus.game)}
          pricing="dim"
          onBuy={(printing) => addPrintingToBuy(shownBuyFocus.game, shownBuyFocus.entry, printing)}
          toBuyCount={(printing) =>
            printingCount(shownBuyFocus.game, shownBuyFocus.entry, printing)
          }
        />
      ) : null}
      <DialogCard
        visible={conditionFocus !== undefined}
        onClose={() => setConditionFocus(undefined)}
      >
        {conditionFocus ? (
          <View testID="collection-to-buy-condition-dialog" style={themed($dialogButtons)}>
            <Text preset="subheading" tx="decks:collection.conditionLabel" />
            <Text size="sm" tone="dim" numberOfLines={1} text={conditionFocus.entry.name} />
            <View style={themed($conditionGrid)}>
              <ChoiceButton
                testID="collection-to-buy-condition-option-any"
                compact
                tx="decks:collection.anyCondition"
                selected={conditionFocus.entry.condition === undefined}
                onPress={() => pickToBuyCondition(conditionFocus, undefined)}
              />
              {(["NM", "LP", "MP", "HP", "DMG"] as const).map((option) => (
                <ChoiceButton
                  key={option}
                  testID={`collection-to-buy-condition-option-${option}`}
                  compact
                  tx={`decks:cardScan.condition.${option}`}
                  selected={conditionFocus.entry.condition === option}
                  onPress={() => pickToBuyCondition(conditionFocus, option)}
                />
              ))}
            </View>
          </View>
        ) : null}
      </DialogCard>
    </View>
  )
}

function toBuyRowPrice(entry: ToBuyEntry) {
  const price = toBuyPrice(entry)
  return price && { ...price, cents: price.cents * entry.quantity }
}

function ToBuyRow({
  entry,
  gameLabel,
  onToggle,
  onChangeQuantity,
  onEditCondition,
  onShow,
}: {
  entry: ToBuyEntry
  gameLabel?: string
  onToggle: () => void
  onChangeQuantity: (delta: number) => void
  onEditCondition: () => void
  onShow: () => void
}) {
  const { themed, theme } = useAppTheme()
  const detail = joinParts([
    gameLabel ?? "",
    entry.setCode ? entry.setCode.toUpperCase() : "",
    entry.collectorNumber ? `#${entry.collectorNumber}` : "",
  ])
  const price = toBuyRowPrice(entry)
  const conditionLabel = entry.condition
    ? translate(`decks:cardScan.condition.${entry.condition}`)
    : translate("decks:collection.anyCondition")
  return (
    <View style={themed($toBuyRow)}>
      <Pressable
        testID={`collection-to-buy-check-${entry.id}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: entry.done }}
        accessibilityLabel={translate("decks:collection.markBought", { card: entry.name })}
        style={[themed($toBuyCheck), entry.done ? themed($toBuyCheckDone) : undefined]}
        onPress={onToggle}
      >
        {entry.done ? <Icon icon="check" size={14} color={theme.colors.background} /> : null}
      </Pressable>
      <View style={$toBuyInfo}>
        <Pressable
          style={$toBuyNameButton}
          accessibilityRole="button"
          accessibilityLabel={translate("decks:cardSearch.showCard", { card: entry.name })}
          onPress={onShow}
        >
          <Text
            size="sm"
            weight="medium"
            numberOfLines={1}
            style={entry.done ? themed($dimText) : undefined}
            text={entry.name}
          />
        </Pressable>
        <View style={themed($toBuyMetaRow)}>
          {detail ? (
            <Text size="xs" tone="dim" numberOfLines={1} style={$shrinkText} text={detail} />
          ) : null}
          <TouchableOpacity
            testID={`collection-to-buy-condition-${entry.id}`}
            accessibilityRole="button"
            accessibilityLabel={translate("decks:collection.chooseToBuyCondition", {
              card: entry.name,
            })}
            hitSlop={{ top: 2, bottom: 8, left: 6, right: 6 }}
            style={[
              themed($toBuyConditionPill),
              entry.condition ? themed($toBuyConditionPillActive) : undefined,
            ]}
            onPress={onEditCondition}
          >
            <Text
              size="xxs"
              weight={entry.condition ? "semiBold" : "medium"}
              tone={entry.condition ? undefined : "dim"}
              text={conditionLabel}
            />
          </TouchableOpacity>
        </View>
      </View>
      <PressableIcon
        testID={`collection-to-buy-minus-${entry.id}`}
        icon="minus"
        size={18}
        color={theme.colors.text}
        accessibilityRole="button"
        accessibilityLabel={
          entry.quantity === 1
            ? translate("decks:collection.removeFromToBuy", { card: entry.name })
            : translate("decks:cardRow.decrease", { card: entry.name })
        }
        onPress={() => onChangeQuantity(-1)}
      />
      <Text
        testID={`collection-to-buy-quantity-${entry.id}`}
        size="sm"
        weight="semiBold"
        text={formatCopies(entry.quantity)}
      />
      <PressableIcon
        testID={`collection-to-buy-plus-${entry.id}`}
        icon="plus"
        size={18}
        color={theme.colors.text}
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardRow.increase", { card: entry.name })}
        onPress={() => onChangeQuantity(1)}
      />
      {price && cardPriceText(price) ? (
        <PriceText
          testID={`collection-to-buy-price-${entry.id}`}
          stacked
          size={price.store ? "xs" : "sm"}
          tone={entry.done ? "dim" : undefined}
          style={entry.done && themed($dimText)}
          price={price}
        />
      ) : null}
    </View>
  )
}

function PlaceRow({
  name,
  detail,
  cards,
  value,
  showValue = true,
  selected,
  disabled,
  onPress,
  onLongPress,
  testID,
}: {
  name: string
  detail?: string
  cards: number
  value: string
  showValue?: boolean
  selected?: boolean
  disabled?: boolean
  onPress: () => void
  onLongPress?: TouchableOpacityProps["onLongPress"]
  testID: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole={selected === undefined ? "button" : "checkbox"}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      style={[themed($placeRow), disabled && $dimmed]}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Text weight="medium" numberOfLines={2} style={$flex1} text={name} />
      <TrailingNumber size="sm" value={cards} style={$placeCards} />
      {showValue ? <TrailingNumber size="sm" value={value} style={$placeValue} /> : null}
      {selected === undefined ? (
        <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
      ) : (
        <SelectBox selected={selected} />
      )}
      {detail ? <Text size="meta" tone="dim" style={$placeDetail} text={detail} /> : null}
    </TouchableOpacity>
  )
}

const $flex1: ViewStyle = { flex: 1 }
const $summary: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
})
const $dialogHeader: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
}
const $placesHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginTop: spacing.md })
const $emptyBinders: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingVertical: spacing.sm })
const $tabActions: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $tabAction: ViewStyle = {
  width: 44,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
}
// why: the Search landing is empty by design, so the hint fills it in without a section of its own.
const $catalogLanding: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.sm,
  paddingTop: spacing.xxl,
})
const $filterSection: ViewStyle = { gap: 8 }
const $dimText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $toBuyRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
})
const $toBuyCheck: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 24,
  height: 24,
  borderRadius: radius.xs,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $toBuyCheckDone: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.tint,
  borderColor: colors.tint,
})
const $toBuyInfo: ViewStyle = { flex: 1, minWidth: 0, gap: 4 }
const $toBuyNameButton: ViewStyle = { paddingVertical: 2 }
const $shrinkText: TextStyle = { flexShrink: 1 }
const $toBuyMetaRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $toBuyConditionPill: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  flexShrink: 0,
  minHeight: 24,
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
  paddingVertical: 1,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.border,
})
const $toBuyConditionPillActive: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.surface,
  borderColor: colors.tint,
})
const $conditionGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $placeRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 52,
  paddingVertical: spacing.xs,
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  alignContent: "center",
  columnGap: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $dimmed: ViewStyle = { opacity: 0.4 }
const $placeDetail: TextStyle = { width: "100%" }
const $placeCards: TextStyle = { width: "auto", minWidth: NUMBER_LANE_WIDTH }
const $placeValue: TextStyle = { width: "auto", minWidth: 80 }
const $whereRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $selectionBar: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  padding: spacing.sm,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
  backgroundColor: colors.background,
})
const $selectionBarRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $addButton: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  minWidth: 40,
  height: 40,
  paddingHorizontal: spacing.xxs,
  alignItems: "center",
  justifyContent: "center",
  borderWidth: 1,
  borderColor: colors.separator,
  borderRadius: radius.sm,
})
const $tint: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.tint })
const $dialogScroll: ViewStyle = { flexGrow: 0, flexShrink: 1 }
const $dialogScrollContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
const $multiline: ViewStyle = { minHeight: 100 }
const $dialogButtons: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $toBuyPullListBanner: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  alignItems: "flex-start",
})
