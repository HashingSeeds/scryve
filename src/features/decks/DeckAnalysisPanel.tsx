import { useEffect, useMemo, useRef, useState } from "react"
import { ScrollView, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import {
  analysisToneColor,
  analyzeSystemDeck,
  type AnalysisCompositionBlock,
  type AnalysisCurveBlock,
  type AnalysisLine,
  type AnalysisLinesBlock,
  type AnalysisOddsBlock,
  type AnalysisTableBlock,
  type DeckAnalysisReport,
} from "./analysis"
import type { DeckCard } from "./deckCards"
import { SampleHandPanel } from "./SampleHandPanel"
import { useDeckCardDetails } from "./useDeckCardDetails"
import { systemDefinition } from "../../../convex/lib/systems"

const CURVE_HEIGHT = 72

export function useDeckAnalysis(game: string, format: string, cards: DeckCard[]) {
  const config = systemDefinition(game)?.deckAnalysis
  const enabled = Boolean(config)
  const { detailsFor, detailsPending } = useDeckCardDetails(game, cards, enabled, format)
  return useMemo(() => {
    if (!config) return undefined
    const analysis = analyzeSystemDeck({ game, format, cards, details: detailsFor })
    return analysis
      ? { detailsFor, detailsPending, groupByType: Boolean(config.groupByType), analysis }
      : undefined
  }, [config, game, cards, format, detailsFor, detailsPending])
}

type SheetTab = "overview" | "hand"

export function DeckAnalysisSheet({
  visible,
  initialTab,
  analysis,
  cards,
  detailsFor,
  onClose,
  onChooseCommander,
}: {
  visible: boolean
  /** why: the deck page's Hand button opens straight to a dealt hand. */
  initialTab?: SheetTab
  analysis: DeckAnalysisReport
  cards?: readonly DeckCard[]
  detailsFor?: (card: DeckCard) => FocusedCardDetails | undefined
  onClose: () => void
  onChooseCommander?: () => void
}) {
  const { themed } = useAppTheme()
  const [tab, setTab] = useState<SheetTab>(initialTab ?? "overview")
  const [handMounted, setHandMounted] = useState(initialTab === "hand")
  const [openedOn, setOpenedOn] = useState(initialTab)
  if (visible && initialTab && initialTab !== openedOn) {
    setOpenedOn(initialTab)
    setTab(initialTab)
    if (initialTab === "hand") setHandMounted(true)
  }
  // why: card search is a Modal, which iOS refuses to present while this sheet is still leaving.
  const afterClose = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    if (!visible) {
      setTab("overview")
      setHandMounted(false)
      setOpenedOn(undefined)
    }
  }, [visible])

  const selectTab = (next: SheetTab) => {
    if (next === "hand") setHandMounted(true)
    setTab(next)
  }

  const canSampleHand = cards !== undefined && detailsFor !== undefined

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={() => {
        const run = afterClose.current
        afterClose.current = undefined
        run?.()
      }}
      size="full"
      edgeToEdge
      testID="deck-analysis-sheet"
    >
      <View style={themed($sheetHeader)}>
        <Text preset="subheading" tx="decks:build.analysis" />
        <TextAction testID="close-deck-analysis" tx="common:close" onPress={onClose} />
      </View>
      {canSampleHand ? (
        <View style={themed($sheetTabs)}>
          <Tabs
            testID="deck-analysis-tabs"
            tabs={[
              { id: "overview", label: translate("decks:analysis.overview") },
              { id: "hand", label: translate("decks:analysis.sampleHand") },
            ]}
            selectedId={tab}
            onSelect={selectTab}
          />
        </View>
      ) : null}
      <ScrollView nestedScrollEnabled contentContainerStyle={themed($sheetContent)}>
        {visible && handMounted && canSampleHand ? (
          <View style={tab === "hand" ? undefined : $hiddenTab}>
            <SampleHandPanel
              game={analysis.game}
              format={analysis.format}
              cards={cards}
              detailsFor={detailsFor}
            />
          </View>
        ) : null}
        {tab === "overview" || !canSampleHand ? (
          <DeckAnalysisPanel
            analysis={analysis}
            onChooseCommander={
              onChooseCommander &&
              (() => {
                afterClose.current = onChooseCommander
                onClose()
              })
            }
          />
        ) : null}
      </ScrollView>
    </Sheet>
  )
}

export function DeckAnalysisPanel({
  analysis,
  onChooseCommander,
}: {
  analysis: DeckAnalysisReport
  onChooseCommander?: () => void
}) {
  const { themed } = useAppTheme()

  return (
    <View testID="deck-analysis" style={themed($panel)}>
      {analysis.incomplete || analysis.needsCommander ? (
        <View style={themed($group)}>
          {analysis.incomplete ? (
            <Text
              size="xs"
              tone="dim"
              tx="decks:analysis.incomplete"
              txOptions={analysis.incomplete}
              testID="deck-analysis-incomplete"
            />
          ) : null}
          {analysis.needsCommander ? (
            <View style={$row}>
              <Text
                size="xs"
                tone="dim"
                tx="decks:analysis.noCommander"
                testID="deck-analysis-no-commander"
              />
              {onChooseCommander ? (
                <TextAction
                  testID="deck-analysis-choose-commander"
                  accessibilityLabel={translate("decks:cardRow.chooseCommander")}
                  tx="decks:cardRow.choose"
                  size="xs"
                  style={$choose}
                  onPress={onChooseCommander}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {analysis.blocks.map((block, index) => {
        switch (block.kind) {
          case "curve":
            return <CurveBlock key={`curve-${index}`} block={block} />
          case "composition":
            return <CompositionBlock key={`comp-${index}`} block={block} />
          case "table":
            return <TableBlock key={`table-${index}`} block={block} />
          case "lines":
            return <LinesBlock key={`lines-${index}`} block={block} />
          case "odds":
            return <OddsBlock key={`odds-${index}`} block={block} />
        }
      })}

      {analysis.missing > 0 ? (
        <Text
          size="xs"
          tone="dim"
          tx="decks:analysis.missing"
          txOptions={{ count: analysis.missing }}
          testID="deck-analysis-missing"
        />
      ) : null}
      {analysis.credit ? <Text size="xxs" tone="dim" text={analysis.credit} /> : null}
    </View>
  )
}

function CurveBlock({ block }: { block: AnalysisCurveBlock }) {
  const { themed, theme } = useAppTheme()
  const totals = block.buckets.map((bucket) =>
    bucket.segments.reduce((sum, segment) => sum + segment.count, 0),
  )
  const tallest = Math.max(1, ...totals)

  return (
    <View style={themed($group)}>
      <SectionHeader
        label={block.title}
        action={
          block.meta ? (
            <Text size="meta" tone="dim" style={$tabular} text={block.meta} />
          ) : undefined
        }
      />
      <View style={themed($curve)} testID={block.testID}>
        {block.buckets.map((bucket, index) => {
          const total = totals[index] ?? 0
          const nonZero = bucket.segments.filter((segment) => segment.count > 0)
          const barHeight =
            total > 0 ? Math.max(3, Math.round((total / tallest) * CURVE_HEIGHT)) : 0
          return (
            <View key={`${bucket.label}-${index}`} style={themed($column)}>
              <Text size="xxs" tone="dim" style={$tabular} text={total > 0 ? total : ""} />
              {total > 0 ? (
                <View style={[$barStack, { height: barHeight }]}>
                  {[...nonZero].reverse().map((segment, segIndex) => (
                    <View
                      key={`${segment.tone}-${segIndex}`}
                      style={{
                        flex: segment.count,
                        backgroundColor: analysisToneColor(theme, segment.tone),
                      }}
                    />
                  ))}
                </View>
              ) : (
                <View style={themed($barEmpty)} />
              )}
              <Text size="xxs" tone="dim" style={$tabular} text={bucket.label} />
            </View>
          )
        })}
      </View>
      {block.legend.length > 0 ? (
        <View style={themed($legend)}>
          {block.legend.map((entry) => (
            <View key={entry.label} style={$legendItem}>
              <View style={[$swatch, { backgroundColor: analysisToneColor(theme, entry.tone) }]} />
              <Text size="xxs" tone="dim" style={$tabular} text={entry.label} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function CompositionBlock({ block }: { block: AnalysisCompositionBlock }) {
  const { themed, theme } = useAppTheme()
  const nonZero = block.items.filter((item) => item.count > 0)
  const hasDetails = block.items.some((item) => Boolean(item.detail))

  return (
    <View style={themed($group)} testID={block.testID}>
      <SectionHeader
        label={block.title}
        action={
          block.meta ? (
            <Text size="meta" tone="dim" style={$tabular} text={block.meta} />
          ) : undefined
        }
      />
      {nonZero.length > 0 ? (
        <View style={themed($segBar)}>
          {nonZero.map((item) => (
            <View
              key={item.label}
              style={{
                flex: item.count,
                backgroundColor: analysisToneColor(theme, item.tone),
              }}
            />
          ))}
        </View>
      ) : null}
      <View style={hasDetails ? themed($compList) : themed($compGrid)}>
        {block.items.map((item) => (
          <View key={item.label} style={hasDetails ? $between : $compCell}>
            <View style={[$flex, $row]}>
              <View style={[$dot, { backgroundColor: analysisToneColor(theme, item.tone) }]} />
              <View style={$flex}>
                <Text size="sm" numberOfLines={1} text={item.label} />
                {item.detail ? (
                  <Text size="xxs" tone="dim" numberOfLines={1} text={item.detail} />
                ) : null}
              </View>
            </View>
            <Text size="sm" weight="medium" style={$tabular} text={item.count} />
          </View>
        ))}
      </View>
    </View>
  )
}

function TableBlock({ block }: { block: AnalysisTableBlock }) {
  const { themed, theme } = useAppTheme()
  return (
    <View style={themed($group)} testID={block.testID}>
      <View style={$colorRow}>
        <Text preset="sectionLabel" text={block.columns[0]} style={$flex} />
        <Text preset="sectionLabel" style={$cell} text={block.columns[1]} />
        <Text preset="sectionLabel" style={$cell} text={block.columns[2]} />
      </View>
      {block.rows.map((row) => (
        <View key={row.label} style={$colorRow} testID={row.testID}>
          <View style={[$flex, $row]}>
            {row.tone ? (
              <View style={[$dot, { backgroundColor: analysisToneColor(theme, row.tone) }]} />
            ) : null}
            <Text size="sm" text={row.label} />
          </View>
          <Text size="sm" style={[$cell, $tabular]} text={row.values[0]} />
          <Text size="sm" style={[$cell, $tabular]} text={row.values[1]} />
        </View>
      ))}
      {block.lines?.length ? (
        <View style={themed($subLines)}>
          {block.lines.map((line) => (
            <Line key={line.label} line={line} />
          ))}
        </View>
      ) : null}
    </View>
  )
}

function LinesBlock({ block }: { block: AnalysisLinesBlock }) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($group)} testID={block.testID}>
      {block.title ? <SectionHeader label={block.title} /> : null}
      {block.lines.map((line) => (
        <Line key={line.label} line={line} />
      ))}
    </View>
  )
}

function OddsBlock({ block }: { block: AnalysisOddsBlock }) {
  const { themed } = useAppTheme()
  const rows: AnalysisOddsBlock["cells"][number][][] = []
  const perRow = block.cells.length <= 5 ? block.cells.length : 3
  for (let index = 0; index < block.cells.length; index += perRow) {
    rows.push(block.cells.slice(index, index + perRow))
  }
  return (
    <View style={themed($group)} testID={block.testID}>
      <SectionHeader label={block.title} />
      <View style={themed($oddsRows)}>
        {rows.map((cells, rowIndex) => (
          <View key={rowIndex} style={$oddsRow}>
            {cells.map(({ label, value }) => (
              <View key={label} style={$flex}>
                <Text size="xxs" tone="dim" text={label} />
                <Text size="sm" weight="medium" style={$tabular} text={value} />
              </View>
            ))}
          </View>
        ))}
      </View>
      {block.note ? <Text size="xs" tone="dim" text={block.note} /> : null}
    </View>
  )
}

function Line({ line }: { line: AnalysisLine }) {
  const { themed } = useAppTheme()
  return (
    <View style={$between} testID={line.testID}>
      <Text size="sm" tone="dim" text={line.label} style={$flex} />
      <Text
        size="sm"
        weight="medium"
        style={[
          $tabular,
          line.tone === "good" ? themed($good) : line.tone === "warn" ? themed($warn) : undefined,
        ]}
        text={line.value}
      />
    </View>
  )
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $row: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6 }
const $oddsRow: ViewStyle = { flexDirection: "row", alignItems: "flex-start", gap: 8 }
const $between: ViewStyle = {
  flexDirection: "row",
  justifyContent: "space-between",
  alignItems: "baseline",
  gap: 8,
}
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $dot: ViewStyle = { width: 8, height: 8, borderRadius: radius.full, flexShrink: 0 }
const $swatch: ViewStyle = { width: 8, height: 8, borderRadius: radius.xxs, flexShrink: 0 }
const $legendItem: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 5 }
const $barStack: ViewStyle = {
  alignSelf: "stretch",
  borderTopStartRadius: radius.xxs,
  borderTopEndRadius: radius.xxs,
  overflow: "hidden",
}
const $panel: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.md,
  gap: spacing.lg,
})
const $group: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $subLines: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.xs,
  gap: spacing.xs,
})
const $oddsRows: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $choose: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $curve: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "flex-end",
  gap: spacing.xs,
})
const $column: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "flex-end",
  gap: spacing.xxxs,
  minHeight: CURVE_HEIGHT + 32,
})
const $barEmpty: ThemedStyle<ViewStyle> = ({ colors, radius: r }) => ({
  alignSelf: "stretch",
  height: 2,
  backgroundColor: colors.separator,
  borderTopStartRadius: r.xxs,
  borderTopEndRadius: r.xxs,
})
const $legend: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.md,
  paddingTop: spacing.xxxs,
})
const $segBar: ThemedStyle<ViewStyle> = ({ colors, radius: r }) => ({
  height: 6,
  borderRadius: r.full,
  backgroundColor: colors.separator,
  flexDirection: "row",
  overflow: "hidden",
  gap: 1.5,
})
const $compList: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $compGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.md,
  rowGap: spacing.xs,
})
const $compCell: ViewStyle = {
  width: "46%",
  flexDirection: "row",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 6,
}
const $colorRow: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $cell: TextStyle = { width: 64, textAlign: textEnd }
const $good: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $warn: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.warning })
const $sheetHeader: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  marginHorizontal: spacing.lg,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $sheetTabs: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.lg,
})
const $sheetContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.lg,
  paddingBottom: spacing.xl,
})
const $hiddenTab: ViewStyle = { display: "none" }
