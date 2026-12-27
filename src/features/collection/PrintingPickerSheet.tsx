import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react"
import { Pressable, ScrollView, TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { ChoiceButton } from "@/components/ChoiceButton"
import { DialogCard } from "@/components/DialogCard"
import { Icon } from "@/components/Icon"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { CardFinishOverlay } from "./CardFinishOverlay"
import { listCardPrintings, summarizePrintingPrices } from "./cardPricing"
import { CardSearchPane, type CardSearchPaneProps } from "./CardSearchPane"
import { useCatalogSync } from "./catalogSync"
import { MissingPrice } from "./MissingPrice"
import { NoPriceActions } from "./NoPriceActions"
import { useOtherStores } from "./otherStores"
import {
  groupPrintingsByFinish,
  copyVariant,
  isFoilTreatmentVariant,
  likelyPrintingsFirst,
  pickPrintingForFinish,
  pickerFinishOptions,
  resolvePrintingFinish,
  sortPrintingsForPicker,
} from "./printingFinishes"
import { PrintingList, type PrintingListSection } from "./PrintingList"
import { systemCommerceCapabilities } from "./systemCapabilities"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

const CONDITIONS: readonly CardCondition[] = ["NM", "LP", "MP", "HP", "DMG"]

function collectorSegmentKey(segment: string): string {
  return segment.trim().toLowerCase().replace(/^0+/, "") || "0"
}

function matchesExactCollectorQuery(collectorNumber: string, query: string): boolean {
  const normalized = collectorNumber.trim().toLowerCase()
  if (normalized === query) return true
  const [itemNum = "", itemDenom] = normalized.split("/")
  if (query.includes("/")) {
    const [queryNum = "", queryDenom = ""] = query.split("/")
    return (
      Boolean(itemDenom) &&
      collectorSegmentKey(itemNum) === collectorSegmentKey(queryNum) &&
      collectorSegmentKey(itemDenom) === collectorSegmentKey(queryDenom)
    )
  }
  return collectorSegmentKey(itemNum) === collectorSegmentKey(query)
}

export interface PrintingPickResult {
  printing: CatalogPrinting
  finish: CardFinish
  condition: CardCondition
  retailCents?: number
  buylistCents?: number
}

export type PrintingPickerCardSearch = Omit<
  CardSearchPaneProps,
  "game" | "catalogVersion" | "onClose"
> & {
  active: boolean
  confidence?: "green" | "amber" | "red"
  onOpen?: () => void
}

export function PrintingPickerSheet({
  visible,
  game,
  cardName,
  cardId,
  selectedPrintingId,
  likelyPrintingIds,
  initialFinish = "nonfoil",
  initialCondition = "NM",
  choosesCopy = true,
  commitOnSelect = false,
  cardSearch,
  error,
  onPick,
  onClose,
  onDismissed,
  children,
}: {
  visible: boolean
  game: string
  cardName: string
  cardId?: string
  selectedPrintingId?: string
  likelyPrintingIds?: readonly string[]
  initialFinish?: CardFinish
  initialCondition?: CardCondition
  // why: a deck picks only the printing; finish and condition describe a collection copy.
  choosesCopy?: boolean
  commitOnSelect?: boolean
  cardSearch?: PrintingPickerCardSearch
  error?: string
  onPick: (result: PrintingPickResult) => void
  onClose: () => void
  onDismissed?: () => void
  children?: ReactElement
}) {
  const { themed, theme } = useAppTheme()
  const { version, syncing } = useCatalogSync(game, visible)
  const isSearching = Boolean(cardSearch?.active)
  const systemCaps = systemCommerceCapabilities(game)
  const finishes = systemCaps.finishes
  const [draftPrintingId, setDraftPrintingId] = useState<string | undefined>(selectedPrintingId)
  const [finish, setFinish] = useState<CardFinish>(initialFinish)
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>()
  const [variantTouched, setVariantTouched] = useState(false)
  const [condition, setCondition] = useState<CardCondition>(initialCondition)
  const [conditionOpen, setConditionOpen] = useState(false)
  const [conditionRowBottom, setConditionRowBottom] = useState(0)
  const [containerWidth, setContainerWidth] = useState(0)
  const [filter, setFilter] = useState("")
  const [zoomingPreview, setZoomingPreview] = useState(false)

  const printings = useMemo(() => {
    if (!visible || isSearching) return []
    void version
    // why: on printing-level games (Pokémon) cardId identifies a single printing, so listing by name lets the user switch across every set printing of that Pokémon.
    return listCardPrintings(
      game,
      systemCaps.printingLevelIdentity ? { name: cardName } : { name: cardName, cardId },
      { cardIdMayBePrinting: true },
    )
  }, [visible, isSearching, game, cardId, cardName, systemCaps.printingLevelIdentity, version])

  useEffect(() => {
    if (!visible) {
      setFilter("")
      setSelectedVariant(undefined)
      setVariantTouched(false)
      setConditionOpen(false)
      setZoomingPreview(false)
      return
    }
    setFilter("")
    setDraftPrintingId(selectedPrintingId)
    setFinish(initialFinish)
    setSelectedVariant(undefined)
    setVariantTouched(false)
    setCondition(initialCondition)
    setConditionOpen(false)
  }, [visible, game, cardId, cardName, selectedPrintingId, initialFinish, initialCondition])

  const scannedPrinting = useMemo(
    () =>
      selectedPrintingId
        ? printings.find((item) => item.printingId === selectedPrintingId)
        : undefined,
    [printings, selectedPrintingId],
  )

  const initialTreatmentVariant = useMemo(() => {
    const variant = scannedPrinting && copyVariant(scannedPrinting, initialFinish, game)
    return isFoilTreatmentVariant(variant, game) ? variant : undefined
  }, [scannedPrinting, initialFinish, game])

  const activeVariant = variantTouched ? selectedVariant : initialTreatmentVariant

  const finishOptions = useMemo(
    () => pickerFinishOptions(printings, finishes, { game, printing: scannedPrinting }),
    [printings, finishes, game, scannedPrinting],
  )

  const shownPrintings = useMemo(() => {
    const raw = filter.trim().toLowerCase()
    const numberOnly = raw.startsWith("#")
    const query = numberOnly ? raw.slice(1) : raw
    const rows = query
      ? printings.filter((item) =>
          numberOnly
            ? matchesExactCollectorQuery(item.collectorNumber, query)
            : (item.setName ?? item.setCode).toLowerCase().includes(query) ||
              item.setCode.toLowerCase().includes(query) ||
              (item.variant?.toLowerCase().includes(query) ?? false) ||
              matchesExactCollectorQuery(item.collectorNumber, query),
        )
      : printings
    const sorted = sortPrintingsForPicker(game, rows, selectedPrintingId, scannedPrinting)
    return likelyPrintingIds ? likelyPrintingsFirst(sorted, likelyPrintingIds) : sorted
  }, [game, printings, filter, selectedPrintingId, scannedPrinting, likelyPrintingIds])

  const finishGroups = useMemo(() => {
    if (!choosesCopy) return undefined
    const group = (rows: CatalogPrinting[]) =>
      groupPrintingsByFinish(rows, finish, activeVariant, finishes, game)
    if (!likelyPrintingIds) return group(shownPrintings)
    const likely = new Set(likelyPrintingIds)
    return [
      ...group(shownPrintings.filter((item) => likely.has(item.printingId))).map((likelyGroup) => ({
        ...likelyGroup,
        key: `likely:${likelyGroup.key}`,
      })),
      ...group(shownPrintings.filter((item) => !likely.has(item.printingId))),
    ]
  }, [choosesCopy, shownPrintings, likelyPrintingIds, finish, activeVariant, finishes, game])

  const resolveFinishForPrinting = useCallback(
    (item: CatalogPrinting): CardFinish =>
      resolvePrintingFinish(item, finish, activeVariant, finishes, game),
    [finish, activeVariant, finishes, game],
  )

  const effectiveSelectedId = choosesCopy ? draftPrintingId : selectedPrintingId
  const previewPrinting = useMemo(
    () =>
      (effectiveSelectedId
        ? printings.find((item) => item.printingId === effectiveSelectedId)
        : undefined) ?? shownPrintings[0],
    [printings, effectiveSelectedId, shownPrintings],
  )
  const previewFinish = previewPrinting ? resolveFinishForPrinting(previewPrinting) : finish
  const previewVariant = previewPrinting
    ? copyVariant(previewPrinting, previewFinish, game)
    : undefined
  const previewFinishLabel = isFoilTreatmentVariant(previewVariant, game)
    ? previewVariant
    : translate(`decks:cardScan.finish.${previewFinish}`)

  const priceRowsByPrinting = useMemo(() => {
    if (!visible || printings.length === 0) return new Map<string, CatalogPrice[]>()
    void version
    return catalogDb.getPricesBatch(
      game,
      printings.map((item) => item.printingId),
    )
  }, [visible, game, printings, version])

  const { choice: otherStores } = useOtherStores()
  const priceSummaryForPrinting = useCallback(
    (
      item: CatalogPrinting,
      targetFinish = resolveFinishForPrinting(item),
      targetCondition = condition,
    ) => {
      const rows = priceRowsByPrinting.get(item.printingId)
      return rows
        ? summarizePrintingPrices(rows, targetFinish, targetCondition, otherStores === "count")
        : {}
    },
    [priceRowsByPrinting, resolveFinishForPrinting, condition, otherStores],
  )

  const priceCentsForPrinting = useCallback(
    (item: CatalogPrinting) => priceSummaryForPrinting(item).retailCents,
    [priceSummaryForPrinting],
  )

  const listSections = useMemo<PrintingListSection[] | undefined>(() => {
    if (!finishGroups) return undefined
    const showHeaders =
      finishGroups.length > 1 || (finishGroups.length === 1 && !finishGroups[0].isActive)
    return finishGroups.map((group) => {
      const label = group.variant ?? translate(`decks:cardScan.finish.${group.finish}`)
      return {
        key: group.key,
        title: showHeaders ? label : undefined,
        finish: group.finish,
        variant: group.variant,
        finishLabel: !group.isActive ? label : undefined,
        muted: !group.isActive,
        printings: group.printings,
      }
    })
  }, [finishGroups])

  const previewPrice = useMemo(
    () => (previewPrinting ? priceSummaryForPrinting(previewPrinting, previewFinish) : {}),
    [previewPrinting, previewFinish, priceSummaryForPrinting],
  )
  const previewPriceCents = previewPrice.retailCents
  const previewLacksPrice = previewPriceCents === undefined || previewPrice.otherCents !== undefined
  const conditionPrices = useMemo(() => {
    const map = new Map<CardCondition, number | undefined>()
    if (!conditionOpen || !previewPrinting) return map
    for (const option of CONDITIONS) {
      const cents =
        option === condition
          ? previewPriceCents
          : priceSummaryForPrinting(previewPrinting, previewFinish, option).retailCents
      map.set(option, cents)
    }
    return map
  }, [
    conditionOpen,
    previewPrinting,
    condition,
    previewPriceCents,
    previewFinish,
    priceSummaryForPrinting,
  ])
  const previewImageUrl = previewPrinting?.imageUrl ?? previewPrinting?.smallImageUrl
  const showFilter = printings.length > 1
  const isFullSheet = isSearching || printings.length > 2
  const unsureColor =
    cardSearch?.confidence === "red"
      ? theme.colors.error
      : cardSearch?.confidence === "amber"
        ? theme.colors.warning
        : undefined
  const changeCardColor = unsureColor ?? theme.colors.text

  function commitPick(item: CatalogPrinting, finishOverride?: CardFinish) {
    const pickedFinish = finishOverride ?? resolveFinishForPrinting(item)
    const price = priceSummaryForPrinting(item, pickedFinish)
    onPick({
      printing: item,
      finish: pickedFinish,
      condition,
      retailCents: price.retailCents,
      buylistCents: price.buylistCents,
    })
  }

  if (cardSearch?.active)
    return (
      <Sheet
        visible={visible}
        size="full"
        onClose={onClose}
        onDismissed={onDismissed}
        testID="printing-picker-sheet"
      >
        <CardSearchPane {...cardSearch} game={game} catalogVersion={version} onClose={onClose} />
      </Sheet>
    )

  return (
    <Sheet
      visible={visible}
      size={isFullSheet ? "full" : "fit"}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="printing-picker-sheet"
    >
      <View
        style={themed(isFullSheet ? $containerFull : $container)}
        onLayout={(event) => setContainerWidth(event.nativeEvent.layout.width)}
      >
        <View style={themed($compactHeader)}>
          <View style={$previewInfo}>
            <Text preset="subheading" numberOfLines={1} text={cardName} />
            {previewPrinting ? (
              <Text
                size="xs"
                style={{ color: theme.colors.textDim }}
                numberOfLines={1}
                text={joinParts([
                  previewPrinting.setCode.toUpperCase(),
                  previewPrinting.collectorNumber ? `#${previewPrinting.collectorNumber}` : "",
                  choosesCopy ? previewFinishLabel : "",
                  choosesCopy ? translate(`decks:cardScan.condition.${condition}`) : "",
                ])}
              />
            ) : (
              <Text
                size="xs"
                style={{ color: theme.colors.textDim }}
                tx="decks:collection.pickPrinting"
              />
            )}
            {cardSearch?.onOpen ? (
              <TouchableOpacity
                testID="printing-picker-change-card"
                accessibilityRole="button"
                hitSlop={6}
                style={[
                  themed($changeCardButton),
                  { borderColor: unsureColor ?? theme.colors.border },
                ]}
                onPress={cardSearch.onOpen}
              >
                <Icon icon="search" size={14} color={changeCardColor} />
                <Text
                  size="xs"
                  weight="semiBold"
                  style={{ color: changeCardColor }}
                  tx="decks:cardScan.changeCard"
                />
              </TouchableOpacity>
            ) : null}
          </View>
          {previewPrinting ? (
            <View style={$headerRight}>
              {!previewLacksPrice ? (
                <Text
                  size="md"
                  weight="semiBold"
                  style={$tabular}
                  text={formatCurrency(previewPriceCents, "USD")}
                />
              ) : (
                <MissingPrice
                  testID="printing-picker-no-price"
                  stacked
                  size="sm"
                  game={game}
                  printingId={previewPrinting.printingId}
                  finish={previewFinish}
                  countedCents={previewPriceCents}
                />
              )}
              {previewImageUrl ? (
                <TouchableOpacity
                  testID="printing-picker-preview"
                  accessibilityRole="button"
                  accessibilityLabel={cardName}
                  style={themed($zoomChip)}
                  onPress={() => {
                    setConditionOpen(false)
                    setZoomingPreview(true)
                  }}
                >
                  <Text size="xxs" weight="medium" tone="dim" tx="decks:collection.zoomArt" />
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
        {previewPrinting && previewLacksPrice ? (
          <NoPriceActions
            game={game}
            printing={previewPrinting}
            finish={previewFinish}
            syncing={syncing}
          />
        ) : null}
        {error ? <AlertNote text={error} /> : null}

        {choosesCopy ? (
          <View style={themed($finishSection)}>
            <Text
              size="xxs"
              weight="semiBold"
              style={themed($sectionLabel)}
              tx="decks:collection.finishLabel"
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={themed($finishRail)}
            >
              {finishOptions.map((option) => {
                const isSelected = option.variant
                  ? activeVariant?.toLowerCase() === option.variant.toLowerCase()
                  : !activeVariant && finish === option.finish
                return (
                  <ChoiceButton
                    key={option.key}
                    compact
                    tx={option.variant ? undefined : `decks:cardScan.finish.${option.finish}`}
                    text={option.variant}
                    selected={isSelected}
                    onPress={() => {
                      setConditionOpen(false)
                      const nextVariant = option.variant
                      setVariantTouched(true)
                      setSelectedVariant(nextVariant)
                      setFinish(option.finish)
                      const anchorId = draftPrintingId ?? selectedPrintingId
                      const anchorPrinting = anchorId
                        ? printings.find((item) => item.printingId === anchorId)
                        : undefined
                      const prioritized = sortPrintingsForPicker(
                        game,
                        shownPrintings,
                        anchorId,
                        anchorPrinting,
                      )
                      const nextGroups = groupPrintingsByFinish(
                        prioritized,
                        option.finish,
                        nextVariant,
                        finishes,
                        game,
                      )
                      const activeGroup = nextGroups.find((group) => group.isActive)
                      if (
                        activeGroup &&
                        activeGroup.printings.length > 0 &&
                        !activeGroup.printings.some((item) => item.printingId === draftPrintingId)
                      ) {
                        const nextPrinting = pickPrintingForFinish(
                          game,
                          anchorPrinting,
                          activeGroup.printings,
                          nextVariant,
                        )
                        if (nextPrinting) setDraftPrintingId(nextPrinting.printingId)
                      }
                    }}
                  />
                )
              })}
            </ScrollView>
          </View>
        ) : null}

        {showFilter || choosesCopy ? (
          <View
            style={themed($controlsRow)}
            onLayout={(event) =>
              setConditionRowBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height)
            }
          >
            {showFilter ? (
              <View style={$filterWrap}>
                <TextField
                  testID="printing-filter-input"
                  placeholderTx="decks:collection.filterPrintings"
                  accessibilityLabel={translate("decks:collection.filterPrintings")}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  clearable
                  value={filter}
                  onFocus={() => setConditionOpen(false)}
                  onChangeText={setFilter}
                />
              </View>
            ) : null}
            {choosesCopy ? (
              <TouchableOpacity
                testID="printing-condition-trigger"
                accessibilityRole="button"
                accessibilityLabel={translate("decks:collection.conditionLabel")}
                accessibilityState={{ expanded: conditionOpen }}
                style={[
                  themed($conditionTrigger),
                  !showFilter && $conditionTriggerFull,
                  conditionOpen && themed($conditionTriggerOpen),
                ]}
                onPress={() => setConditionOpen((open) => !open)}
              >
                <Text size="xs" tone="dim" numberOfLines={1} tx="decks:collection.conditionLabel" />
                <View style={$conditionValueRow}>
                  <Text
                    size="sm"
                    weight="semiBold"
                    numberOfLines={1}
                    text={
                      showFilter
                        ? translate(`decks:cardScan.condition.${condition}`)
                        : `${translate(`decks:cardScan.conditionName.${condition}`)} (${translate(`decks:cardScan.condition.${condition}`)})`
                    }
                  />
                  <View style={conditionOpen ? $chevronUp : undefined}>
                    <Icon icon="chevronDown" size={16} color={theme.colors.textDim} />
                  </View>
                </View>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <PrintingList
          game={game}
          layout="grid"
          fill={isFullSheet}
          printings={listSections ? undefined : shownPrintings}
          sections={listSections}
          selectedPrintingId={previewPrinting?.printingId}
          header={children}
          empty={
            filter.trim() && printings.length > 0 ? (
              <Text
                size="sm"
                style={{ color: theme.colors.textDim }}
                tx="decks:collection.noMatchingPrintings"
              />
            ) : (
              <Text
                size="sm"
                style={{ color: theme.colors.textDim }}
                tx="decks:collection.noPrintings"
              />
            )
          }
          priceCents={priceCentsForPrinting}
          finishOf={resolveFinishForPrinting}
          onPick={(item) => {
            setConditionOpen(false)
            if (!choosesCopy) {
              commitPick(item)
              return
            }
            const matchedGroup = finishGroups?.find((group) =>
              group.printings.some((printing) => printing.printingId === item.printingId),
            )
            const pickedFinish =
              matchedGroup && !matchedGroup.isActive ? matchedGroup.finish : undefined
            if (commitOnSelect) {
              commitPick(item, pickedFinish)
              return
            }
            setDraftPrintingId(item.printingId)
            if (pickedFinish) {
              setFinish(pickedFinish)
              setSelectedVariant(copyVariant(item, pickedFinish, game))
              setVariantTouched(true)
            }
          }}
        />
        {choosesCopy &&
        previewPrinting &&
        (!commitOnSelect ||
          finish !== initialFinish ||
          condition !== initialCondition ||
          (draftPrintingId !== undefined && draftPrintingId !== selectedPrintingId)) ? (
          <Button
            testID="printing-picker-confirm"
            preset="primary"
            tx="common:save"
            onPress={() => commitPick(previewPrinting)}
          />
        ) : null}
        {conditionOpen ? (
          <>
            <Pressable
              testID="printing-condition-backdrop"
              style={$conditionBackdrop}
              accessibilityRole="button"
              accessibilityLabel={translate("common:close")}
              onPress={() => setConditionOpen(false)}
            />
            <View
              testID="printing-condition-menu"
              style={[
                themed($conditionMenu),
                {
                  top: conditionRowBottom + 6,
                  width: showFilter
                    ? Math.min(264, Math.max(220, containerWidth || 264))
                    : containerWidth || "100%",
                },
              ]}
            >
              {CONDITIONS.map((option) => {
                const selected = option === condition
                const cents = conditionPrices.get(option)
                const shortCode = translate(`decks:cardScan.condition.${option}`)
                const fullName = translate(`decks:cardScan.conditionName.${option}`)
                return (
                  <TouchableOpacity
                    key={option}
                    testID={`printing-condition-option-${option}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={[themed($conditionOption), selected && themed($conditionOptionSelected)]}
                    onPress={() => {
                      setCondition(option)
                      setConditionOpen(false)
                    }}
                  >
                    <View style={$conditionOptionLabel}>
                      <Text
                        size="sm"
                        weight={selected ? "semiBold" : "medium"}
                        numberOfLines={1}
                        text={fullName}
                      />
                      <Text size="xs" tone="dim" text={shortCode} />
                    </View>
                    {cents !== undefined ? (
                      <Text
                        size="xs"
                        weight="semiBold"
                        style={[$tabular, selected && { color: theme.colors.tint }]}
                        text={formatCurrency(cents, "USD")}
                      />
                    ) : null}
                  </TouchableOpacity>
                )
              })}
            </View>
          </>
        ) : null}
        {zoomingPreview && previewImageUrl ? (
          <DialogCard
            visible
            embedded
            onClose={() => setZoomingPreview(false)}
            dialogTestID="printing-picker-zoom"
            backdropAccessibilityLabel={translate("common:close")}
          >
            <View style={themed($zoomBody)}>
              <View style={$zoomFrame}>
                <CardImage
                  game={game}
                  source={previewImageUrl}
                  style={$zoomImage}
                  accessibilityLabel={cardName}
                />
                {choosesCopy ? (
                  <CardFinishOverlay
                    finish={previewFinish}
                    variant={previewVariant}
                    width={ZOOM_IMAGE_WIDTH}
                    height={ZOOM_IMAGE_HEIGHT}
                    badgeSize={32}
                  />
                ) : null}
              </View>
              <Button preset="primary" tx="common:done" onPress={() => setZoomingPreview(false)} />
            </View>
          </DialogCard>
        ) : null}
      </View>
    </Sheet>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexShrink: 1,
  gap: spacing.xs,
  position: "relative",
})
const $containerFull: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.xs,
  position: "relative",
})
const $compactHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $previewInfo: ViewStyle = {
  flex: 1,
  minWidth: 0,
  gap: 2,
}
const $headerRight: ViewStyle = {
  alignItems: "flex-end",
  flexShrink: 0,
  gap: 4,
}
const $zoomChip: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: 3,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.palette.neutral200,
})
const $changeCardButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignSelf: "flex-start",
  flexDirection: "row",
  alignItems: "center",
  gap: 5,
  marginTop: 4,
  minHeight: 32,
  paddingHorizontal: spacing.xs,
  borderRadius: radius.full,
  borderWidth: 1,
})
const $finishSection: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
})
const $sectionLabel: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: 0.6,
})
const $finishRail: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingEnd: spacing.sm,
})
const $controlsRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "stretch",
  gap: spacing.xs,
})
const $filterWrap: ViewStyle = { flex: 1, minWidth: 0 }
const $conditionTrigger: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.palette.neutral200,
})
const $conditionTriggerFull: ViewStyle = { flex: 1 }
const $conditionTriggerOpen: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
})
const $conditionValueRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 4,
}
const $chevronUp: ViewStyle = { transform: [{ rotate: "180deg" }] }
const $conditionBackdrop: ViewStyle = {
  position: "absolute",
  top: 0,
  bottom: 0,
  start: 0,
  end: 0,
  zIndex: 10,
}
const $conditionMenu: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  position: "absolute",
  end: 0,
  zIndex: 11,
  backgroundColor: colors.palette.neutral200,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  padding: spacing.xs,
  gap: 2,
  shadowColor: "#000000",
  shadowOpacity: 0.45,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 8 },
  elevation: 12,
})
const $conditionOption: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 42,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderRadius: radius.sm,
})
const $conditionOptionSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.surface,
  borderWidth: 1,
  borderColor: colors.tint,
})
const $conditionOptionLabel: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: "row",
  alignItems: "baseline",
  gap: 6,
}
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $zoomBody: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.md,
})
const ZOOM_IMAGE_WIDTH = 240
const ZOOM_IMAGE_HEIGHT = Math.round((ZOOM_IMAGE_WIDTH * 88) / 63)
const $zoomFrame: ViewStyle = {
  position: "relative",
  width: ZOOM_IMAGE_WIDTH,
  height: ZOOM_IMAGE_HEIGHT,
}
const $zoomImage: ImageStyle = {
  width: ZOOM_IMAGE_WIDTH,
  height: ZOOM_IMAGE_HEIGHT,
  borderRadius: radius.lg,
}
