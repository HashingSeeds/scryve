import { useMemo, useState, type ReactElement } from "react"
import { TouchableOpacity, useWindowDimensions, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"

import { CardImage } from "@/components/CardImage"
import { List } from "@/components/List"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text, type TextProps } from "@/components/Text"
import { formatCurrency, joinParts } from "@/i18n/format"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { CardFinishOverlay } from "./CardFinishOverlay"
import { MissingPrice } from "./MissingPrice"
import type { CardFinish } from "../../../convex/lib/cardPricing"

export interface PrintingListSection {
  key: string
  title?: string
  finish?: CardFinish
  variant?: string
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
      finish?: CardFinish
      variant?: string
      finishLabel?: string
      muted?: boolean
    }
  | {
      kind: "single"
      key: string
      printing: CatalogPrinting
      finish?: CardFinish
      variant?: string
      finishLabel?: string
      muted?: boolean
    }
  | {
      kind: "pair"
      key: string
      items: readonly CatalogPrinting[]
      finish?: CardFinish
      variant?: string
      finishLabel?: string
      muted?: boolean
    }

type PriceTextProps = Pick<TextProps, "size" | "weight">
const TILE_PRICE: PriceTextProps = { size: "xs", weight: "semiBold" }
const SINGLE_PRICE: PriceTextProps = { size: "md", weight: "semiBold" }
const ROW_PRICE: PriceTextProps = { weight: "medium" }

export function PrintingList({
  game,
  printings,
  sections,
  layout = "list",
  fill = false,
  selectedPrintingId,
  priceCents,
  finishOf,
  disabled,
  onPick,
  header,
  empty,
}: {
  game: string
  printings?: readonly CatalogPrinting[]
  sections?: readonly PrintingListSection[]
  layout?: "list" | "grid"
  fill?: boolean
  selectedPrintingId?: string
  /** why: left out, the list shows no prices at all, not even a missing one. */
  priceCents?: (printing: CatalogPrinting) => number | undefined
  // why: the store checkout passes one store's prices, so it leaves this out and never names a different store.
  finishOf?: (printing: CatalogPrinting) => CardFinish
  disabled?: (printing: CatalogPrinting) => boolean
  onPick: (printing: CatalogPrinting) => void
  header?: ReactElement
  empty?: ReactElement
}) {
  const { themed, theme } = useAppTheme()
  const { width: windowWidth } = useWindowDimensions()
  const [listWidth, setListWidth] = useState(0)
  const effectiveListWidth = listWidth > 0 ? listWidth : windowWidth
  const gridContentWidth = Math.max(200, effectiveListWidth - theme.spacing.lg * 2)
  const gridTileWidth = Math.floor((gridContentWidth - theme.spacing.xs) / 2)
  const gridArtWidth = Math.max(72, gridTileWidth - theme.spacing.xs * 2 - 4)
  const gridArtHeight = Math.round((gridArtWidth * 88) / 63)
  const rows = useMemo<PrintingListRow[]>(() => {
    const pushPrintings = (
      out: PrintingListRow[],
      list: readonly CatalogPrinting[],
      meta: {
        finish?: CardFinish
        variant?: string
        finishLabel?: string
        muted?: boolean
        single?: boolean
      },
    ) => {
      if (layout === "grid") {
        if (meta.single && list.length === 1) {
          out.push({
            kind: "single",
            key: list[0].printingId,
            printing: list[0],
            finish: meta.finish,
            variant: meta.variant,
            finishLabel: meta.finishLabel,
            muted: meta.muted,
          })
          return
        }
        for (let i = 0; i < list.length; i += 2) {
          const pair = list.slice(i, i + 2)
          out.push({
            kind: "pair",
            key: pair.map((item) => item.printingId).join(":"),
            items: pair,
            finish: meta.finish,
            variant: meta.variant,
            finishLabel: meta.finishLabel,
            muted: meta.muted,
          })
        }
        return
      }
      for (const printing of list) {
        out.push({
          kind: "printing",
          key: printing.printingId,
          printing,
          finish: meta.finish,
          variant: meta.variant,
          finishLabel: meta.finishLabel,
          muted: meta.muted,
        })
      }
    }

    if (sections) {
      const totalCount = sections.reduce((sum, s) => sum + s.printings.length, 0)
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
        pushPrintings(out, section.printings, {
          finish: section.finish,
          variant: section.variant,
          finishLabel: section.finishLabel,
          muted: section.muted,
          single: totalCount === 1,
        })
        renderedAny = true
      }
      return out
    }
    const flat = printings ?? []
    const out: PrintingListRow[] = []
    pushPrintings(out, flat, { single: flat.length === 1 })
    return out
  }, [sections, printings, layout])

  function renderPrice(item: CatalogPrinting, textProps: PriceTextProps) {
    if (!priceCents || disabled?.(item)) return null
    const cents = priceCents(item)
    if (cents !== undefined)
      return <Text {...textProps} style={$price} text={formatCurrency(cents, "USD")} />
    if (finishOf)
      return (
        <MissingPrice
          {...textProps}
          stacked
          style={$price}
          game={game}
          printingId={item.printingId}
          finish={finishOf(item)}
        />
      )
    return <Text {...textProps} tone="dim" style={$price} tx="decks:collection.noPrice" />
  }

  function renderGridTile(
    item: CatalogPrinting,
    finish: CardFinish | undefined,
    variant: string | undefined,
    muted: boolean | undefined,
  ) {
    const off = disabled?.(item) ?? false
    const selected = item.printingId === selectedPrintingId
    return (
      <TouchableOpacity
        key={item.printingId}
        testID={`printing-option-${item.printingId}`}
        accessibilityRole="button"
        accessibilityState={{ disabled: off, selected }}
        disabled={off}
        style={[
          themed($gridCard),
          { width: gridTileWidth },
          selected && themed($selectedRow),
          off && $disabledRow,
          !off && muted && $otherFinishRow,
        ]}
        onPress={() => onPick(item)}
      >
        <View style={$gridArtWrap}>
          <View style={[$artFrame, { width: gridArtWidth, height: gridArtHeight }]}>
            <CardImage
              game={game}
              source={item.imageUrl ?? item.smallImageUrl}
              style={{ width: gridArtWidth, height: gridArtHeight }}
              accessibilityLabel={item.name}
            />
            <CardFinishOverlay
              finish={finish}
              variant={variant}
              width={gridArtWidth}
              height={gridArtHeight}
            />
          </View>
        </View>
        <Text
          size="xs"
          weight="medium"
          numberOfLines={1}
          text={joinParts([item.setName ?? item.setCode.toUpperCase(), item.variant])}
        />
        <View style={$gridMetaRow}>
          <Text
            size="xxs"
            tone="dim"
            numberOfLines={1}
            style={$gridCode}
            text={joinParts([
              item.setCode.toUpperCase(),
              item.collectorNumber ? `#${item.collectorNumber}` : undefined,
            ])}
          />
          {renderPrice(item, TILE_PRICE)}
        </View>
      </TouchableOpacity>
    )
  }

  const estimatedItemSize =
    layout === "grid"
      ? rows.length === 1 && rows[0].kind === "single"
        ? SINGLE_CARD_ESTIMATED_HEIGHT
        : gridArtHeight + GRID_TILE_CHROME_HEIGHT
      : LIST_ROW_ESTIMATED_HEIGHT
  const finishKey = sections
    ? sections
        .map((section) => `${section.key}:${section.finish ?? ""}:${section.variant ?? ""}`)
        .join("|")
    : ""
  const extraData = useMemo(
    () => ({ selectedPrintingId, gridTileWidth, finishKey, priceCents }),
    [selectedPrintingId, gridTileWidth, finishKey, priceCents],
  )

  return (
    <List
      testID="printing-list"
      data={rows}
      extraData={extraData}
      keyExtractor={(row) => (row.kind === "header" ? `header:${row.key}` : row.key)}
      getItemType={(row) => row.kind}
      estimatedItemSize={estimatedItemSize}
      style={themed(fill ? $sheetListFill : $sheetScroll)}
      contentContainerStyle={themed($sheetScrollContent)}
      onLayout={
        layout === "grid"
          ? (event) => {
              const next = event.nativeEvent.layout.width
              if (next > 0 && Math.abs(next - effectiveListWidth) > 1) setListWidth(next)
            }
          : undefined
      }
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
        if (row.kind === "pair") {
          return (
            <View style={themed($gridRow)}>
              {row.items.map((item) => renderGridTile(item, row.finish, row.variant, row.muted))}
              {row.items.length === 1 ? <View style={{ width: gridTileWidth }} /> : null}
            </View>
          )
        }
        if (row.kind === "single") {
          const item = row.printing
          const off = disabled?.(item) ?? false
          const selected = item.printingId === selectedPrintingId
          return (
            <TouchableOpacity
              testID={`printing-option-${item.printingId}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: off, selected }}
              disabled={off}
              style={[
                themed($singleCard),
                selected && themed($selectedRow),
                off && $disabledRow,
                !off && row.muted && $otherFinishRow,
              ]}
              onPress={() => onPick(item)}
            >
              <View style={[$artFrame, $singleArtFrame]}>
                <CardImage
                  game={game}
                  source={item.imageUrl ?? item.smallImageUrl}
                  style={$singleArt}
                  accessibilityLabel={item.name}
                />
                <CardFinishOverlay
                  finish={row.finish}
                  variant={row.variant}
                  width={SINGLE_ART_WIDTH}
                  height={SINGLE_ART_HEIGHT}
                  badgeSize={24}
                />
              </View>
              <View style={$singleMeta}>
                <Text
                  size="sm"
                  weight="semiBold"
                  numberOfLines={2}
                  text={joinParts([item.setName ?? item.setCode.toUpperCase(), item.variant])}
                />
                <Text
                  size="xs"
                  tone="dim"
                  text={joinParts([
                    item.setCode.toUpperCase(),
                    item.collectorNumber ? `#${item.collectorNumber}` : undefined,
                    item.rarity ?? "",
                  ])}
                />
                {renderPrice(item, SINGLE_PRICE)}
                {row.finishLabel ? (
                  <Text
                    size="xs"
                    weight="semiBold"
                    style={{ color: theme.colors.tint }}
                    text={row.finishLabel}
                  />
                ) : null}
              </View>
            </TouchableOpacity>
          )
        }
        const item = row.printing
        const off = disabled?.(item) ?? false
        const price = renderPrice(item, ROW_PRICE)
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
            {price || row.finishLabel ? (
              <View style={$trailing}>
                {price}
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

const LIST_ROW_ESTIMATED_HEIGHT = 84
const SINGLE_CARD_ESTIMATED_HEIGHT = 175
const GRID_TILE_CHROME_HEIGHT = 56

// why: `$sheetScroll` sets `flexGrow: 0`, which overrides `flex: 1` in Yoga and collapses a full-height list to 0.
const $sheetListFill: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  marginHorizontal: -spacing.lg,
})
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
const $gridRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
  marginBottom: spacing.xs,
})
const $gridCard: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexShrink: 0,
  gap: spacing.xxs,
  padding: spacing.xs,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.palette.neutral200,
})
const $gridArtWrap: ViewStyle = { alignItems: "center" }
const $artFrame: ViewStyle = { position: "relative" }
const $gridMetaRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 4,
}
const $gridCode: TextStyle = { flexShrink: 1 }
const $singleCard: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  padding: spacing.sm,
  marginBottom: spacing.xs,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.palette.neutral200,
})
const SINGLE_ART_WIDTH = 108
const SINGLE_ART_HEIGHT = 151
const $singleArtFrame: ViewStyle = {
  width: SINGLE_ART_WIDTH,
  height: SINGLE_ART_HEIGHT,
}
const $singleArt: ImageStyle = {
  width: SINGLE_ART_WIDTH,
  height: SINGLE_ART_HEIGHT,
  borderRadius: radius.sm,
}
const $singleMeta: ViewStyle = { flex: 1, minWidth: 0, gap: 4 }
const $selectedRow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  borderWidth: 1.5,
})
const $disabledRow: ViewStyle = { opacity: 0.45 }
const $otherFinishRow: ViewStyle = { opacity: 0.72 }
const $thumb: ImageStyle = { width: 48, height: 67 }
// why: `flex: 1` alone sized this column to its text, pushing large prices past the row edge.
const $meta: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }
const $trailing: ViewStyle = { alignItems: "flex-end", flexShrink: 0, gap: 2 }
const $price: TextStyle = { flexShrink: 0, fontVariant: ["tabular-nums"] }
