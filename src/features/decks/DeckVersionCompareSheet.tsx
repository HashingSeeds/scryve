import { useEffect, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, TouchableOpacity, View } from "react-native"
import Svg, { Path } from "react-native-svg"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { SelectField } from "@/components/SelectField"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { useOtherStores } from "@/features/collection/otherStores"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { localizedDeckSections } from "@/features/game/playSystems"
import {
  formatCurrency,
  formatNumber,
  formatOrMore,
  formatSigned,
  formatSignedCurrency,
} from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import { analyzeDeck, CURVE_BUCKETS } from "./deckAnalysis"
import type { DeckCard } from "./deckCards"
import { cardCountLabel } from "./deckCopy"
import {
  defaultComparePair,
  diffDeckAnalysis,
  diffDeckPrices,
  diffVersionCards,
  type VersionCardDiff,
  type VersionChoice,
} from "./deckVersionDiff"
import { useDeckCardDetails } from "./useDeckCardDetails"
import { systemDefinition } from "../../../convex/lib/systems"

const CURVE_HEIGHT = 64

type LoadedCards = Record<string, readonly DeckCard[] | null>

export function DeckVersionCompareSheet<Id extends string>({
  visible,
  onClose,
  onDismissed,
  game,
  format,
  versions,
  activeId,
  getCachedCards,
  loadCards,
}: {
  visible: boolean
  onClose: () => void
  onDismissed: () => void
  game: string
  format: string
  versions: readonly VersionChoice<Id>[]
  activeId: Id | undefined
  getCachedCards?: (id: Id) => readonly DeckCard[] | undefined
  loadCards: (id: Id) => Promise<readonly DeckCard[] | undefined>
}) {
  const { themed, theme } = useAppTheme()
  const ordered = useMemo(
    () => [...versions].sort((a, b) => a.versionNumber - b.versionNumber),
    [versions],
  )
  const initialPair = useMemo(() => defaultComparePair(ordered, activeId), [ordered, activeId])
  const [fromId, setFromId] = useState<Id | undefined>(initialPair?.fromId)
  const [toId, setToId] = useState<Id | undefined>(initialPair?.toId)

  const resolvedFromId = ordered.some((v) => v.id === fromId) ? fromId : initialPair?.fromId
  const resolvedToId = ordered.some((v) => v.id === toId) ? toId : initialPair?.toId

  const [loaded, setLoaded] = useState<LoadedCards>({})
  const [failed, setFailed] = useState(false)
  const failedRef = useRef(false)
  failedRef.current = failed
  const [retryCount, setRetryCount] = useState(0)
  const online = useConvexOnline()

  // why: a version read offline stores null and a rejected load sets failed without changing missing IDs, so reconnect must clear misses and retry failed loads.
  useEffect(() => {
    if (!online) return
    setLoaded((current) => {
      const next: LoadedCards = {}
      let dropped = false
      for (const [id, cards] of Object.entries(current)) {
        if (cards === null) dropped = true
        else next[id] = cards
      }
      return dropped ? next : current
    })
    if (failedRef.current) setRetryCount((count) => count + 1)
  }, [online])

  const cachedFrom = resolvedFromId ? getCachedCards?.(resolvedFromId) : undefined
  const cachedTo = resolvedToId ? getCachedCards?.(resolvedToId) : undefined

  // why: a null entry is a failed read; a cache that appeared since (sync finished) recovers it.
  const fromEntry = resolvedFromId === undefined ? undefined : loaded[resolvedFromId]
  const toEntry = resolvedToId === undefined ? undefined : loaded[resolvedToId]
  const fromCards = fromEntry === undefined ? cachedFrom : (fromEntry ?? cachedFrom ?? null)
  const toCards = toEntry === undefined ? cachedTo : (toEntry ?? cachedTo ?? null)

  const retryUnavailable = () => {
    setLoaded((current) => {
      const next: LoadedCards = {}
      for (const [id, cards] of Object.entries(current)) if (cards !== null) next[id] = cards
      return next
    })
    setRetryCount((count) => count + 1)
  }

  const loadCardsRef = useRef(loadCards)
  loadCardsRef.current = loadCards

  const needFromId =
    resolvedFromId !== undefined && fromEntry === undefined && cachedFrom === undefined
      ? resolvedFromId
      : undefined
  const needToId =
    resolvedToId !== undefined &&
    resolvedToId !== needFromId &&
    toEntry === undefined &&
    cachedTo === undefined
      ? resolvedToId
      : undefined

  useEffect(() => {
    if (!visible) return
    const missing = [needFromId, needToId].filter((id): id is Id => id !== undefined)
    if (missing.length === 0) {
      setFailed(false)
      return
    }
    let cancelled = false
    setFailed(false)
    Promise.all(
      missing.map(async (id) => {
        const cards = await loadCardsRef.current(id)
        return [id, cards ?? null] as const
      }),
    )
      .then((entries) => {
        if (cancelled) return
        setLoaded((current) => {
          const next = { ...current }
          for (const [id, cards] of entries) next[id] = cards
          return next
        })
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [visible, needFromId, needToId, retryCount])

  const sameVersion = resolvedFromId !== undefined && resolvedFromId === resolvedToId
  const bothLoaded = Array.isArray(fromCards) && Array.isArray(toCards)
  const loading =
    !sameVersion &&
    !failed &&
    ((resolvedFromId !== undefined && fromCards === undefined) ||
      (resolvedToId !== undefined && toCards === undefined))
  const unavailable = !sameVersion && (fromCards === null || toCards === null)

  const analysisConfig = systemDefinition(game)?.deckAnalysis
  const analysisEnabled = Boolean(analysisConfig && analysisConfig.versionDiff)
  const combinedCards = useMemo(
    () => (bothLoaded ? [...fromCards, ...toCards] : []),
    [bothLoaded, fromCards, toCards],
  )
  const { detailsFor, detailsPending } = useDeckCardDetails(
    game,
    combinedCards,
    visible && analysisEnabled && bothLoaded,
  )
  const catalogSync = useCatalogSync(game, visible && bothLoaded)

  const cardsDiff = useMemo(
    () => (bothLoaded ? diffVersionCards(fromCards, toCards) : undefined),
    [bothLoaded, fromCards, toCards],
  )
  const analysisDiff = useMemo(() => {
    if (!analysisEnabled || !bothLoaded) return undefined
    const fromAnalysis = analyzeDeck({ cards: fromCards, format, details: detailsFor })
    const toAnalysis = analyzeDeck({ cards: toCards, format, details: detailsFor })
    return diffDeckAnalysis(fromAnalysis, toAnalysis)
  }, [analysisEnabled, bothLoaded, fromCards, toCards, format, detailsFor])

  // why: missing card details make every metric wrong (a land without details counts as a spell), so deltas wait or hide.
  const analysisReady =
    analysisDiff !== undefined && analysisDiff.hasData && analysisDiff.missing === 0

  const { choice: otherStores } = useOtherStores()
  const priceDiff = useMemo(() => {
    void catalogSync.version
    void otherStores
    if (!bothLoaded) return undefined
    return diffDeckPrices(game, fromCards, toCards)
  }, [bothLoaded, catalogSync.version, otherStores, game, fromCards, toCards])

  const options = useMemo(
    () =>
      ordered.map((version) => ({
        id: version.id,
        label: version.label,
        detail: cardCountLabel(version.cardQuantity),
      })),
    [ordered],
  )
  const sections = useMemo(() => localizedDeckSections(game, format), [game, format])
  const sectionLabel = (id: string) =>
    id === "main" ? undefined : (sections.find((section) => section.id === id)?.label ?? id)

  const fromLabel = ordered.find((v) => v.id === resolvedFromId)?.label ?? ""
  const toLabel = ordered.find((v) => v.id === resolvedToId)?.label ?? ""

  const round2 = (value: number) => Math.round(value * 100) / 100 || 0
  const avgFrom = analysisDiff ? round2(analysisDiff.averageManaValue.from) : 0
  const avgTo = analysisDiff ? round2(analysisDiff.averageManaValue.to) : 0
  const roundedAvgDelta = round2(avgTo - avgFrom)

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      size="full"
      edgeToEdge
      testID="deck-version-compare-sheet"
    >
      <View style={themed($sheetHeader)}>
        <Text preset="subheading" tx="decks:versionCompare.title" />
        <TextAction testID="close-version-compare" tx="common:close" onPress={onClose} />
      </View>
      <ScrollView nestedScrollEnabled contentContainerStyle={themed($sheetContent)}>
        <View style={themed($pickersRow)} testID="version-compare-pickers">
          <View style={$picker}>
            <SelectField
              testID="version-compare-from"
              label={translate("decks:versionCompare.from")}
              field="version"
              options={options}
              value={resolvedFromId}
              onSelect={(id) => {
                if (id) setFromId(id as Id)
              }}
            />
          </View>
          <TouchableOpacity
            testID="version-compare-swap"
            accessibilityRole="button"
            accessibilityLabel={translate("decks:versionCompare.swap")}
            disabled={!resolvedFromId || !resolvedToId || sameVersion}
            style={[themed($swapButton), sameVersion && $dimmed]}
            onPress={() => {
              setFromId(resolvedToId)
              setToId(resolvedFromId)
            }}
          >
            <Svg
              width={18}
              height={18}
              viewBox="0 0 24 24"
              fill="none"
              stroke={theme.colors.textDim}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              {...decorativeSvgProps({ accessibilityElementsHidden: true })}
            >
              <Path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
            </Svg>
          </TouchableOpacity>
          <View style={$picker}>
            <SelectField
              testID="version-compare-to"
              label={translate("decks:versionCompare.to")}
              field="version"
              options={options}
              value={resolvedToId}
              onSelect={(id) => {
                if (id) setToId(id as Id)
              }}
            />
          </View>
        </View>

        {sameVersion ? (
          <Text size="sm" tone="dim" tx="decks:versionCompare.sameVersion" />
        ) : failed ? (
          <View style={themed($section)}>
            <AlertNote text={translate("decks:versionCompare.loadFailed")} />
            <Button
              testID="version-compare-retry"
              tx="common:retry"
              onPress={() => setRetryCount((count) => count + 1)}
            />
          </View>
        ) : loading ? (
          <Text size="sm" tone="dim" tx="decks:deckView.cardsLoading" />
        ) : unavailable ? (
          <View style={themed($section)}>
            <AlertNote tone="info" text={translate("decks:versionCompare.unavailable")} />
            <Button testID="version-compare-retry" tx="common:retry" onPress={retryUnavailable} />
          </View>
        ) : cardsDiff ? (
          <View style={themed($body)}>
            <View style={themed($summaryBar)} testID="version-compare-summary">
              {cardsDiff.addedCount === 0 && cardsDiff.cutCount === 0 ? (
                <Text size="sm" tone="dim" tx="decks:versionCompare.noCardChanges" />
              ) : (
                <View style={themed($summaryChips)}>
                  {cardsDiff.addedCount > 0 ? (
                    <Text
                      size="sm"
                      weight="semiBold"
                      style={[themed($addedText), $tabular]}
                      tx="decks:versionCompare.summaryAdded"
                      txOptions={{ count: cardsDiff.addedCount }}
                      testID="version-compare-added-total"
                    />
                  ) : null}
                  {cardsDiff.cutCount > 0 ? (
                    <Text
                      size="sm"
                      weight="semiBold"
                      style={[themed($cutText), $tabular]}
                      tx="decks:versionCompare.summaryCut"
                      txOptions={{ count: -cardsDiff.cutCount }}
                      testID="version-compare-cut-total"
                    />
                  ) : null}
                </View>
              )}
            </View>

            <View style={themed($section)} testID="version-compare-deltas">
              <SectionHeader label={translate("decks:versionCompare.overview")} />
              <DeltaRow
                testID="version-compare-cards-delta"
                label={translate("decks:versionCompare.cards")}
                transition={translate("decks:versionCompare.fromTo", {
                  from: formatNumber(cardsDiff.fromCardCount),
                  to: formatNumber(cardsDiff.toCardCount),
                })}
                delta={formatSigned(cardsDiff.cardCountDelta)}
                tone={deltaTone(cardsDiff.cardCountDelta)}
              />
              {priceDiff?.available ? (
                <>
                  <DeltaRow
                    testID="version-compare-price-delta"
                    label={translate("decks:versionCompare.price")}
                    transition={translate("decks:versionCompare.fromTo", {
                      from: formatCurrency(priceDiff.fromCents, "USD"),
                      to: formatCurrency(priceDiff.toCents, "USD"),
                    })}
                    delta={formatSignedCurrency(priceDiff.deltaCents, "USD")}
                    tone={priceDiff.deltaCents === 0 ? "dim" : "neutral"}
                  />
                  {priceDiff.unpricedCards > 0 ? (
                    <Text
                      size="xxs"
                      tone="dim"
                      tx="decks:versionCompare.unpriced"
                      txOptions={{ count: priceDiff.unpricedCards }}
                    />
                  ) : null}
                </>
              ) : null}
              {analysisReady ? (
                <>
                  <DeltaRow
                    testID="version-compare-avg-delta"
                    label={translate("decks:versionCompare.averageMana")}
                    transition={translate("decks:versionCompare.fromTo", {
                      from: formatNumber(avgFrom, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                      to: formatNumber(avgTo, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                    })}
                    delta={formatSigned(roundedAvgDelta, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    tone={roundedAvgDelta === 0 ? "dim" : "neutral"}
                  />
                  <DeltaRow
                    testID="version-compare-lands-delta"
                    label={translate("decks:analysis.lands")}
                    transition={translate("decks:versionCompare.fromTo", {
                      from: formatNumber(analysisDiff.lands.from),
                      to: formatNumber(analysisDiff.lands.to),
                    })}
                    delta={formatSigned(analysisDiff.lands.delta)}
                    tone={deltaTone(analysisDiff.lands.delta)}
                  />
                  <DeltaRow
                    testID="version-compare-ramp-delta"
                    label={translate("decks:analysis.ramp")}
                    transition={translate("decks:versionCompare.fromTo", {
                      from: formatNumber(analysisDiff.ramp.from),
                      to: formatNumber(analysisDiff.ramp.to),
                    })}
                    delta={formatSigned(analysisDiff.ramp.delta)}
                    tone={deltaTone(analysisDiff.ramp.delta)}
                  />
                </>
              ) : analysisEnabled && detailsPending ? (
                <Text size="xs" tone="dim" tx="decks:versionCompare.loadingAnalysis" />
              ) : analysisDiff && analysisDiff.missing > 0 ? (
                <Text size="xs" tone="dim" tx="decks:versionCompare.detailsMissing" />
              ) : null}
            </View>

            {analysisReady ? (
              <View style={themed($section)} testID="version-compare-curve">
                <SectionHeader label={translate("decks:analysis.curve")} />
                <View style={themed($legend)}>
                  <View style={themed($legendItem)}>
                    <View style={themed($swatchFrom)} />
                    <Text size="xxs" tone="dim" numberOfLines={1} text={fromLabel} />
                  </View>
                  <View style={themed($legendItem)}>
                    <View style={themed($swatchTo)} />
                    <Text size="xxs" tone="dim" numberOfLines={1} text={toLabel} />
                  </View>
                </View>
                <CurveDiffChart curve={analysisDiff.curve} />
              </View>
            ) : null}

            {cardsDiff.added.length > 0 ? (
              <View style={themed($section)} testID="version-compare-added-section">
                <SectionHeader
                  label={translate("decks:versionCompare.added")}
                  count={formatSigned(cardsDiff.addedCount)}
                />
                {cardsDiff.added.map((row, index) => (
                  <CardDiffRow
                    key={row.key}
                    row={row}
                    testID={`version-compare-added-${index}`}
                    section={sectionLabel(row.section)}
                  />
                ))}
              </View>
            ) : null}

            {cardsDiff.cut.length > 0 ? (
              <View style={themed($section)} testID="version-compare-cut-section">
                <SectionHeader
                  label={translate("decks:versionCompare.cut")}
                  count={formatSigned(-cardsDiff.cutCount)}
                />
                {cardsDiff.cut.map((row, index) => (
                  <CardDiffRow
                    key={row.key}
                    row={row}
                    testID={`version-compare-cut-${index}`}
                    section={sectionLabel(row.section)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  )
}

function deltaTone(delta: number): "added" | "cut" | "dim" {
  if (delta > 0) return "added"
  if (delta < 0) return "cut"
  return "dim"
}

function DeltaRow({
  label,
  transition,
  delta,
  tone,
  testID,
}: {
  label: string
  transition: string
  delta: string
  tone: "added" | "cut" | "dim" | "neutral"
  testID: string
}) {
  const { themed } = useAppTheme()
  const deltaStyle =
    tone === "added" ? themed($addedText) : tone === "cut" ? themed($cutText) : undefined
  return (
    <View style={themed($deltaRow)} testID={testID}>
      <Text size="sm" text={label} style={$flex} numberOfLines={1} />
      <Text size="xs" tone="dim" style={$tabular} text={transition} numberOfLines={1} />
      <Text
        size="sm"
        weight="semiBold"
        tone={tone === "dim" ? "dim" : undefined}
        style={[$deltaValue, deltaStyle]}
        text={delta}
        numberOfLines={1}
      />
    </View>
  )
}

function CurveDiffChart({
  curve,
}: {
  curve: readonly { bucket: number; from: number; to: number; delta: number }[]
}) {
  const { themed } = useAppTheme()
  const tallest = Math.max(1, ...curve.flatMap((entry) => [entry.from, entry.to]))
  return (
    <View style={themed($curve)}>
      {curve.map(({ bucket, from, to, delta }) => (
        <View key={bucket} style={themed($curveColumn)}>
          <Text
            size="xxs"
            weight="medium"
            style={[
              $tabular,
              delta > 0 ? themed($addedText) : delta < 0 ? themed($cutText) : undefined,
            ]}
            text={delta !== 0 ? formatSigned(delta) : ""}
          />
          <View style={themed($barPair)}>
            <View
              style={[
                themed($barFrom),
                { height: Math.max(from > 0 ? 2 : 0, (from / tallest) * CURVE_HEIGHT) },
              ]}
            />
            <View
              style={[
                themed($barTo),
                { height: Math.max(to > 0 ? 2 : 0, (to / tallest) * CURVE_HEIGHT) },
              ]}
            />
          </View>
          <Text
            size="xxs"
            tone="dim"
            style={$tabular}
            text={bucket === CURVE_BUCKETS - 1 ? formatOrMore(bucket) : formatNumber(bucket)}
          />
        </View>
      ))}
    </View>
  )
}

function CardDiffRow({
  row,
  section,
  testID,
}: {
  row: VersionCardDiff
  section?: string
  testID: string
}) {
  const { themed } = useAppTheme()
  const signedQty = formatSigned(row.quantity)
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={translate(
        section ? "decks:stats.cardChangeInSection" : "decks:stats.cardChange",
        { change: signedQty, card: row.name, section: section ?? "" },
      )}
      style={themed($cardRow)}
    >
      <View style={$flex}>
        <Text size="sm" weight="medium" numberOfLines={1} text={row.name} />
        {section ? <Text size="meta" tone="dim" numberOfLines={1} text={section} /> : null}
      </View>
      <TrailingNumber
        value={signedQty}
        weight="semiBold"
        style={themed(row.quantity > 0 ? $addedText : $cutText)}
      />
    </View>
  )
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $picker: ViewStyle = { flex: 1, minWidth: 0 }
const $dimmed: ViewStyle = { opacity: 0.4 }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $deltaValue: TextStyle = {
  minWidth: 68,
  textAlign: textEnd,
  fontVariant: ["tabular-nums"],
}
const $sheetHeader: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  marginHorizontal: spacing.lg,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $sheetContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.lg,
  paddingTop: spacing.md,
  paddingBottom: spacing.xl,
  gap: spacing.md,
})
const $pickersRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "flex-end",
  gap: spacing.xs,
})
const $swapButton: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 44,
  height: 44,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.field,
  alignItems: "center",
  justifyContent: "center",
})
const $body: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
const $summaryBar: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingVertical: spacing.sm,
  borderRadius: radius.md,
  backgroundColor: colors.background,
})
const $summaryChips: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.md,
})
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $deltaRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 40,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $legend: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.md,
})
const $legendItem: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  maxWidth: "48%",
})
const $swatchFrom: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 10,
  height: 10,
  borderRadius: radius.xxs,
  backgroundColor: colors.border,
})
const $swatchTo: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 10,
  height: 10,
  borderRadius: radius.xxs,
  backgroundColor: colors.tint,
})
const $curve: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "flex-end",
  gap: spacing.xs,
  paddingTop: spacing.xs,
})
const $curveColumn: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "flex-end",
  gap: spacing.xxxs,
  minHeight: CURVE_HEIGHT + 36,
})
const $barPair: ViewStyle = {
  flexDirection: "row",
  alignItems: "flex-end",
  gap: 2,
  alignSelf: "stretch",
  justifyContent: "center",
}
const $barFrom: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flex: 1,
  backgroundColor: colors.border,
  borderRadius: radius.xxs,
})
const $barTo: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flex: 1,
  backgroundColor: colors.tint,
  borderRadius: radius.xxs,
})
const $cardRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xxs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $addedText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $cutText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
