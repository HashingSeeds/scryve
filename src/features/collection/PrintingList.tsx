import type { ReactElement } from "react"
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

export function PrintingList({
  game,
  printings,
  selectedPrintingId,
  priceCents,
  disabled,
  onPick,
  header,
  empty,
}: {
  game: string
  printings: readonly CatalogPrinting[]
  selectedPrintingId?: string
  priceCents: (printing: CatalogPrinting) => number | undefined
  disabled?: (printing: CatalogPrinting) => boolean
  onPick: (printing: CatalogPrinting) => void
  header?: ReactElement
  empty?: ReactElement
}) {
  const { themed, theme } = useAppTheme()
  return (
    <FlatList
      data={printings}
      keyExtractor={(item) => item.printingId}
      windowSize={5}
      maxToRenderPerBatch={10}
      style={themed($sheetScroll)}
      contentContainerStyle={themed($sheetScrollContent)}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      renderItem={({ item }) => {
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
            {cents !== undefined ? (
              <Text weight="medium" style={$price} text={formatCurrency(cents, "USD")} />
            ) : null}
          </TouchableOpacity>
        )
      }}
    />
  )
}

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
const $thumb: ImageStyle = { width: 38, height: 53 }
// why: `flex: 1` alone sized this column to its text, pushing large prices past the row edge.
const $meta: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }
const $price: TextStyle = { flexShrink: 0 }
