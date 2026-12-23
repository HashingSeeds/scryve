import { useState } from "react"
import { Platform, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { DialogCard } from "@/components/DialogCard"
import { Icon } from "@/components/Icon"
import { TrailingNumber } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { formatDate, formatList, formatNumber, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import { formatCardChange } from "./cardChanges"
import {
  honestRate,
  recordText,
  type listStats,
  type MatchupScope,
  type RecordCounts,
} from "./deckStatsMath"
import type { LabeledList } from "./listLabels"

export type DeckStatsParams = { deckKey: string; deckName: string; game: string; format: string }

export function statsDate(time: number) {
  return formatDate(time, { month: "short", day: "numeric" })
}

export function listDateSpan(row: ReturnType<typeof listStats>[number]) {
  if (row.firstAt === undefined || row.lastAt === undefined)
    return translate("decks:stats.datesMissing")
  const first = statsDate(row.firstAt)
  const last = statsDate(row.lastAt)
  return first === last ? first : translate("decks:stats.dateSpan", { first, last })
}

export function listLabel(row: LabeledList) {
  if (row.kind === "dated") return listDateSpan(row)
  return translate(row.kind === "current" ? "decks:stats.current" : "decks:stats.notTracked")
}

const SHOWN_CHANGES = 3

export function listDetail(row: LabeledList) {
  const shown = row.changes.slice(0, SHOWN_CHANGES).map(formatCardChange)
  const more = row.changes.length - shown.length
  const changes = formatList([
    ...shown,
    more > 0 && translate("decks:stats.moreChanges", { count: more }),
  ])
  return joinParts([row.kind !== "dated" && listDateSpan(row), changes])
}

function PreviewRow({ label, values }: { label: string; values: string[] }) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($previewRow)}>
      <Text size="xs" text={label} tone="dim" style={$flex} />
      {values.map((value, index) => (
        <Text key={index} size="sm" text={value} style={[$previewValue, $numbers]} />
      ))}
    </View>
  )
}

function ComparePreview({ lists }: { lists: ComparePreviewLists }) {
  const { themed } = useAppTheme()
  return (
    <View testID="compare-preview" style={themed($preview)}>
      <View style={themed($previewRow)}>
        <View style={$flex} />
        {lists.map((list) => (
          <Text key={list.fingerprint} size="xs" style={$previewValue} text={listLabel(list)} />
        ))}
      </View>
      <PreviewRow
        label={translate("decks:stats.games")}
        values={lists.map((list) => formatNumber(list.record.games))}
      />
      <PreviewRow
        label={translate("decks:stats.record")}
        values={lists.map((list) => recordText(list.record))}
      />
      <Text size="xs" tx="decks:stats.cardChanges" tone="dim" />
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {PREVIEW_CHANGE_WIDTHS.map((width) => (
          <View key={width} style={themed($previewChange)}>
            <View style={[themed($previewBar), { width: `${width}%` }]} />
          </View>
        ))}
      </View>
    </View>
  )
}

function HonestRate({ record }: { record: RecordCounts }) {
  const rate = honestRate(record)
  return (
    <View style={rate.tooFew && $fewRate}>
      <TrailingNumber weight="medium" value={rate.text} />
      {rate.tooFew ? null : (
        <TrailingNumber
          size="xxs"
          tone="dim"
          value={translate("decks:stats.ofGames", { count: rate.games })}
        />
      )}
    </View>
  )
}

export function ChevronSlot({ shown }: { shown: boolean }) {
  const { theme } = useAppTheme()
  return (
    <View style={$chevron}>
      {shown ? <Icon icon="caretRight" size={16} color={theme.colors.textDim} /> : null}
    </View>
  )
}

export function StatsRow({
  label,
  detail,
  record,
  onPress,
  testID,
}: {
  label: string
  detail?: string
  record: RecordCounts
  onPress?: () => void
  testID?: string
}) {
  const { themed } = useAppTheme()
  const contents = (
    <>
      <View style={$flex}>
        <Text text={label} size="sm" weight="medium" />
        {detail ? <Text text={detail} size="meta" tone="dim" /> : null}
      </View>
      <HonestRate record={record} />
      <ChevronSlot shown={Boolean(onPress)} />
    </>
  )
  return onPress ? (
    <TouchableOpacity
      accessibilityRole="button"
      testID={testID}
      style={themed($statsRow)}
      onPress={onPress}
    >
      {contents}
    </TouchableOpacity>
  ) : (
    <View style={themed($statsRow)}>{contents}</View>
  )
}

export function MatchupScopeToggle({
  scope,
  onSelect,
}: {
  scope: MatchupScope
  onSelect: (scope: MatchupScope) => void
}) {
  const { themed } = useAppTheme()
  const options: { id: MatchupScope; label: string }[] = [
    { id: "all", label: translate("decks:stats.all") },
    { id: "duel", label: translate("decks:stats.scopeDuel", { count: 2 }) },
    { id: "multiplayer", label: translate("decks:stats.scopeMultiplayer", { count: 3 }) },
  ]
  return (
    <View accessibilityRole="tablist" testID="stats-matchup-scope" style={themed($scopeRow)}>
      {options.map((option) => {
        const active = option.id === scope
        return (
          <TouchableOpacity
            key={option.id}
            testID={`stats-matchup-scope-${option.id}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={themed($scopeOption)}
            onPress={() => onSelect(option.id)}
          >
            <View style={[themed($scopeLabel), active && themed($scopeLabelActive)]}>
              <Text
                size="xs"
                weight={active ? "medium" : "normal"}
                tone={active ? undefined : "dim"}
                text={option.label}
                style={$numbers}
              />
            </View>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

export function MatchupRow({
  label,
  record,
  scope,
  onPress,
  testID,
}: {
  label: string
  record: RecordCounts
  scope: MatchupScope
  onPress?: () => void
  testID?: string
}) {
  const { themed, theme } = useAppTheme()
  const rate = honestRate(record)
  const ratio = rate.games > 0 ? record.wins / rate.games : 0
  const fillColor =
    scope === "duel" && !rate.tooFew
      ? ratio > 0.5
        ? theme.colors.success
        : ratio < 0.5
          ? theme.colors.error
          : theme.colors.tint
      : theme.colors.tint
  const contents = (
    <>
      <View style={themed($matchupMain)}>
        <Text text={label} size="sm" weight="medium" numberOfLines={2} />
        {rate.games > 0 ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[themed($matchupTrack), rate.tooFew && $fewRate]}
          >
            <View
              style={[
                $matchupFill,
                { width: `${Math.round(ratio * 100)}%`, backgroundColor: fillColor },
              ]}
            />
            {scope === "duel" ? <View style={themed($matchupMidpoint)} /> : null}
          </View>
        ) : null}
      </View>
      <HonestRate record={record} />
      <ChevronSlot shown={Boolean(onPress)} />
    </>
  )
  return onPress ? (
    <TouchableOpacity
      accessibilityRole="button"
      testID={testID}
      style={themed($statsRow)}
      onPress={onPress}
    >
      {contents}
    </TouchableOpacity>
  ) : (
    <View style={themed($statsRow)}>{contents}</View>
  )
}

export type ComparePreviewLists = readonly [LabeledList, LabeledList]

export function DeckComparePrompt({
  onClose,
  preview,
}: {
  onClose: () => void
  preview?: ComparePreviewLists
}) {
  const billing = useRevenueCat()
  const [state, setState] = useState<"prompt" | "dismiss" | "paywall">("prompt")
  async function paywall() {
    setState("paywall")
    if ((await billing.presentPaywall({ showsErrorInline: true })) === "error") setState("prompt")
    else onClose()
  }
  return (
    <DialogCard
      visible={state === "prompt"}
      onClose={onClose}
      onDismissed={state === "dismiss" ? () => void paywall() : undefined}
      backdropAccessibilityLabel={translate("common:close")}
      dialogTestID="compare-pro-prompt"
      accessibilityViewIsModal
    >
      <Text tx="decks:stats.comparePro" />
      {preview ? <ComparePreview lists={preview} /> : null}
      {billing.error ? <AlertNote text={billing.error} /> : null}
      <Button
        tx="decks:localSync.seePro"
        preset="primary"
        disabled={!billing.configured || billing.isLoading}
        onPress={() => (Platform.OS === "ios" ? setState("dismiss") : void paywall())}
      />
      {!billing.configured ? <Text size="xs" tx="decks:deckLimit.proUnavailable" /> : null}
      <Button tx="common:close" onPress={onClose} />
    </DialogCard>
  )
}

export const $flex: ViewStyle = { flex: 1 }
export const $numbers: TextStyle = { fontVariant: ["tabular-nums"] }
export const $dim: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
// why: LegendList's web build styles a plain div, where paddingHorizontal and alignSelf do nothing.
export const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.xl,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
export const $statsRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 64,
  paddingVertical: spacing.sm,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
export const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginTop: spacing.lg })
const $fewRate: ViewStyle = { opacity: 0.55 }
const $chevron: ViewStyle = { width: 16, alignItems: "center" }
const PREVIEW_CHANGE_WIDTHS = [70, 45, 60]
const $preview: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs, width: "100%" })
const $previewRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $previewValue: TextStyle = { flex: 1, textAlign: textEnd }
const $previewChange: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  height: spacing.lg,
  justifyContent: "center",
})
const $previewBar: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  height: 10,
  borderRadius: radius.full,
  backgroundColor: colors.separator,
})
const $scopeRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $scopeOption: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  minWidth: 44,
  paddingHorizontal: spacing.xxs,
  justifyContent: "center",
  alignItems: "center",
})
const $scopeLabel: ThemedStyle<ViewStyle> = ({ colors }) => ({
  paddingVertical: 2,
  borderBottomWidth: 2,
  borderBottomColor: colors.transparent,
})
const $scopeLabelActive: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderBottomColor: colors.tint,
})
const $matchupMain: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.xs,
})
const $matchupTrack: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  height: 3,
  width: "100%",
  borderRadius: radius.full,
  backgroundColor: colors.separator,
  overflow: "hidden",
})
const $matchupFill: ViewStyle = {
  height: "100%",
}
const $matchupMidpoint: ThemedStyle<ViewStyle> = ({ colors }) => ({
  position: "absolute",
  top: 0,
  bottom: 0,
  start: "50%",
  width: 1,
  backgroundColor: colors.textDim,
  opacity: 0.45,
})
