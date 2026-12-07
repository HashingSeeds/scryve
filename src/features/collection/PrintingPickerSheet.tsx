import { useMemo, useState, type ReactElement } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { normalizePrintingName, summarizePrintingPrices, useCatalogSync } from "./catalogSync"
import { PrintingList } from "./PrintingList"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

const FINISHES: readonly CardFinish[] = ["nonfoil", "foil", "etched"]
const CONDITIONS: readonly CardCondition[] = ["NM", "LP", "MP", "HP", "DMG"]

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
  const [finish, setFinish] = useState<CardFinish>(initialFinish)
  const [condition, setCondition] = useState<CardCondition>(initialCondition)

  const printings = useMemo(() => {
    if (!visible) return []
    void version
    if (cardId) {
      const resolvedCardId = catalogDb.getPrinting(game, cardId)?.cardId ?? cardId
      const byId = catalogDb.findPrintingsByCardId(game, resolvedCardId)
      if (byId.length > 0) return byId
    }
    return catalogDb.findPrintingsByName(game, normalizePrintingName(cardName))
  }, [visible, game, cardId, cardName, version])

  const priceSummaries = useMemo(() => {
    const result = new Map<string, ReturnType<typeof summarizePrintingPrices>>()
    if (!visible || printings.length === 0) return result
    void version
    const rowsByPrinting = catalogDb.getPricesBatch(
      game,
      printings.map((item) => item.printingId),
    )
    for (const [printingId, rows] of rowsByPrinting) {
      result.set(printingId, summarizePrintingPrices(rows, finish, condition))
    }
    return result
  }, [visible, game, printings, finish, condition, version])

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
              {FINISHES.map((option) => (
                <ChoiceButton
                  key={option}
                  compact
                  tx={`decks:cardScan.finish.${option}`}
                  selected={finish === option}
                  onPress={() => setFinish(option)}
                />
              ))}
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

        <PrintingList
          game={game}
          printings={printings}
          selectedPrintingId={selectedPrintingId}
          header={children}
          empty={
            <Text
              size="sm"
              style={{ color: theme.colors.textDim }}
              tx="decks:collection.noPrintings"
            />
          }
          disabled={(item) =>
            choosesCopy && item.finishes.length > 0 && !item.finishes.includes(finish)
          }
          priceCents={(item) => priceSummaries.get(item.printingId)?.retailCents}
          onPick={(item) => {
            const price = priceSummaries.get(item.printingId) ?? {}
            onPick({
              printing: item,
              finish,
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
