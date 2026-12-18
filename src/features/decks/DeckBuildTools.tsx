import { useCallback, useRef, type ComponentRef } from "react"
import { TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import Svg, { Circle, Path } from "react-native-svg"

import { Icon, PressableIcon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField, type TextFieldAccessoryProps } from "@/components/TextField"
import { formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import { analysisToneColor, type DeckAnalysisReport, type StripVisual } from "./analysis"
import { CURVE_BUCKETS } from "./deckAnalysis"

const CURVE_HEIGHT = 30
const PENDING_BARS = Array.from({ length: CURVE_BUCKETS }, () => ({ segments: [] }))

export function DeckBuildTools({
  analysis,
  analysisPending,
  findDisabled,
  query,
  onQueryChange,
  onFocus,
  onBlur,
  searching,
  onExitSearch,
  onFind,
  onAnalysis,
}: {
  analysis?: DeckAnalysisReport
  analysisPending?: boolean
  findDisabled?: boolean
  /** why: typed search filters the deck in place, even when adding is off; without it the field stays a button into the full search. */
  query?: string
  onQueryChange?: (text: string) => void
  onFocus?: () => void
  onBlur?: () => void
  /** why: while the player is searching, the header collapses to the field so results stay visible above the keyboard. */
  searching?: boolean
  onExitSearch?: () => void
  /** why: a viewer who cannot add cards gets the filter without a Browse action. */
  onFind?: () => void
  onAnalysis: () => void
}) {
  const { themed, theme } = useAppTheme()
  const inputRef = useRef<ComponentRef<typeof TextField>>(null)
  const filterAccessory = useCallback(
    ({ style }: TextFieldAccessoryProps) => (
      <PressableIcon
        testID="deck-add-cards"
        icon="sliders"
        size={18}
        color={theme.colors.textDim}
        accessibilityRole="button"
        accessibilityLabel={translate("decks:build.browse")}
        accessibilityState={{ disabled: findDisabled }}
        disabled={findDisabled}
        hitSlop={8}
        containerStyle={[style, findDisabled && $disabled]}
        onPress={onFind}
      />
    ),
    [findDisabled, onFind, theme.colors.textDim],
  )
  const ready = analysis && analysis.detailed >= analysis.missing ? analysis : undefined
  const stats = ready
    ? ready.strip.stats
    : (analysis?.strip.stats.map(({ label }) => ({ label, value: undefined })) ?? [
        { label: translate("decks:build.average"), value: undefined },
        { label: translate("decks:analysis.lands"), value: undefined },
        { label: translate("decks:analysis.ramp"), value: undefined },
      ])
  const visual: StripVisual = ready ? ready.strip.visual : { kind: "bars", bars: PENDING_BARS }
  const analysisLabel = formatList([
    translate("decks:build.analysis"),
    ...stats.map(({ label, value }) => formatList([label, value === undefined ? "–" : value])),
  ])

  return (
    <View style={themed($tools)}>
      {!searching && (analysis || analysisPending) ? (
        <TouchableOpacity
          testID="open-deck-analysis"
          accessibilityRole="button"
          accessibilityLabel={analysisLabel}
          accessibilityState={{ disabled: !analysis }}
          disabled={!analysis}
          style={themed($summary)}
          onPress={onAnalysis}
        >
          <View testID="deck-curve-strip" style={themed($summaryStrip)}>
            {visual.kind === "bars" ? <MiniBars visual={visual} /> : <MiniRatio visual={visual} />}
            <View style={themed($stats)}>
              {stats.map(({ label, value }) => (
                <Stat key={label} label={label} value={value} />
              ))}
            </View>
          </View>
          <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
        </TouchableOpacity>
      ) : null}
      {onQueryChange ? (
        <View style={themed($searchRow)}>
          <TextField
            ref={inputRef}
            testID="deck-search-input"
            placeholderTx="decks:build.find"
            value={query}
            onChangeText={onQueryChange}
            onFocus={onFocus}
            onBlur={onBlur}
            autoCapitalize="none"
            autoCorrect={false}
            clearable
            LeftAccessory={SearchAccessory}
            RightAccessory={onFind && !searching ? filterAccessory : undefined}
            containerStyle={themed($searchField)}
          />
          {searching ? (
            <TextAction
              testID="deck-search-done"
              tx="decks:build.done"
              size="xs"
              style={$touch}
              onPress={() => {
                inputRef.current?.blur()
                onExitSearch?.()
              }}
            />
          ) : null}
        </View>
      ) : (
        <TouchableOpacity
          testID="deck-add-cards"
          accessibilityRole="button"
          accessibilityLabel={translate("decks:build.find")}
          accessibilityState={{ disabled: findDisabled }}
          disabled={findDisabled}
          style={[themed($find), findDisabled && $disabled]}
          onPress={onFind}
        >
          <SearchGlyph />
          <Text tone="dim" tx="decks:build.find" />
        </TouchableOpacity>
      )}
    </View>
  )
}

function SearchAccessory({ style }: TextFieldAccessoryProps) {
  const { theme } = useAppTheme()
  return <Icon icon="search" size={18} color={theme.colors.textDim} containerStyle={style} />
}

function SearchGlyph() {
  const { theme } = useAppTheme()
  return (
    <Svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke={theme.colors.textDim}
      strokeWidth={2}
      {...decorativeSvgProps({ accessibilityElementsHidden: true })}
    >
      <Circle cx={11} cy={11} r={7} />
      <Path d="m20 20-3.5-3.5" strokeLinecap="round" />
    </Svg>
  )
}

function MiniBars({ visual }: { visual: Extract<StripVisual, { kind: "bars" }> }) {
  const { themed, theme } = useAppTheme()
  const totals = visual.bars.map((bar) =>
    bar.segments.reduce((sum, segment) => sum + segment.count, 0),
  )
  const tallest = Math.max(1, ...totals)
  return (
    <View style={themed($curve)}>
      {visual.bars.map((bar, index) => {
        const total = totals[index] ?? 0
        if (total <= 0) {
          return <View key={index} style={themed($barEmpty)} />
        }
        const barHeight = Math.max(3, Math.round((total / tallest) * CURVE_HEIGHT))
        const nonZero = bar.segments.filter((segment) => segment.count > 0)
        return (
          <View key={index} style={[$barStack, { height: barHeight }]}>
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
        )
      })}
    </View>
  )
}

function MiniRatio({ visual }: { visual: Extract<StripVisual, { kind: "ratio" }> }) {
  const { themed, theme } = useAppTheme()
  const nonZero = visual.segments.filter((segment) => segment.count > 0)
  return (
    <View style={themed($ratioTrack)}>
      {nonZero.map((segment, index) => (
        <View
          key={`${segment.tone}-${index}`}
          style={{
            flex: segment.count,
            backgroundColor: analysisToneColor(theme, segment.tone),
          }}
        />
      ))}
    </View>
  )
}

function Stat({ label, value = "–" }: { label: string; value?: string | number }) {
  return (
    <View style={$stat} accessible accessibilityLabel={formatList([label, value])}>
      <Text size="xxs" tone="dim" text={label} />
      <Text size="xxs" weight="semiBold" style={$tabular} text={value} />
    </View>
  )
}

const $disabled: ViewStyle = { opacity: 0.4 }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $touch: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $stat: ViewStyle = { flexDirection: "row", alignItems: "baseline", gap: 4 }
const $barStack: ViewStyle = {
  width: 6,
  borderTopStartRadius: radius.xxs,
  borderTopEndRadius: radius.xxs,
  overflow: "hidden",
}
const $tools: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
const $searchRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $searchField: ViewStyle = { flex: 1 }
const $find: ThemedStyle<ViewStyle> = ({ colors, radius: r, spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
  borderWidth: 1,
  borderRadius: r.lg,
  borderColor: colors.border,
  backgroundColor: colors.field,
})
const $summary: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
})
const $summaryStrip: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $stats: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.sm,
})
const $curve: ThemedStyle<ViewStyle> = () => ({
  height: CURVE_HEIGHT,
  flexDirection: "row",
  alignItems: "flex-end",
  gap: 2,
})
const $barEmpty: ThemedStyle<ViewStyle> = ({ colors, radius: r }) => ({
  width: 6,
  height: 2,
  backgroundColor: colors.border,
  borderTopStartRadius: r.xxs,
  borderTopEndRadius: r.xxs,
})
const $ratioTrack: ThemedStyle<ViewStyle> = ({ colors, radius: r }) => ({
  width: 48,
  height: 8,
  borderRadius: r.full,
  backgroundColor: colors.separator,
  flexDirection: "row",
  overflow: "hidden",
})
