import { useEffect, useMemo, useState, type ReactElement } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { listCardPrintings, preferredFinish, pricePrintingSummaries } from "./cardPricing"
import { useCatalogSync } from "./catalogSync"
import {
  isFoilTreatmentVariant,
  pickerFinishOptions,
  sortPrintingsForPicker,
} from "./printingFinishes"
import { PrintingList } from "./PrintingList"
import { systemCommerceCapabilities } from "./systemCapabilities"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

const CONDITIONS: readonly CardCondition[] = ["NM", "LP", "MP", "HP", "DMG"]
// why: a filter field over three printings is noise; long lists are the ones worth filtering.
const PRINT_FILTER_THRESHOLD = 10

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

export function PrintingPickerSheet({
  visible,
  game,
  cardName,
  cardId,
  selectedPrintingId,
  initialFinish = "nonfoil",
  initialCondition = "NM",
  choosesCopy = true,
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
  initialFinish?: CardFinish
  initialCondition?: CardCondition
  // why: a deck picks only the printing; finish and condition describe a collection copy.
  choosesCopy?: boolean
  error?: string
  onPick: (result: PrintingPickResult) => void
  onClose: () => void
  onDismissed?: () => void
  children?: ReactElement
}) {
  const { themed, theme } = useAppTheme()
  const { version } = useCatalogSync(game, visible)
  const systemCaps = systemCommerceCapabilities(game)
  const finishes = systemCaps.finishes
  const [finish, setFinish] = useState<CardFinish>(initialFinish)
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>()
  const [condition, setCondition] = useState<CardCondition>(initialCondition)
  const [filter, setFilter] = useState("")

  const printings = useMemo(() => {
    if (!visible) return []
    void version
    // why: on printing-level games (Pokémon) cardId identifies a single printing, so listing by name lets the user switch across every set printing of that Pokémon.
    return listCardPrintings(
      game,
      systemCaps.printingLevelIdentity ? { name: cardName } : { name: cardName, cardId },
      { cardIdMayBePrinting: true },
    )
  }, [visible, game, cardId, cardName, systemCaps.printingLevelIdentity, version])

  // why: a query or foil-treatment selection for one card must not leak into the next card's sheet.
  useEffect(() => {
    if (!visible) {
      setFilter("")
      setSelectedVariant(undefined)
      return
    }
    const current = selectedPrintingId
      ? printings.find((item) => item.printingId === selectedPrintingId)
      : undefined
    setFinish(initialFinish)
    setSelectedVariant(
      current?.variant && isFoilTreatmentVariant(current.variant) ? current.variant : undefined,
    )
  }, [visible, selectedPrintingId, initialFinish, printings])

  const finishOptions = useMemo(
    () => pickerFinishOptions(printings, finishes),
    [printings, finishes],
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
    const ordered = sortPrintingsForPicker(game, rows, selectedPrintingId)
    if (!selectedVariant) return ordered
    const targetVariant = selectedVariant.toLowerCase()
    const matching = ordered.filter((item) => item.variant?.toLowerCase() === targetVariant)
    const others = ordered.filter((item) => item.variant?.toLowerCase() !== targetVariant)
    return [...matching, ...others]
  }, [game, printings, filter, selectedPrintingId, selectedVariant])

  const activePriceFinish: CardFinish = selectedVariant ? "foil" : finish
  const priceSummaries = useMemo(() => {
    if (!visible || printings.length === 0) return new Map()
    void version
    return pricePrintingSummaries(
      game,
      printings.map((item) => item.printingId),
      activePriceFinish,
      condition,
    )
  }, [visible, game, printings, activePriceFinish, condition, version])

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="printing-picker-sheet"
    >
      <View style={themed($container)}>
        <Text preset="subheading" tx="decks:collection.pickPrinting" />
        <Text size="sm" style={{ color: theme.colors.textDim }} text={cardName} />
        {error ? <AlertNote text={error} /> : null}

        {choosesCopy ? (
          <>
            <View style={themed($pillRow)}>
              {finishOptions.map((option) => {
                const isSelected = option.variant
                  ? selectedVariant?.toLowerCase() === option.variant.toLowerCase()
                  : !selectedVariant && finish === option.finish
                return (
                  <ChoiceButton
                    key={option.key}
                    compact
                    tx={option.variant ? undefined : `decks:cardScan.finish.${option.finish}`}
                    text={option.variant}
                    selected={isSelected}
                    onPress={() => {
                      if (option.variant) {
                        setSelectedVariant(option.variant)
                        setFinish(option.finish)
                      } else {
                        setSelectedVariant(undefined)
                        setFinish(option.finish)
                      }
                    }}
                  />
                )
              })}
            </View>

            <View style={themed($pillRow)}>
              {CONDITIONS.map((option) => (
                <ChoiceButton
                  key={option}
                  compact
                  tx={`decks:cardScan.condition.${option}`}
                  selected={condition === option}
                  onPress={() => setCondition(option)}
                />
              ))}
            </View>
          </>
        ) : null}

        {printings.length > PRINT_FILTER_THRESHOLD ? (
          <TextField
            testID="printing-filter-input"
            placeholderTx="decks:collection.filterPrintings"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearable
            value={filter}
            onChangeText={setFilter}
          />
        ) : null}

        <PrintingList
          game={game}
          printings={shownPrintings}
          selectedPrintingId={selectedPrintingId}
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
          disabled={(item) => {
            if (!choosesCopy) return false
            if (selectedVariant) {
              return item.variant?.toLowerCase() !== selectedVariant.toLowerCase()
            }
            return item.finishes.length > 0 && !item.finishes.includes(finish)
          }}
          priceCents={(item) => priceSummaries.get(item.printingId)?.retailCents}
          onPick={(item) => {
            const pickedFinish = selectedVariant ? preferredFinish(item, "foil") : finish
            const price = priceSummaries.get(item.printingId) ?? {}
            onPick({
              printing: item,
              finish: pickedFinish,
              condition,
              retailCents: price.retailCents,
              buylistCents: price.buylistCents,
            })
          }}
        />
      </View>
    </Sheet>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $pillRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
