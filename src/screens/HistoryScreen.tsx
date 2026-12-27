import { useMemo, useRef, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, TouchableOpacity, View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { useCollapsingTitle } from "@/components/CollapsingTitle"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { $dialogActions, $dialogButton, DialogCard } from "@/components/DialogCard"
import { EmptyState } from "@/components/EmptyState"
import { FilterPill, FilterGroup, FilterButton } from "@/components/FilterPill"
import { Header, HeaderBack } from "@/components/Header"
import { List } from "@/components/List"
import { Screen } from "@/components/Screen"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { ConnectedHistoryFeed } from "@/features/connected/ConnectedHistorySource"
import type { LocalGameSummary } from "@/features/game/types"
import type { BackAction } from "@/features/game/useBackToBoard"
import { type TxKeyPath } from "@/i18n"
import { formatConjunction, formatList, formatSigned, formatTime, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"

import type {
  HistoryEntry,
  HistoryFilters,
  HistoryMatchDetails,
  HistoryOutcome,
  HistorySource,
} from "./historyEntries"
import {
  activeFilterCount,
  dateRangeLabel,
  daySections,
  entryDeckNames,
  entryPlayerNames,
  filterHistory,
  filterOptions,
  filtersActive,
  formatChoices,
  formatKeyLabel,
  groupMatchGames,
  isUnfinished,
  localHistoryEntry,
  NO_FILTERS,
  outcomeLabel,
  podSizeLabel,
  sortedByRecency,
  sourceLabel,
  systemLabel,
  tallyOutcomes,
  toggleSystem,
  type DateRange,
} from "./historyEntries"

export interface HistoryScreenProps {
  games: LocalGameSummary[]
  onBack: () => void
  back?: BackAction
  headerRight?: ReactNode
  inTabBar?: boolean
  onSelectLocal: (gameId: string) => void
  onSelectConnected: (publicId: string) => void
  onSelectManual: (publicId: string) => void
  onAddMatch?: () => void
  onAddPastGames?: () => void
  onLogGame?: () => void
  connected?: ConnectedHistoryFeed
  headerNotice?: ReactNode
  initialSource?: HistorySource
}

type HistoryListRow =
  | { kind: "heading"; key: string; label: string }
  | { kind: "entry"; key: string; entry: HistoryEntry }

const HISTORY_ROW_HEIGHT = 68
const MAX_COLOR_DOTS = 4
const DATE_RANGES: DateRange[] = ["any", "7d", "30d", "year"]
const OUTCOMES: HistoryOutcome[] = ["win", "loss", "draw", "unrecorded"]
const SOURCES = [
  { value: "all", labelTx: "play:history.source.all" },
  { value: "local", labelTx: "play:history.source.local" },
  { value: "connected", labelTx: "play:history.source.connected" },
  { value: "manual", labelTx: "play:history.source.manual" },
] as const satisfies readonly { value: HistoryFilters["source"]; labelTx: TxKeyPath }[]

const EXPANDED_CARET = "▾"
const COLLAPSED_CARET = "▸"

const OUTCOME_BADGES = {
  win: { labelTx: "play:summary.badge.win", accessibilityTx: "play:history.outcome.win" },
  loss: { labelTx: "play:summary.badge.loss", accessibilityTx: "play:summary.outcome.loss" },
  draw: { labelTx: "play:summary.badge.draw", accessibilityTx: "play:summary.outcome.draw" },
  unrecorded: {
    labelTx: "play:summary.badge.unrecorded",
    accessibilityTx: "play:summary.outcome.unrecorded",
  },
  abandoned: { labelTx: "play:history.badgeAbandoned", accessibilityTx: "play:summary.abandoned" },
  // why: the subtitle already says Unfinished, so the badge reads as the missing result.
  unfinished: {
    labelTx: "play:history.badgeAbandoned",
    accessibilityTx: "play:summary.outcome.unrecorded",
  },
  inProgress: {
    labelTx: "play:summary.badge.unrecorded",
    accessibilityTx: "play:history.inProgress",
  },
} as const satisfies Record<string, { labelTx: TxKeyPath; accessibilityTx: TxKeyPath }>

function badgeFor(entry: HistoryEntry) {
  if (entry.outcome !== "unrecorded") return OUTCOME_BADGES[entry.outcome]
  if (entry.match?.inProgress) return OUTCOME_BADGES.inProgress
  if (entry.status !== "abandoned") return OUTCOME_BADGES.unrecorded
  return isUnfinished(entry) ? OUTCOME_BADGES.unfinished : OUTCOME_BADGES.abandoned
}

function titleFor(entry: HistoryEntry) {
  if (entry.match?.opponents)
    return translate("play:history.versus", { opponents: joinParts(entry.match.opponents) })
  const names = entryPlayerNames(entry)
  if (names.length > 0) return joinParts(names)
  return translate("play:summary.playerCount", { count: entry.players.length })
}

function matchSubtitleFor(entry: HistoryEntry, match: HistoryMatchDetails) {
  const games = match.games?.filter((game) => !isUnfinished(game)).length
  const decks = [...new Set(entryDeckNames(entry))]
  return joinParts([
    sourceLabel(entry),
    [translate("play:history.bestOfShort", { bestOf: match.bestOf }), match.score]
      .filter(Boolean)
      .join(" "),
    match.inProgress ? translate("play:history.inProgress") : undefined,
    games === undefined ? undefined : translate("play:history.gameCount", { count: games }),
    [
      match.eventName,
      match.roundNumber === undefined
        ? undefined
        : translate("play:history.roundShort", { round: match.roundNumber }),
    ]
      .filter(Boolean)
      .join(" "),
    match.deckName ?? (games === undefined || decks.length === 0 ? undefined : formatList(decks)),
  ])
}

function subtitleFor(entry: HistoryEntry) {
  if (entry.match) return matchSubtitleFor(entry, entry.match)
  const decks = [...new Set(entryDeckNames(entry))]
  const gameNumber = entry.scryveMatch?.gameNumber
  return joinParts([
    gameNumber === undefined
      ? sourceLabel(entry)
      : translate("play:history.gameNumber", { number: gameNumber }),
    entry.logged ? translate("play:history.logged") : formatTime(entry.finishedAt),
    isUnfinished(entry) ? translate("play:history.unfinished") : undefined,
    entry.winnerNames?.length
      ? translate("play:history.wonBy", { names: formatConjunction(entry.winnerNames) })
      : undefined,
    decks.length > 0 ? formatList(decks) : undefined,
  ])
}

function rowTestId(entry: HistoryEntry) {
  return entry.match?.games
    ? `history-row-match-${entry.routeId}`
    : `history-row-${entry.source}-${entry.routeId}`
}

function toggled<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value]
}

function HistoryRow({
  entry,
  expanded,
  onPress,
}: {
  entry: HistoryEntry
  expanded?: boolean
  onPress: () => void
}) {
  const { theme, themed } = useAppTheme()
  const badge = badgeFor(entry)
  const badgeTone =
    entry.outcome === "win"
      ? theme.colors.tint
      : entry.outcome === "loss"
        ? theme.colors.error
        : theme.colors.textDim
  const extraPlayers = entry.players.length - MAX_COLOR_DOTS
  const group = entry.match?.games !== undefined
  const nested = entry.scryveMatch?.gameNumber !== undefined
  const title = titleFor(entry)
  const subtitle = subtitleFor(entry)
  const rowLabel = joinParts([translate(badge.accessibilityTx), title, subtitle])

  return (
    <TouchableOpacity
      testID={rowTestId(entry)}
      accessibilityRole="button"
      accessibilityLabel={rowLabel}
      {...(group ? { accessibilityState: { expanded: Boolean(expanded) } } : {})}
      activeOpacity={0.8}
      style={[themed($row), nested ? themed($nestedRow) : undefined]}
      onPress={onPress}
    >
      <View style={[themed($badge), { borderColor: badgeTone }]}>
        <Text weight="bold" size="sm" tx={badge.labelTx} style={{ color: badgeTone }} />
      </View>
      <View style={$styles.flex1}>
        <Text size="sm" weight="medium" numberOfLines={2} text={title} />
        <Text size="xxs" numberOfLines={1} tone="dim" text={subtitle} />
      </View>
      {entry.match && !group ? null : (
        <View style={themed($dots)}>
          {entry.players.slice(0, MAX_COLOR_DOTS).map((player) => (
            <View
              key={player.id}
              style={[themed($dot), player.color ? { backgroundColor: player.color } : undefined]}
            />
          ))}
          {extraPlayers > 0 ? (
            <Text size="xxs" tone="dim" text={formatSigned(extraPlayers)} />
          ) : null}
        </View>
      )}
      {group ? (
        <Text size="xs" tone="dim" text={expanded ? EXPANDED_CARET : COLLAPSED_CARET} />
      ) : null}
    </TouchableOpacity>
  )
}

function HistoryRowSkeleton({ testID = "history-skeleton-row" }: { testID?: string }) {
  const { themed } = useAppTheme()
  return (
    <View testID={testID} style={themed($row)}>
      <View style={themed($skeletonBadge)} />
      <View style={themed($skeletonCopy)}>
        <View style={themed($skeletonTitle)} />
        <View style={themed($skeletonSubtitle)} />
      </View>
      <View style={themed($skeletonDots)} />
    </View>
  )
}

function HistoryRowsSkeleton() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={translate("play:history.loadingConnectedLabel")}
    >
      {Array.from({ length: 3 }).map((_, index) => (
        <HistoryRowSkeleton key={index} />
      ))}
    </View>
  )
}

function ConnectedHistoryStatus({
  status,
  onRetry,
}: {
  status: "loading" | "unavailable"
  onRetry?: () => void
}) {
  const { themed } = useAppTheme()
  if (status === "loading")
    return (
      <View
        testID="history-connected-progress"
        accessibilityRole="progressbar"
        accessibilityLabel={translate("play:history.loadingConnectedLabel")}
        style={themed($row)}
      >
        <View style={themed($skeletonBadge)} />
        <Text size="xs" tone="dim" tx="play:history.loadingConnected" />
      </View>
    )

  return (
    <View testID="history-connected-unavailable" accessibilityRole="alert" style={themed($status)}>
      <Text size="xs" tx="play:history.connectedUnavailableMessage" />
      <Button
        testID="history-retry-connected"
        style={themed($statusButton)}
        tx="common:tryAgain"
        onPress={onRetry}
      />
    </View>
  )
}

export function HistoryScreen({
  games,
  onBack,
  back,
  headerRight,
  inTabBar = false,
  onSelectLocal,
  onSelectConnected,
  onSelectManual,
  onAddMatch,
  onAddPastGames,
  onLogGame,
  connected,
  headerNotice,
  initialSource,
}: HistoryScreenProps) {
  const { themed } = useAppTheme()
  const { titleVisible, onScroll } = useCollapsingTitle()
  const [filters, setFilters] = useState<HistoryFilters>({
    ...NO_FILTERS,
    source: initialSource ?? "all",
  })
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [expandedMatches, setExpandedMatches] = useState<string[]>([])
  const [pastGamesFailed, setPastGamesFailed] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const afterAdd = useRef<() => void>(undefined)
  const connectedPage = connected?.page

  const entries = useMemo(() => {
    const unique = new Map<string, HistoryEntry>()
    const connectedEntries = connectedPage?.status === "ready" ? connectedPage.items : []
    // why: the device copy of a published game keeps its winner line and seat outcome, so it overrides the server row.
    for (const entry of [...connectedEntries, ...games.map(localHistoryEntry)])
      // why: a guest who saves a connected game to an account still has this device's copy of it.
      if (!unique.has(`connected:${entry.routeId}`)) unique.set(entry.key, entry)
    return sortedByRecency(groupMatchGames([...unique.values()]))
  }, [games, connectedPage])
  const now = Date.now()
  const visible = filterHistory(entries, filters, now)
  const rows = daySections(visible, now).flatMap((section): HistoryListRow[] => [
    { kind: "heading", key: `heading:${section.label}`, label: section.label },
    ...section.data.flatMap((entry): HistoryListRow[] =>
      entry.match?.games && expandedMatches.includes(entry.key)
        ? [
            { kind: "entry", key: entry.key, entry },
            ...entry.match.games.map((game): HistoryListRow => ({
              kind: "entry",
              key: game.key,
              entry: game,
            })),
          ]
        : [{ kind: "entry", key: entry.key, entry }],
    ),
  ])
  const options = useMemo(() => filterOptions(entries), [entries])

  function addPastGames() {
    try {
      onAddPastGames?.()
      setPastGamesFailed(false)
    } catch {
      setPastGamesFailed(true)
    }
  }

  const addChoices = (
    [
      ["log", "play:history.logGame", onLogGame],
      ["result", "play:recordMatch.title", onAddMatch],
      ["pastGames", "play:history.addPastGames", onAddPastGames && addPastGames],
    ] satisfies [string, TxKeyPath, (() => void) | undefined][]
  ).flatMap(([id, tx, run]) => (run ? [{ id, tx, run }] : []))
  const addActions: DeckAction[] = addChoices.map(({ id, tx, run }) => ({
    id,
    label: translate(tx),
    onPress: () => {
      afterAdd.current = run
      setAddOpen(false)
    },
  }))
  const onlyAdd = addChoices.length === 1 ? addChoices[0].run : undefined
  const formats = formatChoices(options.formats, filters.systems)
  const visibleGames = visible.flatMap((entry) => entry.match?.games ?? [entry])
  const countedGames = visibleGames.filter((entry) => !isUnfinished(entry))
  const record = tallyOutcomes(visibleGames)
  const filterCount = activeFilterCount(filters)
  const anyFilters = filtersActive(filters)
  const connectedRelevant = filters.source !== "local"
  const loadingFirstPage = connectedRelevant && connectedPage?.status === "loading"
  const connectedUnavailable = connectedRelevant && connectedPage?.status === "unavailable"
  const canLoadOlderMatches =
    anyFilters &&
    connectedRelevant &&
    connectedPage?.status === "ready" &&
    connectedPage.nextPage.status !== "exhausted"
  const loadOlderMatches =
    connectedPage?.status === "ready" && connectedPage.nextPage.status === "available"
      ? connectedPage.nextPage.load
      : undefined
  const loadingOlderMatches =
    connectedPage?.status === "ready" && connectedPage.nextPage.status === "loading"
  const loadingMore =
    connectedRelevant &&
    connectedPage?.status === "ready" &&
    connectedPage.nextPage.status === "loading"
  const localVisibleCount = countedGames.filter((entry) => entry.source === "local").length
  const countLabel = loadingFirstPage
    ? localVisibleCount > 0
      ? translate("play:history.count.localLoading", { count: localVisibleCount })
      : translate("play:history.loadingConnected")
    : connectedUnavailable
      ? localVisibleCount > 0
        ? translate("play:history.count.localUnavailable", { count: localVisibleCount })
        : translate("play:history.connectedUnavailable")
      : loadingMore
        ? translate("play:history.count.loadingMore", { count: countedGames.length })
        : translate("play:history.count.record", {
            count: countedGames.length,
            wins: record.wins,
            losses: record.losses,
            draws: record.draws,
          })

  function patch(change: Partial<HistoryFilters>) {
    setFilters((current) => ({ ...current, ...change }))
  }

  const activeChips: { key: string; label: string; clear: () => void }[] = [
    ...(filters.dateRange === "any"
      ? []
      : [
          {
            key: "date",
            label: dateRangeLabel(filters.dateRange),
            clear: () => patch({ dateRange: "any" as DateRange }),
          },
        ]),
    ...filters.players.map((name) => ({
      key: `player:${name}`,
      label: name,
      clear: () => patch({ players: filters.players.filter((value) => value !== name) }),
    })),
    ...filters.decks.map((deck) => ({
      key: `deck:${deck}`,
      label: deck,
      clear: () => patch({ decks: filters.decks.filter((value) => value !== deck) }),
    })),
    ...filters.outcomes.map((outcome) => ({
      key: `outcome:${outcome}`,
      label: outcomeLabel(outcome),
      clear: () => patch({ outcomes: filters.outcomes.filter((value) => value !== outcome) }),
    })),
    ...filters.podSizes.map((size) => ({
      key: `pod:${size}`,
      label: podSizeLabel(size),
      clear: () => patch({ podSizes: filters.podSizes.filter((value) => value !== size) }),
    })),
    ...filters.systems.map((system) => ({
      key: `system:${system}`,
      label: systemLabel(system),
      clear: () => setFilters((current) => toggleSystem(current, system)),
    })),
    ...filters.formats.map((format) => ({
      key: `format:${format}`,
      label: formatKeyLabel(format),
      clear: () => patch({ formats: filters.formats.filter((value) => value !== format) }),
    })),
  ]

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={inTabBar ? [] : ["bottom"]}
      contentContainerStyle={themed($screen)}
    >
      <Header
        title={titleVisible ? translate("play:history.title") : ""}
        LeftActionComponent={back ? <HeaderBack testID="history-back" {...back} /> : undefined}
        onBack={back ? undefined : onBack}
        rightTx={!headerRight && addChoices.length > 0 ? "play:history.add" : undefined}
        onRightPress={!headerRight ? (onlyAdd ?? (() => setAddOpen(true))) : undefined}
        RightActionComponent={
          headerRight ? (
            <View style={themed($headerRight)}>
              {addChoices.length > 0 ? (
                <TextAction
                  testID="history-add-button"
                  tx="play:history.add"
                  onPress={onlyAdd ?? (() => setAddOpen(true))}
                />
              ) : null}
              {headerRight}
            </View>
          ) : undefined
        }
      />
      <List
        testID="history-list"
        style={$styles.flex1}
        contentContainerStyle={themed($listContent)}
        data={rows}
        extraData={expandedMatches}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.kind}
        estimatedItemSize={HISTORY_ROW_HEIGHT}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={
          <View style={themed($headerBlock)}>
            <Text preset="heading" tx="play:history.title" />
            <Text size="xs" tone="dim" text={countLabel} />
            {headerNotice}
            {pastGamesFailed ? <AlertNote text={translate("board:claim.saveFailed")} /> : null}
            <View style={$chipRow}>
              <ScrollView
                horizontal
                style={$filterScroll}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={themed($chipScroll)}
              >
                {SOURCES.map((source) => (
                  <FilterPill
                    key={source.value}
                    testID={`history-source-${source.value}`}
                    label={translate(source.labelTx)}
                    selected={filters.source === source.value}
                    onPress={() => patch({ source: source.value })}
                  />
                ))}
              </ScrollView>
              <FilterButton
                overlap
                testID="history-filters-button"
                count={filterCount}
                onPress={() => setFiltersOpen(true)}
              />
            </View>
            {activeChips.length > 0 ? (
              <View style={themed($chipWrap)}>
                {activeChips.map((chip) => (
                  <FilterPill
                    key={chip.key}
                    label={chip.label}
                    selected
                    removable
                    onPress={chip.clear}
                  />
                ))}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item: row }) =>
          row.kind === "heading" ? (
            <Text weight="bold" size="xs" style={themed($dayHeading)} text={row.label} />
          ) : (
            <HistoryRow
              entry={row.entry}
              expanded={expandedMatches.includes(row.entry.key)}
              onPress={() =>
                row.entry.match?.games
                  ? setExpandedMatches((current) => toggled(current, row.entry.key))
                  : row.entry.source === "local"
                    ? onSelectLocal(row.entry.routeId)
                    : row.entry.source === "manual"
                      ? onSelectManual(row.entry.routeId)
                      : onSelectConnected(row.entry.routeId)
              }
            />
          )
        }
        ListEmptyComponent={
          loadingFirstPage ? (
            <HistoryRowsSkeleton />
          ) : connectedUnavailable ? null : canLoadOlderMatches ? (
            <EmptyState
              headingTx="play:history.noLoadedMatchesHeading"
              contentTx="play:history.noLoadedMatchesContent"
              buttonTx="play:history.loadOlderGames"
              buttonOnPress={loadOlderMatches}
              ButtonProps={{ disabled: loadingOlderMatches }}
            />
          ) : anyFilters ? (
            <EmptyState
              headingTx="play:history.noFilterMatchesHeading"
              contentTx="play:history.noFilterMatchesContent"
              buttonTx="play:history.clearFilters"
              buttonOnPress={() => setFilters(NO_FILTERS)}
            />
          ) : (
            <EmptyState headingTx="play:noGames" contentTx="play:noGamesContent" />
          )
        }
        ListFooterComponent={
          <View style={themed($footerBlock)}>
            {loadingFirstPage && visible.length > 0 ? (
              <ConnectedHistoryStatus status="loading" />
            ) : null}
            {connectedUnavailable ? (
              <ConnectedHistoryStatus status="unavailable" onRetry={connectedPage.retry} />
            ) : null}
            {connected?.migration.status === "failed" ? (
              <View
                testID="history-migration-error"
                accessibilityRole="alert"
                style={themed($status)}
              >
                <Text size="xs" tx="play:history.migrationFailed" />
                <Button
                  testID="history-retry-migration"
                  style={themed($statusButton)}
                  tx="play:history.retryImport"
                  onPress={connected.migration.retry}
                />
              </View>
            ) : null}
            {connectedPage?.status === "ready" &&
            connectedPage.nextPage.status !== "exhausted" &&
            !(canLoadOlderMatches && visible.length === 0) ? (
              <>
                <Button
                  testID="history-load-more"
                  tx={
                    connectedPage.nextPage.status === "loading"
                      ? "play:history.loadingMoreConnected"
                      : "play:history.loadMoreConnected"
                  }
                  disabled={connectedPage.nextPage.status === "loading"}
                  onPress={
                    connectedPage.nextPage.status === "available"
                      ? connectedPage.nextPage.load
                      : undefined
                  }
                />
                {anyFilters ? (
                  <Text size="xxs" tone="dim" tx="play:history.filtersLoadedNote" />
                ) : null}
              </>
            ) : null}
          </View>
        }
      />
      <DialogCard
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        dialogTestID="history-filters-dialog"
        dialogAccessibilityRole="alert"
        backdropAccessibilityLabel={translate("play:history.dismissFilters")}
      >
        <Text preset="subheading" tx="play:history.filters" />
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed([$sheetScrollContent, $dialogBody])}
        >
          <FilterGroup heading={translate("play:history.filterDate")}>
            {DATE_RANGES.map((range) => (
              <FilterPill
                key={range}
                testID={`history-date-${range}`}
                label={dateRangeLabel(range)}
                selected={filters.dateRange === range}
                onPress={() => patch({ dateRange: range })}
              />
            ))}
          </FilterGroup>
          {options.players.length > 0 ? (
            <FilterGroup heading={translate("play:history.filterPlayers")}>
              {options.players.map((name) => (
                <FilterPill
                  key={name}
                  testID={`history-player-${name}`}
                  label={name}
                  selected={filters.players.includes(name)}
                  onPress={() => patch({ players: toggled(filters.players, name) })}
                />
              ))}
            </FilterGroup>
          ) : null}
          {options.decks.length > 0 ? (
            <FilterGroup heading={translate("play:history.filterDecks")}>
              {options.decks.map((deck) => (
                <FilterPill
                  key={deck}
                  testID={`history-deck-${deck}`}
                  label={deck}
                  selected={filters.decks.includes(deck)}
                  onPress={() => patch({ decks: toggled(filters.decks, deck) })}
                />
              ))}
            </FilterGroup>
          ) : null}
          <FilterGroup heading={translate("play:history.filterResult")}>
            {OUTCOMES.map((outcome) => (
              <FilterPill
                key={outcome}
                testID={`history-outcome-${outcome}`}
                label={outcomeLabel(outcome)}
                selected={filters.outcomes.includes(outcome)}
                onPress={() => patch({ outcomes: toggled(filters.outcomes, outcome) })}
              />
            ))}
          </FilterGroup>
          {options.podSizes.length > 0 ? (
            <FilterGroup heading={translate("play:history.filterPodSize")}>
              {options.podSizes.map((size) => (
                <FilterPill
                  key={size}
                  testID={`history-pod-${size}`}
                  label={podSizeLabel(size)}
                  selected={filters.podSizes.includes(size)}
                  onPress={() => patch({ podSizes: toggled(filters.podSizes, size) })}
                />
              ))}
            </FilterGroup>
          ) : null}
          {options.systems.length > 0 ? (
            <FilterGroup heading={translate("play:history.filterGameSystem")}>
              {options.systems.map((system) => (
                <FilterPill
                  key={system}
                  testID={`history-system-${system}`}
                  label={systemLabel(system)}
                  selected={filters.systems.includes(system)}
                  onPress={() => setFilters((current) => toggleSystem(current, system))}
                />
              ))}
            </FilterGroup>
          ) : null}
          {formats.length > 0 ? (
            <FilterGroup heading={translate("play:history.filterFormat")}>
              {formats.map((format) => (
                <FilterPill
                  key={format.key}
                  testID={`history-format-${format.key}`}
                  label={format.label}
                  selected={filters.formats.includes(format.key)}
                  onPress={() => patch({ formats: toggled(filters.formats, format.key) })}
                />
              ))}
            </FilterGroup>
          ) : null}
        </ScrollView>
        <View style={themed($dialogActions)}>
          <Button
            style={themed($dialogButton)}
            tx="play:history.clearAll"
            disabled={!anyFilters}
            onPress={() => setFilters(NO_FILTERS)}
          />
          <Button
            style={themed($dialogButton)}
            preset="primary"
            text={
              loadingFirstPage || loadingMore
                ? translate("play:history.showLoaded")
                : translate("play:history.showCount", { total: countedGames.length })
            }
            onPress={() => setFiltersOpen(false)}
          />
        </View>
      </DialogCard>
      <DeckActionsSheet
        testID="history-add-sheet"
        visible={addOpen}
        actions={addActions}
        onClose={() => setAddOpen(false)}
        onDismissed={() => {
          const then = afterAdd.current
          afterAdd.current = undefined
          then?.()
        }}
      />
    </Screen>
  )
}

const BADGE_SIZE = 32
const DOT_SIZE = 8

const $screen: ThemedStyle<ViewStyle> = () => ({ flex: 1, width: "100%" })
// why: LegendList's web build styles a plain div, where paddingHorizontal and alignSelf do nothing.
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.md,
})
const $headerBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingVertical: spacing.sm,
})
const $footerBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.md,
})
const $status: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xs,
  paddingVertical: spacing.sm,
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $statusButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  alignSelf: "flex-start",
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.md,
})
const $chipRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  minHeight: 44,
}
const $filterScroll: ViewStyle = { flex: 1 }
const $chipScroll: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingEnd: spacing.md,
})
const $chipWrap: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $dialogBody: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $dayHeading: ThemedStyle<TextStyle> = ({ colors, spacing }) => ({
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: 1,
  marginTop: spacing.md,
  marginBottom: spacing.xs,
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 68,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $nestedRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingStart: spacing.lg,
})
const $skeletonBadge: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: BADGE_SIZE,
  height: BADGE_SIZE,
  borderRadius: BADGE_SIZE / 2,
  backgroundColor: colors.separator,
})
const $skeletonCopy: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.xs,
})
const $skeletonTitle: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: "56%",
  height: 14,
  borderRadius: radius.xs,
  backgroundColor: colors.separator,
})
const $skeletonSubtitle: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: "82%",
  height: 10,
  borderRadius: radius.xs,
  backgroundColor: colors.separator,
})
const $skeletonDots: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 38,
  height: DOT_SIZE,
  borderRadius: DOT_SIZE / 2,
  backgroundColor: colors.separator,
})
const $badge: ThemedStyle<ViewStyle> = () => ({
  width: BADGE_SIZE,
  height: BADGE_SIZE,
  borderRadius: BADGE_SIZE / 2,
  borderWidth: 1,
  alignItems: "center",
  justifyContent: "center",
})
const $dots: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
const $dot: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: DOT_SIZE,
  height: DOT_SIZE,
  borderRadius: DOT_SIZE / 2,
  backgroundColor: colors.separator,
})
const $headerRight: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
