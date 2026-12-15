import { useMemo, type ReactElement } from "react"
import { FlatList, TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"

import { CardImage } from "@/components/CardImage"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { formatCurrency, joinParts } from "@/i18n/format"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

export interface PrintingListSection {
  key: string
  title?: string
  finishLabel?: string
  muted?: boolean
  printings: readonly CatalogPrinting[]
}

type PrintingListRow =
  | { kind: "header"; key: string; title: string; divider: boolean }
  | {
      kind: "printing"
      key: string
      printing: CatalogPrinting
      finishLabel?: string
      muted?: boolean
    }

export function PrintingList({
  game,
  printings,
  sections,
  selectedPrintingId,
  priceCents,
  disabled,
  onPick,
  header,
  empty,
}: {
  game: string
  printings?: readonly CatalogPrinting[]
  sections?: readonly PrintingListSection[]
  selectedPrintingId?: string
  priceCents: (printing: CatalogPrinting) => number | undefined
  disabled?: (printing: CatalogPrinting) => boolean
  onPick: (printing: CatalogPrinting) => void
  header?: ReactElement
  empty?: ReactElement
}) {
  const { themed, theme } = useAppTheme()
  const rows = useMemo<PrintingListRow[]>(() => {
    if (sections) {
      const out: PrintingListRow[] = []
      let renderedAny = false
      for (const section of sections) {
        if (section.printings.length === 0) continue
        if (section.title) {
          out.push({
            kind: "header",
            key: section.key,
            title: section.title,
            divider: renderedAny,
          })
        }
        for (const printing of section.printings) {
          out.push({
            kind: "printing",
            key: printing.printingId,
            printing,
            finishLabel: section.finishLabel,
            muted: section.muted,
          })
        }
        renderedAny = true
      }
      return out
    }
    return (printings ?? []).map((printing) => ({
      kind: "printing",
      key: printing.printingId,
      printing,
    }))
  }, [sections, printings])

  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => (row.kind === "header" ? `header:${row.key}` : row.key)}
      windowSize={5}
      maxToRenderPerBatch={10}
      style={themed($sheetScroll)}
      contentContainerStyle={themed($sheetScrollContent)}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      renderItem={({ item: row }) => {
        if (row.kind === "header") {
          return (
            <View
              testID={`printing-section-${row.key}`}
              style={[themed($sectionHeader), row.divider && themed($sectionDivider)]}
            >
              <Text
                size="xs"
                weight="semiBold"
                style={{ color: theme.colors.textDim }}
                text={row.title}
              />
            </View>
          )
        }
        const item = row.printing
        const off = disabled?.(item) ?? false
        const cents = off ? undefined : priceCents(item)
        return (
          <TouchableOpacity
            testID={`printing-option-${item.printingId}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: off, selected: item.printingId === selectedPrintingId }}
            disabled={off}
            style={[
              themed($row),
              item.printingId === selectedPrintingId && themed($selectedRow),
              off && $disabledRow,
              !off && row.muted && $otherFinishRow,
            ]}
            onPress={() => onPick(item)}
          >
            <CardImage
              game={game}
              source={item.smallImageUrl ?? item.imageUrl}
              compact
              style={$thumb}
              accessibilityLabel={item.name}
            />
            <View style={$meta}>
              <Text
                weight="medium"
                numberOfLines={1}
                text={joinParts([item.setName ?? item.setCode.toUpperCase(), item.variant])}
              />
              <Text
                size="xs"
                style={{ color: theme.colors.textDim }}
                text={joinParts([
                  item.setCode.toUpperCase(),
                  item.collectorNumber ? `#${item.collectorNumber}` : undefined,
                  item.rarity ?? "",
                ])}
              />
            </View>
            {cents !== undefined || row.finishLabel ? (
              <View style={$trailing}>
                {cents !== undefined ? (
                  <Text weight="medium" style={$price} text={formatCurrency(cents, "USD")} />
                ) : null}
                {row.finishLabel ? (
                  <Text
                    size="xxs"
                    weight="semiBold"
                    style={{ color: theme.colors.tint }}
                    text={row.finishLabel}
                  />
                ) : null}
              </View>
            ) : null}
          </TouchableOpacity>
        )
      }}
    />
  )
}

const $sectionHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.xxs,
  paddingBottom: spacing.xxs,
})
const $sectionDivider: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  marginTop: spacing.xs,
  paddingTop: spacing.xs,
  borderTopWidth: 1,
  borderTopColor: colors.border,
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  padding: spacing.xs,
  marginBottom: spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.surface,
})
const $selectedRow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  borderWidth: 1.5,
})
const $disabledRow: ViewStyle = { opacity: 0.45 }
const $otherFinishRow: ViewStyle = { opacity: 0.82 }
const $thumb: ImageStyle = { width: 38, height: 53 }
// why: `flex: 1` alone sized this column to its text, pushing large prices past the row edge.
const $meta: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }
const $trailing: ViewStyle = { alignItems: "flex-end", flexShrink: 0, gap: 2 }
const $price: TextStyle = { flexShrink: 0 }
