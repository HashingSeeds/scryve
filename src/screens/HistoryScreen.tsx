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
import { formatConjunction, formatList, joinParts, separator } from "@/i18n/format"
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
  entryDeckNames,
  filterHistory,
  filterOptions,
  filtersActive,
  formatChoices,
  formatKeyLabel,
  groupMatchGames,
  historySections,
  isUnfinished,
  namedPlayers,
  withDeviceGames,
  NO_FILTERS,
  outcomeLabel,
  podSizeLabel,
  sortedByRecency,
  sourceLabel,
  systemLabel,
  tallyOutcomes,
  toggleSystem,
  whenLabel,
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

function titleFor(entry: HistoryEntry) {
  if (entry.match?.opponents)
    return translate("play:history.versus", { opponents: joinParts(entry.match.opponents) })
  const named = namedPlayers(entry)
  if (named.length === 0)
    return translate("play:summary.playerCount", { count: entry.players.length })
  return [formatList(named.map((player) => player.name)), othersLabel(entry, named.length)]
    .filter(Boolean)
    .join(" ")
}

function othersLabel(entry: HistoryEntry, named: number) {
  const count = entry.players.length - named
  return count > 0 ? translate("play:history.others", { count }) : undefined
}

function resultFor(entry: HistoryEntry) {
  const winners =
    entry.winnerNames?.length && !entry.match
      ? translate("play:summary.recap.won", { names: formatConjunction(entry.winnerNames) })
      : undefined
  if (entry.outcome === "win") return winners ?? translate("play:history.won")
  if (entry.outcome === "loss") return joinParts([translate("play:history.lost"), winners])
  if (entry.outcome === "draw") return translate("play:history.outcome.draw")
  return winners
}

function matchDetailsFor(match: HistoryMatchDetails, entry: HistoryEntry) {
  const games = match.games?.filter((game) => !isUnfinished(game)).length
  const decks = [...new Set(entryDeckNames(entry))]
  return [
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
  ]
}

function detailsFor(entry: HistoryEntry, now: number) {
  const gameNumber = entry.scryveMatch?.gameNumber
  const when = whenLabel(entry, now)
  if (entry.match)
    return joinParts([when, sourceLabel(entry), ...matchDetailsFor(entry.match, entry)])
  const decks = [...new Set(entryDeckNames(entry))]
  return joinParts([
    gameNumber === undefined
      ? undefined
      : translate("play:history.gameNumber", { number: gameNumber }),
    when,
    gameNumber === undefined ? sourceLabel(entry) : undefined,
    entry.logged ? translate("play:history.logged") : undefined,
    entry.status === "abandoned"
      ? translate(isUnfinished(entry) ? "play:history.unfinished" : "play:summary.abandoned")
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
  now,
  expanded,
  onPress,
}: {
  entry: HistoryEntry
  now: number
  expanded?: boolean
  onPress: () => void
}) {
  const { theme, themed } = useAppTheme()
  const group = entry.match?.games !== undefined
  const nested = entry.scryveMatch?.gameNumber !== undefined
  const named = entry.match?.opponents ? [] : namedPlayers(entry)
  const colored = named.some((player) => player.color)
  const others = othersLabel(entry, named.length)
  const title = titleFor(entry)
  const result = resultFor(entry)
  const details = detailsFor(entry, now)
  const tone = entry.status === "abandoned" ? "dim" : undefined
  const resultColor =
    entry.outcome === "win"
      ? theme.colors.tint
      : entry.outcome === "loss"
        ? theme.colors.error
        : theme.colors.text

  return (
    <TouchableOpacity
      testID={rowTestId(entry)}
      accessibilityRole="button"
      accessibilityLabel={joinParts([title, result, details])}
      {...(group ? { accessibilityState: { expanded: Boolean(expanded) } } : {})}
      activeOpacity={0.8}
      style={[themed($row), nested ? themed($nestedRow) : undefined]}
      onPress={onPress}
    >
      <View style={$styles.flex1}>
        {colored ? (
          <View style={themed($players)}>
            {named.map((player) => (
              <View key={player.id} style={themed($player)}>
                <View
                  style={[
                    themed($dot),
                    player.color ? { backgroundColor: player.color } : undefined,
                  ]}
                />
                <Text
                  size="sm"
                  weight="medium"
                  numberOfLines={1}
                  tone={tone}
                  style={$playerName}
                  text={player.name}
                />
              </View>
            ))}
            {others ? <Text size="sm" tone="dim" text={others} /> : null}
          </View>
        ) : (
          <Text size="sm" weight="medium" numberOfLines={2} tone={tone} text={title} />
        )}
        <Text size="xxs" numberOfLines={1} tone="dim">
          {result ? (
            <Text size="xxs" weight="medium" style={{ color: resultColor }} text={result} />
          ) : null}
          {result ? separator("common:separator") : null}
          {details}
        </Text>
      </View>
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
      <View style={themed($skeletonCopy)}>
        <View style={themed($skeletonTitle)} />
        <View style={themed($skeletonSubtitle)} />
      </View>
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
    const connectedEntries = connectedPage?.status === "ready" ? connectedPage.items : []
    return sortedByRecency(groupMatchGames(withDeviceGames(connectedEntries, games)))
  }, [games, connectedPage])
  const now = Date.now()
  const visible = filterHistory(entries, filters, now)
  const rows = historySections(visible, now).flatMap((section): HistoryListRow[] => [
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
        : record.wins + record.losses + record.draws === 0
          ? translate("play:history.gameCount", { count: countedGames.length })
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
    ...(filters.source === "all"
      ? []
      : [
          {
            key: "source",
            label: sourceLabel({ source: filters.source }),
            clear: () => patch({ source: "all" }),
          },
        ]),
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
            <View style={themed($summaryRow)}>
              <Text size="xs" tone="dim" style={$styles.flex1} text={countLabel} />
              <FilterButton
                testID="history-filters-button"
                count={filterCount}
                onPress={() => setFiltersOpen(true)}
              />
            </View>
            {headerNotice}
            {pastGamesFailed ? <AlertNote text={translate("board:claim.saveFailed")} /> : null}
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
            <Text weight="bold" size="xs" style={themed($sectionHeading)} text={row.label} />
          ) : (
            <HistoryRow
              entry={row.entry}
              now={now}
              expanded={expandedMatches.includes(row.entry.key)}
              onPress={() =>
                row.entry.match?.games
                  ? setExpandedMatches((current) => toggled(current, row.entry.key))
                  : row.entry.source === "local" && !row.entry.onAccount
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
          <FilterGroup heading={translate("play:history.filterSource")}>
            {SOURCES.map((source) => (
              <FilterPill
                key={source.value}
                testID={`history-source-${source.value}`}
                label={translate(source.labelTx)}
                selected={filters.source === source.value}
                onPress={() => patch({ source: source.value })}
              />
            ))}
          </FilterGroup>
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
const $summaryRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $chipWrap: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $dialogBody: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $sectionHeading: ThemedStyle<TextStyle> = ({ colors, spacing }) => ({
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: 1,
  marginTop: spacing.md,
  marginBottom: spacing.xs,
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: HISTORY_ROW_HEIGHT,
  marginStart: spacing.sm,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $nestedRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  marginStart: spacing.xl,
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
const $players: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: spacing.sm,
})
const $player: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  maxWidth: "100%",
})
const $playerName: TextStyle = { flexShrink: 1 }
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
