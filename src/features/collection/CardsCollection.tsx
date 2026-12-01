import { useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"
import * as Clipboard from "expo-clipboard"
import { useMMKVString } from "react-native-mmkv"

import { Button } from "@/components/Button"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { DialogCard } from "@/components/DialogCard"
import { HeaderIcon } from "@/components/Header"
import { Icon } from "@/components/Icon"
import { SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { CardScanner, type ScannedPrintingPayload } from "@/features/decks/CardScanner"
import {
  CardSearch,
  type CardSearchCollection,
  type SearchCard,
} from "@/features/decks/CardSearchScreen"
import { useCardNameIndex } from "@/features/decks/useCardNameIndex"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { playSystemShortLabel, type PlaySystemId } from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import type { BackAction } from "@/features/game/useBackToBoard"
import { formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { storage } from "@/utils/storage"

import {
  lookupPrintingPrice,
  normalizePrintingName,
  useCatalogSync,
  valueCollectionEntries,
} from "./catalogSync"
import { CollectionEntryRow, entryDetail } from "./CollectionEntryRow"
import { exportCollectionCsv, importCollectionText } from "./collectionImportExport"
import {
  addCollectionCard,
  createBinder,
  deleteBinderKeepingCards,
  getCollectionEntry,
  listBinders,
  listCollectionEntries,
  moveCollectionEntries,
  renameBinder,
  updateCollectionEntry,
  useCollectionRevision,
  valuedCollection,
  type StoredBinder,
  type StoredCollectionEntry,
} from "./collectionStore"
import { PrintingPickerSheet } from "./PrintingPickerSheet"
import { TradeCalculatorModal } from "./TradeCalculatorModal"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

type SortMode = "value" | "valueLow" | "name" | "recent"
const SORTS = [
  { id: "value", tx: "decks:collection.sortValue" },
  { id: "valueLow", tx: "decks:collection.sortValueLow" },
  { id: "name", tx: "decks:collection.sortName" },
  { id: "recent", tx: "decks:collection.sortRecent" },
] as const satisfies readonly { id: SortMode; tx: string }[]

const SCAN_INTO_KEY = "scryve.collection.scanInto.v1"

type Opened = { kind: "all" } | { kind: "place"; binderId: string | undefined }
type Menu =
  | { kind: "sort" }
  | { kind: "game" }
  | { kind: "actions"; openFilters?: () => void }
  | { kind: "move"; ids: readonly string[] }
type Dialog =
  { kind: "name"; binder?: StoredBinder; moveIds?: readonly string[] } | { kind: "importExport" }

export function CardsCollection({
  game,
  format,
  back,
  onGameChange,
  onOpenRules,
  scan,
}: {
  game: PlaySystemId
  format: string
  back: BackAction
  onGameChange: (game: PlaySystemId) => void
  onOpenRules?: (options?: { query?: string; rule?: string }) => void
  /** why: the board search's Scan a card opens the collection straight into the scanner. */
  scan?: boolean
}) {
  const { themed, theme } = useAppTheme()
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const liveRevision = useCollectionRevision()
  const sync = useCatalogSync(game, true)

  const [view, setView] = useState<Opened>()
  const [selection, setSelection] = useState<ReadonlySet<string>>()
  const [sort, setSort] = useState<SortMode>("value")
  const [menu, setMenu] = useState<Menu>()
  const afterSheet = useRef<() => void>(undefined)
  const [dialog, setDialog] = useState<Dialog>()
  const [placeName, setPlaceName] = useState("")
  const [importText, setImportText] = useState("")
  const [importMessage, setImportMessage] = useState<string>()
  const [tradeOpen, setTradeOpen] = useState(false)
  const [scanning, setScanning] = useState(Boolean(scan))
  const [savedInto, setSavedInto] = useMMKVString(SCAN_INTO_KEY, storage)
  const scanEntryIdByScanId = useRef(new Map<number, string>())
  const [editingEntry, setEditingEntry] = useState<StoredCollectionEntry>()

  // why: the list stays mounted under the scanner; following each scan's revision re-listed and re-valued the whole collection behind it.
  const [listRevision, setListRevision] = useState(liveRevision)
  if (!scanning && listRevision !== liveRevision) setListRevision(liveRevision)
  const revision = scanning ? listRevision : liveRevision

  const nameIndex = useCardNameIndex(game, deviceId, scanning)

  const places = useMemo(() => {
    void revision
    const here = (kind: "binder" | "deck") =>
      listBinders(kind)
        .filter((binder) => !binder.game || binder.game === game)
        .sort((a, b) => a.createdAt - b.createdAt)
    return [...here("binder"), ...here("deck")]
  }, [revision, game])
  const nameOf = (binderId: string | undefined) =>
    places.find((binder) => binder.id === binderId)?.name ?? translate("decks:collection.unsorted")
  const isDeck = (binderId: string | undefined) =>
    places.some((binder) => binder.id === binderId && binder.kind === "deck")
  const openPlace = view?.kind === "place" ? view : undefined
  const openBinder = places.find((binder) => binder.id === openPlace?.binderId)
  const into = places.find((binder) => binder.id === savedInto)

  const allValued = useMemo(() => {
    void revision
    void sync.version
    return valuedCollection(game)
  }, [revision, sync.version, game])

  const placeTotals = useMemo(() => {
    const totals = new Map<string | undefined, { cards: number; retailCents: number }>()
    for (const { entry, retailCents } of allValued) {
      const total = totals.get(entry.binderId) ?? { cards: 0, retailCents: 0 }
      total.cards += entry.quantity
      total.retailCents += retailCents * entry.quantity
      totals.set(entry.binderId, total)
    }
    return totals
  }, [allValued])

  const entries = useMemo(() => {
    const items = openPlace
      ? allValued.filter(({ entry }) => entry.binderId === openPlace.binderId)
      : [...allValued]
    if (sort === "name") return items.sort((a, b) => a.entry.name.localeCompare(b.entry.name))
    if (sort === "recent") return items.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt)
    // why: a card without a price isn't the cheapest, so it goes last.
    if (sort === "valueLow")
      return items.sort(
        (a, b) =>
          Number(!a.retailCents) - Number(!b.retailCents) ||
          a.retailCents * a.entry.quantity - b.retailCents * b.entry.quantity ||
          a.entry.name.localeCompare(b.entry.name),
      )
    return items.sort(
      (a, b) =>
        b.retailCents * b.entry.quantity - a.retailCents * a.entry.quantity ||
        a.entry.name.localeCompare(b.entry.name),
    )
  }, [allValued, openPlace, sort])

  const totals = useMemo(() => {
    let cards = 0
    let retailCents = 0
    let buylistCents = 0
    for (const item of entries) {
      cards += item.entry.quantity
      retailCents += item.retailCents * item.entry.quantity
      buylistCents += item.buylistCents * item.entry.quantity
    }
    return { cards, retailCents, buylistCents }
  }, [entries])

  const scannedTotalCents = useMemo(() => {
    if (!scanning) return undefined
    void liveRevision
    void sync.version
    // why: each scan is one copy, though its entry may hold copies owned before this scan.
    const scanned = [...scanEntryIdByScanId.current.values()].flatMap((id) => {
      const entry = getCollectionEntry(id)
      return entry ? [{ ...entry, quantity: 1 }] : []
    })
    return valueCollectionEntries(game, scanned).totals.retailCents
  }, [scanning, liveRevision, sync.version, game])

  function openView(next: Opened | undefined) {
    setSelection(undefined)
    setView(next)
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

  function startScanning() {
    if (openPlace) setSavedInto(openPlace.binderId)
    setScanning(true)
  }

  function finishScanning() {
    scanEntryIdByScanId.current.clear()
    setScanning(false)
  }

  function scanIntoPlace(scan: ScannedPrintingPayload) {
    const printing = scan.printingId
      ? catalogDb.getPrinting(game, scan.printingId)
      : catalogDb.findPrintingsByName(game, normalizePrintingName(scan.name))[0]
    const saved = addCollectionCard({
      game,
      cardId: printing?.cardId ?? scan.cardId ?? `name:${normalizePrintingName(scan.name)}`,
      printingId:
        printing?.printingId ?? scan.printingId ?? `scan:${normalizePrintingName(scan.name)}`,
      name: printing?.name ?? scan.name,
      setCode: printing?.setCode ?? scan.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? scan.collectorNumber ?? "",
      finish: scan.finish,
      condition: scan.condition,
      language: scan.language,
      binderId: into?.id,
      imageUrl: printing?.imageUrl ?? scan.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? scan.imageUrl,
    })
    scanEntryIdByScanId.current.set(scan.id, saved.id)
  }

  function updateScannedPrinting(
    scanId: number,
    update: {
      name: string
      printingId: string
      setCode: string
      collectorNumber: string
      finish: CardFinish
      condition: CardCondition
      language?: string
      imageUrl?: string
      smallImageUrl?: string
    },
  ) {
    const entryId = scanEntryIdByScanId.current.get(scanId)
    const current = entryId ? getCollectionEntry(entryId) : undefined
    if (!current) return false
    const printing = catalogDb.getPrinting(game, update.printingId)
    const nextCardId = printing?.cardId ?? current.cardId
    let nextId: string | undefined
    localCardDb.transaction(() => {
      if (current.quantity > 1) {
        updateCollectionEntry(current.id, { quantity: current.quantity - 1 })
        const split = addCollectionCard({
          game,
          cardId: nextCardId,
          printingId: update.printingId,
          name: printing?.name ?? update.name,
          setCode: update.setCode,
          collectorNumber: update.collectorNumber,
          finish: update.finish,
          condition: update.condition,
          language: update.language ?? current.language,
          quantity: 1,
          binderId: current.binderId,
          imageUrl: update.imageUrl ?? printing?.imageUrl ?? current.imageUrl,
          smallImageUrl: update.smallImageUrl ?? printing?.smallImageUrl ?? current.smallImageUrl,
        })
        nextId = split.id
      } else {
        const updated = updateCollectionEntry(current.id, {
          cardId: nextCardId,
          printingId: update.printingId,
          setCode: update.setCode,
          collectorNumber: update.collectorNumber,
          finish: update.finish,
          condition: update.condition,
          ...(update.language ? { language: update.language } : {}),
          imageUrl: update.imageUrl ?? printing?.imageUrl ?? current.imageUrl,
          smallImageUrl: update.smallImageUrl ?? printing?.smallImageUrl ?? current.smallImageUrl,
        })
        nextId = updated?.id
      }
    })
    if (nextId) scanEntryIdByScanId.current.set(scanId, nextId)
    return Boolean(nextId)
  }

  function catalogPrinting(card: SearchCard) {
    const printingId = "scryfallId" in card ? card.scryfallId : card.printingId
    return (
      (printingId ? catalogDb.getPrinting(game, printingId) : undefined) ??
      catalogDb.findPrintingsByName(game, normalizePrintingName(card.name))[0]
    )
  }

  function addFromCatalog(card: SearchCard) {
    const printing = catalogPrinting(card)
    const key = normalizePrintingName(card.name)
    addCollectionCard({
      game,
      cardId: printing?.cardId ?? ("oracleId" in card ? card.oracleId : card.cardId),
      printingId:
        printing?.printingId ??
        ("scryfallId" in card ? card.scryfallId : card.printingId) ??
        `name:${key}`,
      name: printing?.name ?? card.name,
      setCode: printing?.setCode ?? card.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? card.collectorNumber ?? "",
      binderId: openPlace?.binderId,
      imageUrl: printing?.imageUrl ?? card.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? card.smallImageUrl,
    })
  }

  function moveTo(ids: readonly string[], binderId: string | undefined) {
    moveCollectionEntries(ids, binderId)
    setSelection(undefined)
  }

  function placeActions(id: string, pick: (binderId: string | undefined) => void): DeckAction[] {
    return [undefined, ...places.map((binder) => binder.id)].map((binderId) => ({
      id: `${id}-${binderId ?? "unsorted"}`,
      label: nameOf(binderId),
      detail: translate("decks:cardCount", { count: placeTotals.get(binderId)?.cards ?? 0 }),
      section: isDeck(binderId) ? translate("decks:collection.builtDecks") : undefined,
      onPress: () => pick(binderId),
    }))
  }

  const sortLabel = translate(SORTS.find((option) => option.id === sort)?.tx ?? SORTS[0].tx)
  const sortActions: DeckAction[] = SORTS.map((option) => ({
    id: `sort-${option.id}`,
    label: translate(option.tx),
    selected: option.id === sort,
    onPress: () => {
      setSort(option.id)
      closeMenu()
    },
  }))
  const gameActions: DeckAction[] = VISIBLE_SYSTEM_IDS.map((id) => ({
    id: `game-${id}`,
    label: playSystemShortLabel(id),
    selected: id === game,
    onPress: () => closeMenu(() => onGameChange(id)),
  }))
  const collectionActions = (openFilters?: () => void): DeckAction[] => [
    ...(view
      ? []
      : [
          {
            id: "game",
            label: translate("decks:shelf.system"),
            detail: playSystemShortLabel(game),
            onPress: () => closeMenu(() => setMenu({ kind: "game" })),
          },
        ]),
    ...(openFilters
      ? [
          {
            id: "filters",
            label: translate("decks:filters.label"),
            onPress: () => closeMenu(openFilters),
          },
        ]
      : []),
    {
      id: "import-export",
      label: translate("decks:collection.importExport"),
      onPress: () => closeMenu(() => openDialog({ kind: "importExport" })),
    },
    {
      id: "trade",
      label: translate("decks:collection.trade"),
      onPress: () => closeMenu(() => setTradeOpen(true)),
    },
    ...(openBinder
      ? [
          ...(openBinder.kind === "deck"
            ? []
            : [
                {
                  id: "rename-place",
                  label: translate("decks:collection.renamePlace"),
                  onPress: () => closeMenu(() => openDialog({ kind: "name", binder: openBinder })),
                },
              ]),
          {
            id: "delete-place",
            label: translate("decks:collection.deletePlace"),
            detail: translate("decks:collection.deletePlaceDetail"),
            destructive: true,
            onPress: () =>
              closeMenu(() => {
                deleteBinderKeepingCards(openBinder.id)
                openView(undefined)
              }),
          },
        ]
      : []),
  ]
  const moveActions = (ids: readonly string[]): DeckAction[] => [
    ...placeActions("move", (binderId) => closeMenu(() => moveTo(ids, binderId))),
    {
      id: "move-new",
      label: translate("decks:collection.newPlace"),
      onPress: () => closeMenu(() => openDialog({ kind: "name", moveIds: ids })),
    },
  ]

  const placeRow = (binderId: string | undefined) => {
    const total = placeTotals.get(binderId)
    return (
      <PlaceRow
        key={binderId ?? "unsorted"}
        testID={`collection-place-${binderId ?? "unsorted"}`}
        name={nameOf(binderId)}
        cards={total?.cards ?? 0}
        retailCents={total?.retailCents ?? 0}
        onPress={() => openView({ kind: "place", binderId })}
      />
    )
  }

  const selected = selection ?? new Set<string>()
  const summary = view ? (
    <>
      <View style={themed($summary)}>
        <View style={$flex1}>
          <Text
            preset="subheading"
            numberOfLines={1}
            text={openPlace ? nameOf(openPlace.binderId) : translate("decks:collection.allCards")}
          />
          <Text
            testID="collection-summary"
            size="sm"
            tone="dim"
            numberOfLines={1}
            text={joinParts([
              translate("decks:cardCount", { count: totals.cards }),
              formatCurrency(totals.retailCents, "USD"),
              totals.buylistCents > 0
                ? translate("decks:collection.buylistTotal", {
                    total: formatCurrency(totals.buylistCents, "USD"),
                  })
                : "",
              sync.syncing ? translate("decks:collection.syncingPrices") : "",
            ])}
          />
        </View>
        {entries.length > 0 ? (
          <TextAction
            testID="collection-select"
            tx={selection ? "common:cancel" : "decks:collection.select"}
            onPress={() => setSelection(selection ? undefined : new Set())}
          />
        ) : null}
      </View>
      {entries.length === 0 ? (
        <Text size="sm" tone="dim" tx="decks:collection.emptyCollection" />
      ) : null}
    </>
  ) : (
    <>
      <PlaceRow
        testID="collection-place-all"
        name={translate("decks:collection.allCards")}
        detail={
          totals.buylistCents > 0 || sync.syncing
            ? joinParts([
                totals.buylistCents > 0
                  ? translate("decks:collection.buylistTotal", {
                      total: formatCurrency(totals.buylistCents, "USD"),
                    })
                  : "",
                sync.syncing ? translate("decks:collection.syncingPrices") : "",
              ])
            : undefined
        }
        cards={totals.cards}
        retailCents={totals.retailCents}
        onPress={() => openView({ kind: "all" })}
      />
      <SectionHeader
        label={translate("decks:collection.places")}
        style={themed($placesHeader)}
        action={
          <TextAction
            testID="collection-new-place"
            tx="decks:collection.addPlace"
            accessibilityLabel={translate("decks:collection.newPlace")}
            onPress={() => openDialog({ kind: "name" })}
          />
        }
      />
      {placeRow(undefined)}
      {places.filter((binder) => binder.kind === "binder").map((binder) => placeRow(binder.id))}
      {places.some((binder) => binder.kind === "deck") ? (
        <SectionHeader
          label={translate("decks:collection.builtDecks")}
          style={themed($placesHeader)}
        />
      ) : null}
      {places.filter((binder) => binder.kind === "deck").map((binder) => placeRow(binder.id))}
    </>
  )

  const layer: CardSearchCollection = {
    priceOrder: sort === "value" ? "desc" : sort === "valueLow" ? "asc" : undefined,
    actions: (openFilters) => (
      <>
        <HeaderIcon
          testID="collection-scan-button"
          icon="camera"
          label={translate("decks:cardSearch.scanLabel")}
          onPress={startScanning}
        />
        <HeaderIcon
          testID="collection-actions-button"
          icon="more"
          label={translate("decks:collection.actions")}
          onPress={() => setMenu({ kind: "actions", openFilters })}
        />
      </>
    ),
    sort: (
      <TouchableOpacity
        testID="collection-sort-button"
        accessibilityRole="button"
        accessibilityLabel={translate("decks:collection.sortBy", { sort: sortLabel })}
        style={themed($sortButton)}
        onPress={() => setMenu({ kind: "sort" })}
      >
        <Text size="sm" weight="medium" numberOfLines={1} text={sortLabel} />
        <Icon icon="chevronDown" size={14} color={theme.colors.textDim} />
      </TouchableOpacity>
    ),
    summary,
    entries,
    entriesOnSearch: !view,
    rowState: selection,
    renderEntry: ({ entry, retailCents }) => (
      <CollectionEntryRow
        entry={entry}
        retailCents={retailCents * entry.quantity}
        place={openPlace ? undefined : nameOf(entry.binderId)}
        selected={selection ? selection.has(entry.id) : undefined}
        onPress={() => {
          if (!selection) return setEditingEntry(entry)
          const next = new Set(selection)
          if (!next.delete(entry.id)) next.add(entry.id)
          setSelection(next)
        }}
      />
    ),
    catalogDetail: (card) => {
      const printing = catalogPrinting(card)
      if (!printing) return undefined
      const retailCents = lookupPrintingPrice(
        game,
        printing.printingId,
        "nonfoil",
        "NM",
      ).retailCents
      return joinParts([
        printing.setCode.toUpperCase(),
        printing.collectorNumber ? `#${printing.collectorNumber}` : "",
        retailCents ? formatCurrency(retailCents, "USD") : "",
      ])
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

  const editingCopies = editingEntry
    ? listCollectionEntries({ game: editingEntry.game, cardId: editingEntry.cardId })
    : []

  return (
    <View style={$flex1}>
      <CardSearch
        key={view ? (openPlace ? `place-${openPlace.binderId ?? ""}` : "all") : "places"}
        game={game}
        format={format}
        presentation="screen"
        back={
          view
            ? {
                label: translate("decks:cardSearch.lookupTitle"),
                onPress: () => openView(undefined),
              }
            : back
        }
        collection={layer}
        onGameChange={onGameChange}
        onOpenRules={onOpenRules}
        onClose={back.onPress}
      />

      {selection ? (
        <View style={themed($selectionBar)}>
          <Button
            testID="collection-move-selected"
            preset="primary"
            text={translate("decks:collection.moveSelected", { count: selected.size })}
            disabled={selected.size === 0}
            onPress={() => setMenu({ kind: "move", ids: [...selected] })}
          />
        </View>
      ) : null}

      <DeckActionsSheet
        testID="collection-menu"
        visible={menu !== undefined}
        actions={
          menu?.kind === "sort"
            ? sortActions
            : menu?.kind === "game"
              ? gameActions
              : menu?.kind === "move"
                ? moveActions(menu.ids)
                : collectionActions(menu?.openFilters)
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
              const created = createBinder({ kind: "binder", name: placeName, game })
              if (dialog.moveIds) moveTo(dialog.moveIds, created.id)
              else openView({ kind: "place", binderId: created.id })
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
          <Text preset="subheading" tx="decks:collection.importTitle" />
          <TextField
            testID="collection-import-input"
            value={importText}
            onChangeText={setImportText}
            placeholderTx="decks:collection.importPlaceholder"
            multiline
            style={$multiline}
          />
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
                  game,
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
                void Clipboard.setStringAsync(
                  exportCollectionCsv(entries.map(({ entry }) => entry)),
                ).then(() => setImportMessage(translate("decks:collection.exportCopied")))
              }}
            />
          </View>
        </DialogCard>
      ) : null}

      {editingEntry ? (
        <PrintingPickerSheet
          visible
          game={editingEntry.game}
          cardName={editingEntry.name}
          cardId={editingEntry.cardId}
          selectedPrintingId={editingEntry.printingId}
          initialFinish={
            editingEntry.finish === "foil" || editingEntry.finish === "etched"
              ? editingEntry.finish
              : "nonfoil"
          }
          initialCondition={editingEntry.condition as CardCondition}
          onPick={({ printing, finish, condition }) => {
            updateCollectionEntry(editingEntry.id, {
              cardId: printing.cardId,
              printingId: printing.printingId,
              setCode: printing.setCode,
              collectorNumber: printing.collectorNumber,
              finish,
              condition,
              imageUrl: printing.imageUrl,
              smallImageUrl: printing.smallImageUrl,
            })
            setEditingEntry(undefined)
          }}
          onClose={() => setEditingEntry(undefined)}
          onDismissed={() => {
            const then = afterSheet.current
            afterSheet.current = undefined
            then?.()
          }}
        >
          <View>
            <SectionHeader
              label={translate("decks:collection.where")}
              count={editingCopies.reduce((sum, copy) => sum + copy.quantity, 0)}
            />
            {editingCopies.map((copy) => (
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
                    afterSheet.current = () => setMenu({ kind: "move", ids: [copy.id] })
                    setEditingEntry(undefined)
                  }}
                />
              </View>
            ))}
          </View>
        </PrintingPickerSheet>
      ) : null}

      {scanning ? (
        <CardScanner
          game={game}
          nameIndex={nameIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          onScanPrinting={scanIntoPlace}
          onUpdatePrinting={updateScannedPrinting}
          editsLanguage
          sessionTotalCents={scannedTotalCents}
          initialSetLock={into?.defaultSetCode}
          into={{
            title: translate("decks:collection.scanInto", { place: nameOf(into?.id) }),
            options: placeActions("into", setSavedInto).map((option) => ({
              ...option,
              selected: option.id === `into-${into?.id ?? "unsorted"}`,
            })),
          }}
          onClose={finishScanning}
        />
      ) : null}

      <TradeCalculatorModal visible={tradeOpen} game={game} onClose={() => setTradeOpen(false)} />
    </View>
  )
}

function PlaceRow({
  name,
  detail,
  cards,
  retailCents,
  onPress,
  testID,
}: {
  name: string
  detail?: string
  cards: number
  retailCents: number
  onPress: () => void
  testID: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      style={themed($placeRow)}
      onPress={onPress}
    >
      <View style={$flex1}>
        <Text weight="medium" numberOfLines={1} text={name} />
        {detail ? <Text size="meta" tone="dim" numberOfLines={1} text={detail} /> : null}
      </View>
      <TrailingNumber size="sm" value={cards} />
      <TrailingNumber size="sm" value={formatCurrency(retailCents, "USD")} style={$placeValue} />
      <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
    </TouchableOpacity>
  )
}

const $flex1: ViewStyle = { flex: 1 }
const $sortButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  paddingStart: spacing.xs,
})
const $summary: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
})
const $placesHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginTop: spacing.md })
const $placeRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 52,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $placeValue: TextStyle = { width: 80 }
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
const $addButton: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 40,
  height: 40,
  alignItems: "center",
  justifyContent: "center",
  borderWidth: 1,
  borderColor: colors.separator,
  borderRadius: radius.sm,
})
const $tint: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.tint })
const $multiline: ViewStyle = { minHeight: 100 }
const $dialogButtons: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
