import { useEffect, useMemo, useRef, useState } from "react"
import type { ComponentProps } from "react"
import { Modal, TouchableOpacity, View } from "react-native"
import type { ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { List } from "@/components/List"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { searchCardNames } from "@/features/decks/cardNameMatch"
import { CardScanner, type ScannedPrintingPayload } from "@/features/decks/CardScanner"
import { useCardNameIndex } from "@/features/decks/useCardNameIndex"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { gameName } from "@/features/game/playSystems"
import { formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import {
  listCardPrintings,
  lookupPrintingPrice,
  normalizePrintingName,
  preferredFinish,
  resolveCardPrinting,
  unitPrice,
  unitRetailCents,
} from "./cardPricing"
import { useCatalogSync } from "./catalogSync"
import {
  addCollectionCard,
  listBinders,
  findCollectionEntries,
  updateCollectionEntry,
} from "./collectionStore"
import { MissingPrice, UnpricedDetail } from "./MissingPrice"
import { useOtherStores } from "./otherStores"
import { PrintingPickerSheet } from "./PrintingPickerSheet"
import { systemCommerceCapabilities } from "./systemCapabilities"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"
import { canReadCardText } from "../../../modules/card-text-reader"

type TradeSide = "give" | "receive"
const DEFAULT_FINISH: CardFinish = "nonfoil"
const DEFAULT_CONDITION: CardCondition = "NM"

interface TradeItem {
  key: string
  cardId: string
  printingId: string
  name: string
  setCode: string
  collectorNumber: string
  finish: CardFinish
  condition: CardCondition
  quantity: number
  language?: string
  imageUrl?: string
  smallImageUrl?: string
}

type TradeItemDraft = Omit<TradeItem, "key" | "quantity">
const NAME_SUGGESTIONS = 8
const QUICK_ROW_HEIGHT = 44
const TRADE_ROW_HEIGHT = 68
type PrintingUpdate = Parameters<
  NonNullable<ComponentProps<typeof CardScanner>["onUpdatePrinting"]>
>[1]

const itemKey = (item: TradeItemDraft) => `${item.printingId}:${item.finish}:${item.condition}`

function withCopy(items: TradeItem[], item: TradeItemDraft): TradeItem[] {
  const key = itemKey(item)
  if (!items.some((entry) => entry.key === key)) return [{ ...item, key, quantity: 1 }, ...items]
  return items.map((entry) =>
    entry.key === key ? { ...entry, quantity: entry.quantity + 1, language: item.language } : entry,
  )
}

const tradeTotal = (game: string, items: readonly TradeItem[]) =>
  items.reduce((sum, item) => sum + unitRetailCents(game, item) * item.quantity, 0)

function changeQuantity(items: TradeItem[], key: string, change: number): TradeItem[] {
  return items
    .map((entry) => (entry.key === key ? { ...entry, quantity: entry.quantity + change } : entry))
    .filter((entry) => entry.quantity > 0)
}

function tradeItemDetail(item: TradeItem) {
  return joinParts([
    item.setCode.toUpperCase(),
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    item.finish !== DEFAULT_FINISH && translate(`decks:cardScan.finish.${item.finish}`),
    item.condition !== DEFAULT_CONDITION && translate(`decks:cardScan.condition.${item.condition}`),
  ])
}

function TradeItemDetail({ game, item }: { game: string; item: TradeItem }) {
  const { retailCents, otherCents } = unitPrice(game, item)
  const detail = tradeItemDetail(item)
  const total = retailCents && retailCents * item.quantity
  if (total && !otherCents) return joinParts([detail, formatCurrency(total, "USD")])
  return (
    <UnpricedDetail
      size="xs"
      game={localizedCatalogGame(game, item.language)}
      printingId={item.printingId}
      finish={item.finish}
      quantity={item.quantity}
      countedCents={total}
      detail={detail}
    />
  )
}

export function TradeCalculatorModal({
  visible,
  game = DEFAULT_DECK_GAME,
  onClose,
}: {
  visible: boolean
  game?: string
  onClose: () => void
}) {
  const { themed, theme } = useAppTheme()
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const [side, setSide] = useState<TradeSide>("give")
  const [giveItems, setGiveItems] = useState<TradeItem[]>([])
  const [receiveItems, setReceiveItems] = useState<TradeItem[]>([])
  const [search, setSearch] = useState("")
  const [scanningSide, setScanningSide] = useState<TradeSide>()
  const [editingItem, setEditingItem] = useState<{ side: TradeSide; item: TradeItem }>()
  const [committedMessage, setCommittedMessage] = useState<string>()
  const [tradeError, setTradeError] = useState<string>()
  const capabilities = systemCommerceCapabilities(game)
  const nameIndex = useCardNameIndex(game, deviceId, visible && capabilities.scanning)
  // why: the scanner refines or removes a card by its scan ID after adding it, so remember which row each scan landed in.
  const scanItemKeys = useRef(
    new Map<number, { key: string; side: TradeSide; draft: TradeItemDraft }>(),
  )
  const removedScanItems = useRef(new Map<number, { side: TradeSide; draft: TradeItemDraft }>())

  useEffect(() => {
    setGiveItems([])
    setReceiveItems([])
    setSearch("")
    setScanningSide(undefined)
    setEditingItem(undefined)
    setCommittedMessage(undefined)
    setTradeError(undefined)
    scanItemKeys.current.clear()
    removedScanItems.current.clear()
  }, [game])

  // why: an exact name lists its printings; anything else suggests names, and tapping one fills it in.
  const searchResults = useMemo(() => {
    const key = normalizePrintingName(search)
    if (key.length < 2) return undefined
    const printings = listCardPrintings(game, { name: search })
    if (printings.length) return { printings, names: [] }
    const names = nameIndex ? searchCardNames(nameIndex, search, NAME_SUGGESTIONS) : []
    return { printings, names }
  }, [game, nameIndex, search])

  // why: prices are read when shown, so a refresh or a new choice about other stores reaches cards already in the trade.
  const { choice: otherStores } = useOtherStores()
  const { version: pricesVersion } = useCatalogSync(game, false)
  const [giveTotal, receiveTotal] = useMemo(() => {
    void otherStores
    void pricesVersion
    return [tradeTotal(game, giveItems), tradeTotal(game, receiveItems)]
  }, [game, giveItems, receiveItems, otherStores, pricesVersion])
  const delta = receiveTotal - giveTotal

  function setSideItems(targetSide: TradeSide, updater: (prev: TradeItem[]) => TradeItem[]) {
    if (targetSide === "give") setGiveItems(updater)
    else setReceiveItems(updater)
  }

  function addItem(targetSide: TradeSide, item: TradeItemDraft) {
    setCommittedMessage(undefined)
    setTradeError(undefined)
    setSideItems(targetSide, (prev) => withCopy(prev, item))
    return itemKey(item)
  }

  function adjustQty(targetSide: TradeSide, key: string, change: number) {
    setTradeError(undefined)
    setSideItems(targetSide, (prev) => changeQuantity(prev, key, change))
  }

  function handleScan(targetSide: TradeSide, scan: ScannedPrintingPayload) {
    const resolved = resolveCardPrinting(
      game,
      { name: scan.name, printingId: scan.printingId, cardId: scan.cardId },
      { match: "keepStated" },
    )
    const printing = resolved.printing
    const printingId = printing?.printingId ?? resolved.statedId ?? `scan:${resolved.nameKey}`
    const draft: TradeItemDraft = {
      cardId: printing?.cardId ?? scan.cardId ?? `name:${resolved.nameKey}`,
      printingId,
      name: printing?.name ?? scan.name,
      setCode: printing?.setCode ?? scan.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? scan.collectorNumber ?? "",
      finish: scan.finish,
      condition: scan.condition,
      language: scan.language,
      imageUrl: printing?.imageUrl ?? scan.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? scan.imageUrl,
    }
    const key = addItem(targetSide, draft)
    scanItemKeys.current.set(scan.id, { key, side: targetSide, draft })
  }

  // why: a refinement corrects one scanned copy, so it moves that copy and leaves the rest of its row alone.
  function handleScanUpdate(targetSide: TradeSide, scanId: number, update: PrintingUpdate) {
    const tracked = scanItemKeys.current.get(scanId)
    if (!tracked) return false
    const fromKey = tracked.key
    const resolved = resolveCardPrinting(
      game,
      { name: update.name, printingId: update.printingId },
      { match: "statedOnly" },
    )
    const printing = resolved.printing
    const next: TradeItemDraft = {
      cardId: printing?.cardId ?? `name:${resolved.nameKey}`,
      printingId: update.printingId,
      name: printing?.name ?? update.name,
      setCode: update.setCode,
      collectorNumber: update.collectorNumber,
      finish: update.finish,
      condition: update.condition,
      language: update.language,
      imageUrl: update.imageUrl ?? printing?.imageUrl,
      smallImageUrl: update.smallImageUrl ?? printing?.smallImageUrl ?? update.imageUrl,
    }
    setSideItems(targetSide, (prev) =>
      prev.some((entry) => entry.key === fromKey)
        ? changeQuantity(withCopy(prev, next), fromKey, -1)
        : prev,
    )
    scanItemKeys.current.set(scanId, { key: itemKey(next), side: targetSide, draft: next })
    return true
  }

  function handleScanRemove(_name: string, scanId?: number) {
    if (scanId === undefined) return
    const tracked = scanItemKeys.current.get(scanId)
    if (!tracked) return
    scanItemKeys.current.delete(scanId)
    adjustQty(tracked.side, tracked.key, -1)
    removedScanItems.current.set(scanId, { side: tracked.side, draft: tracked.draft })
  }

  function handleScanRestore(scanId: number) {
    const removed = removedScanItems.current.get(scanId)
    if (!removed) return false
    removedScanItems.current.delete(scanId)
    const key = addItem(removed.side, removed.draft)
    scanItemKeys.current.set(scanId, { key, side: removed.side, draft: removed.draft })
    return true
  }

  function commitTrade() {
    const builtDecks = new Set(listBinders("deck").map((binder) => binder.id))
    const inDeck = (binderId: string | undefined) =>
      binderId !== undefined && builtDecks.has(binderId)
    // why: a copy in a built deck is in use, so a trade gives loose copies first.
    const gameEntries = findCollectionEntries(
      game,
      "printingId",
      giveItems.map((item) => item.printingId),
    ).sort((a, b) => Number(inDeck(a.binderId)) - Number(inDeck(b.binderId)))
    const remainingByEntryId = new Map<string, number>()

    for (const item of giveItems) {
      let needed = item.quantity
      const matches = gameEntries.filter(
        (entry) =>
          entry.printingId === item.printingId &&
          entry.finish === item.finish &&
          entry.condition === item.condition,
      )
      for (const entry of matches) {
        if (needed <= 0) break
        const available = remainingByEntryId.get(entry.id) ?? entry.quantity
        if (available <= 0) continue
        const take = Math.min(needed, available)
        remainingByEntryId.set(entry.id, available - take)
        needed -= take
      }
      if (needed > 0) {
        setCommittedMessage(undefined)
        setTradeError(translate("decks:collection.tradeInsufficientStock", { card: item.name }))
        return
      }
    }

    localCardDb.transaction(() => {
      for (const [entryId, nextQuantity] of remainingByEntryId) {
        updateCollectionEntry(entryId, { quantity: nextQuantity })
      }
      for (const item of receiveItems) {
        addCollectionCard({
          game,
          cardId: item.cardId,
          printingId: item.printingId,
          name: item.name,
          setCode: item.setCode,
          collectorNumber: item.collectorNumber,
          finish: item.finish,
          condition: item.condition,
          quantity: item.quantity,
          imageUrl: item.imageUrl,
          smallImageUrl: item.smallImageUrl,
        })
      }
    })
    setTradeError(undefined)
    setGiveItems([])
    setReceiveItems([])
    setCommittedMessage(translate("decks:collection.tradeCommitted"))
  }

  const activeItems = side === "give" ? giveItems : receiveItems

  const renderPrinting = ({ item: printing }: { item: CatalogPrinting }) => {
    const rowFinish = preferredFinish(printing, DEFAULT_FINISH)
    const price = lookupPrintingPrice(game, printing.printingId, rowFinish, DEFAULT_CONDITION)
    return (
      <TouchableOpacity
        accessibilityRole="button"
        style={themed($quickRow)}
        onPress={() => {
          addItem(side, {
            cardId: printing.cardId,
            printingId: printing.printingId,
            name: printing.name,
            setCode: printing.setCode,
            collectorNumber: printing.collectorNumber,
            finish: rowFinish,
            condition: DEFAULT_CONDITION,
            imageUrl: printing.imageUrl,
            smallImageUrl: printing.smallImageUrl,
          })
          setSearch("")
        }}
      >
        <Text
          style={$flex1}
          numberOfLines={1}
          text={joinParts([
            printing.name,
            printing.setCode.toUpperCase(),
            `#${printing.collectorNumber}`,
          ])}
        />
        {price.retailCents !== undefined && price.otherCents === undefined ? (
          <Text size="xs" text={formatCurrency(price.retailCents, "USD")} />
        ) : (
          <MissingPrice
            size="xs"
            game={game}
            printingId={printing.printingId}
            finish={rowFinish}
            countedCents={price.retailCents}
          />
        )}
      </TouchableOpacity>
    )
  }

  const renderName = ({ item: name }: { item: string }) => (
    <TouchableOpacity
      accessibilityRole="button"
      style={themed($quickRow)}
      onPress={() => setSearch(name)}
    >
      <Text style={$flex1} numberOfLines={1} text={name} />
    </TouchableOpacity>
  )

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <Screen
        preset="fixed"
        safeAreaEdges={["bottom"]}
        backgroundColor={theme.colors.background}
        contentContainerStyle={$screen}
        header={{
          titleTx: "decks:collection.tradeTitle",
          leftTx: "common:back",
          onLeftPress: onClose,
          ...(capabilities.printingsAndPrices
            ? {
                rightTx: "decks:collection.tradeClear" as const,
                onRightPress: () => {
                  setGiveItems([])
                  setReceiveItems([])
                  setCommittedMessage(undefined)
                  setTradeError(undefined)
                },
              }
            : {}),
          backgroundColor: theme.colors.background,
        }}
      >
        {!capabilities.printingsAndPrices ? (
          <View testID="trade-pricing-unavailable" style={themed($summary)}>
            <Text
              size="sm"
              style={{ color: theme.colors.textDim }}
              text={translate("decks:collection.tradeUnavailable", { game: gameName(game) })}
            />
          </View>
        ) : (
          <>
            <View style={themed($summary)}>
              <View style={$summaryCols}>
                <View style={$summaryCol}>
                  <Text
                    size="xs"
                    style={{ color: theme.colors.textDim }}
                    tx="decks:collection.tradeGive"
                  />
                  <Text weight="bold" text={formatCurrency(giveTotal, "USD")} />
                </View>
                <View style={$summaryCol}>
                  <Text
                    size="xs"
                    style={{ color: theme.colors.textDim }}
                    tx="decks:collection.tradeReceive"
                  />
                  <Text weight="bold" text={formatCurrency(receiveTotal, "USD")} />
                </View>
              </View>
              <Text
                size="sm"
                weight="medium"
                style={{ color: delta >= 0 ? theme.colors.tint : theme.colors.error }}
                text={
                  delta === 0
                    ? translate("decks:collection.tradeEven")
                    : delta > 0
                      ? translate("decks:collection.tradeAhead", {
                          delta: formatCurrency(delta, "USD"),
                        })
                      : translate("decks:collection.tradeBehind", {
                          delta: formatCurrency(Math.abs(delta), "USD"),
                        })
                }
              />
              {committedMessage ? (
                <Text size="xs" style={{ color: theme.colors.tint }} text={committedMessage} />
              ) : null}
              {tradeError ? (
                <Text
                  testID="trade-error-message"
                  size="xs"
                  style={{ color: theme.colors.error }}
                  text={tradeError}
                />
              ) : null}
              <SegmentedControl
                testID="trade-side-segment"
                segments={[
                  { id: "give", label: translate("decks:collection.tradeGive") },
                  { id: "receive", label: translate("decks:collection.tradeReceive") },
                ]}
                selectedId={side}
                onSelect={(id) => setSide(id as TradeSide)}
              />
              <View style={$inputRow}>
                <TextField
                  testID="trade-search-input"
                  value={search}
                  onChangeText={setSearch}
                  placeholderTx="decks:collection.searchCatalogPlaceholder"
                  containerStyle={$flex1}
                  autoCorrect={false}
                />
                {canReadCardText && capabilities.scanning ? (
                  <Button
                    testID="trade-scan-button"
                    tx={
                      side === "give"
                        ? "decks:collection.tradeScanGive"
                        : "decks:collection.tradeScanReceive"
                    }
                    onPress={() => setScanningSide(side)}
                  />
                ) : null}
              </View>
            </View>

            {searchResults?.printings.length ? (
              <List
                key="printings"
                testID="trade-search-results"
                style={$results}
                data={searchResults.printings}
                extraData={`${side}/${otherStores}/${pricesVersion}`}
                keyExtractor={(printing) => printing.printingId}
                estimatedItemSize={QUICK_ROW_HEIGHT}
                renderItem={renderPrinting}
                contentContainerStyle={themed($listContent)}
              />
            ) : searchResults?.names.length ? (
              <List
                key="names"
                testID="trade-search-results"
                style={$results}
                data={searchResults.names}
                keyExtractor={(name) => name}
                estimatedItemSize={QUICK_ROW_HEIGHT}
                renderItem={renderName}
                contentContainerStyle={themed($listContent)}
              />
            ) : searchResults ? (
              <View style={[$results, themed($listContent)]}>
                <Text style={{ color: theme.colors.textDim }} tx="decks:cardSearch.noResults" />
              </View>
            ) : (
              <List
                testID="trade-items-list"
                style={$results}
                data={activeItems}
                extraData={`${side}/${otherStores}/${pricesVersion}`}
                keyExtractor={(item) => item.key}
                estimatedItemSize={TRADE_ROW_HEIGHT}
                contentContainerStyle={themed($listContent)}
                renderItem={({ item }) => (
                  <View style={themed($itemRow)}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      style={$flex1}
                      onPress={() => setEditingItem({ side, item })}
                    >
                      <Text weight="medium" numberOfLines={1} text={item.name} />
                      <Text size="xs" style={{ color: theme.colors.textDim }}>
                        <TradeItemDetail game={game} item={item} />
                      </Text>
                    </TouchableOpacity>
                    <View style={$qtyRow}>
                      <Button text="−" onPress={() => adjustQty(side, item.key, -1)} />
                      <Text weight="medium" text={item.quantity} />
                      <Button text="+" onPress={() => adjustQty(side, item.key, 1)} />
                    </View>
                  </View>
                )}
              />
            )}

            {!searchResults && (giveItems.length > 0 || receiveItems.length > 0) ? (
              <View style={themed($footer)}>
                <Button
                  testID="trade-commit-button"
                  preset="primary"
                  tx="decks:collection.tradeCommit"
                  onPress={commitTrade}
                />
              </View>
            ) : null}
          </>
        )}
      </Screen>

      {scanningSide ? (
        <CardScanner
          game={game}
          nameIndex={nameIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          removeCard={handleScanRemove}
          restoreCard={handleScanRestore}
          onScanPrinting={(scan) => handleScan(scanningSide, scan)}
          onUpdatePrinting={(scanId, update) => handleScanUpdate(scanningSide, scanId, update)}
          into={{
            title: translate(
              scanningSide === "give"
                ? "decks:collection.tradeGive"
                : "decks:collection.tradeReceive",
            ),
            options: [],
          }}
          sessionTotalCents={scanningSide === "give" ? giveTotal : receiveTotal}
          onClose={() => {
            scanItemKeys.current.clear()
            removedScanItems.current.clear()
            setScanningSide(undefined)
          }}
        />
      ) : null}

      {editingItem ? (
        <PrintingPickerSheet
          visible
          game={game}
          cardName={editingItem.item.name}
          cardId={editingItem.item.cardId}
          selectedPrintingId={editingItem.item.printingId}
          initialFinish={editingItem.item.finish}
          initialCondition={editingItem.item.condition}
          onPick={({ printing, finish, condition }) => {
            setTradeError(undefined)
            const nextKey = `${printing.printingId}:${finish}:${condition}`
            setSideItems(editingItem.side, (prev) => {
              const source = prev.find((entry) => entry.key === editingItem.item.key)
              if (!source) return prev
              const updated: TradeItem = {
                ...source,
                key: nextKey,
                cardId: printing.cardId,
                printingId: printing.printingId,
                setCode: printing.setCode,
                collectorNumber: printing.collectorNumber,
                finish,
                condition,
                language: undefined,
                imageUrl: printing.imageUrl,
                smallImageUrl: printing.smallImageUrl,
              }
              if (nextKey === editingItem.item.key) {
                return prev.map((entry) => (entry.key === editingItem.item.key ? updated : entry))
              }
              const existingTarget = prev.find((entry) => entry.key === nextKey)
              if (existingTarget) {
                return prev
                  .filter((entry) => entry.key !== editingItem.item.key)
                  .map((entry) =>
                    entry.key === nextKey
                      ? { ...updated, quantity: existingTarget.quantity + source.quantity }
                      : entry,
                  )
              }
              return prev.map((entry) => (entry.key === editingItem.item.key ? updated : entry))
            })
            setEditingItem(undefined)
          }}
          onClose={() => setEditingItem(undefined)}
        />
      ) : null}
    </Modal>
  )
}

// why: the fixed preset bottom-aligns content, so a column taller than the space above the keyboard would slide up under the header.
const $screen: ViewStyle = { flex: 1, justifyContent: "flex-start" }
const $flex1: ViewStyle = { flex: 1 }
const $summary: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.md,
  gap: spacing.xs,
})
const $summaryCols: ViewStyle = { flexDirection: "row", justifyContent: "space-between" }
const $summaryCol: ViewStyle = { gap: 2 }
const $inputRow: ViewStyle = { flexDirection: "row", gap: 8, alignItems: "center" }
// why: the keyboard shrinks the screen, so the results give up height instead of pushing the header off screen.
const $results: ViewStyle = { flex: 1, minHeight: 0 }
const $quickRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.xs,
  gap: spacing.xs,
})
// why: LegendList's web build styles a plain div, where paddingHorizontal is ignored.
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  gap: spacing.xs,
})
const $itemRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  padding: spacing.sm,
  borderRadius: radius.md,
  backgroundColor: colors.surface,
})
const $qtyRow: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6 }
const $footer: ThemedStyle<ViewStyle> = ({ spacing }) => ({ padding: spacing.md })
