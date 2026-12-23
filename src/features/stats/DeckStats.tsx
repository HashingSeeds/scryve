import { useCallback, useRef, useState, type ReactNode } from "react"
import { TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { router, useFocusEffect } from "expo-router"
import { usePaginatedQuery, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { EmptyState } from "@/components/EmptyState"
import { List, type ListRef } from "@/components/List"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { MIN_RATED_GAMES } from "@/features/decks/deckCopy"
import { statsSourceLabel } from "@/features/decks/deckStatLines"
import {
  chanceRate,
  exactRecord,
  honestRate,
  likelyRange,
  listStats,
  matchupRows,
  matchupScopes,
  recordText,
  mulligansPerGame,
  sumSlices,
  type MatchupScope,
} from "@/features/stats/deckStatsMath"
import {
  $content,
  $dim,
  $flex,
  $numbers,
  $section,
  $statsRow,
  ChevronSlot,
  DeckComparePrompt,
  listDetail,
  listLabel,
  MatchupRow,
  MatchupScopeToggle,
  statsDate,
  StatsRow,
  type DeckStatsParams,
} from "@/features/stats/DeckStatsParts"
import { fingerprintsToRead, labelLists } from "@/features/stats/listLabels"
import { useListCards } from "@/features/stats/useListCards"
import { formatList, formatNumber, formatRecord, formatSum, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"

import { api } from "../../../convex/_generated/api"
import { BREAKDOWN_SCAN } from "../../../convex/lib/deckStatsLimits"

export type DeckStatsProps = DeckStatsParams & {
  access?: CloudAccess
  header?: ReactNode
}

export function DeckStats({ access, header, ...params }: DeckStatsProps) {
  useFocusEffect(
    useCallback(() => {
      captureAnalytics("stats_viewed", { surface: "deck_stats" })
    }, []),
  )
  if (!access) {
    return (
      <View style={$flex}>
        {header}
        <EmptyState
          imageSource={null}
          headingTx="account:cloud.unavailableHeading"
          content={translate("account:cloud.localPlayAvailable")}
        />
      </View>
    )
  }
  return (
    <ConvexQueryBoundary
      resetKey={params.deckKey}
      fallback={({ retry }) => (
        <View style={$flex}>
          {header}
          <AlertNote text={translate("decks:stats.unavailable")} />
          <Button tx="common:retry" onPress={retry} />
        </View>
      )}
    >
      <DeckStatsContent {...params} access={access} header={header} />
    </ConvexQueryBoundary>
  )
}

const INITIAL_MATCHUPS = 8
const GAME_ROW_HEIGHT = 64

type ContentProps = DeckStatsParams & { access: CloudAccess; header?: ReactNode }

function DeckStatsContent({ access, deckKey, deckName, game, format, header }: ContentProps) {
  const { themed } = useAppTheme()
  const ready = access.ready && Boolean(deckKey)
  const summary = useQuery(api.deckStats.summary, ready ? { deckKey } : "skip")
  const capacity = useQuery(api.decks.capacity, ready ? {} : "skip")
  const [matchupScope, setMatchupScope] = useState<MatchupScope>("all")
  const [showAllMatchups, setShowAllMatchups] = useState(false)
  const [filter, setFilter] = useState<{
    source?: "scryve" | "manual"
    fingerprint?: string | null
    podSize?: number
    podScope?: "duel" | "multiplayer"
    matchupKey?: string
    wentFirst?: boolean | null
    keptHand?: number
    label: string
  }>()
  const [proPrompt, setProPrompt] = useState(false)
  const games = usePaginatedQuery(
    api.deckStats.games,
    ready
      ? {
          deckKey,
          ...(filter?.source ? { source: filter.source } : {}),
          ...(filter?.fingerprint !== undefined ? { fingerprint: filter.fingerprint } : {}),
          ...(filter?.podSize !== undefined ? { podSize: filter.podSize } : {}),
          ...(filter?.podScope !== undefined ? { podScope: filter.podScope } : {}),
          ...(filter?.matchupKey !== undefined ? { matchupKey: filter.matchupKey } : {}),
          ...(filter?.wentFirst !== undefined ? { wentFirst: filter.wentFirst } : {}),
          ...(filter?.keptHand !== undefined ? { keptHand: filter.keptHand } : {}),
        }
      : "skip",
    { initialNumItems: 20 },
  )
  const listRows = summary ? listStats(summary) : []
  const listContext = useListCards(deckKey, access.ownerId, fingerprintsToRead(listRows))
  const listRef = useRef<ListRef>(null)
  function showGames(next: NonNullable<typeof filter>) {
    setFilter(next)
    listRef.current?.scrollToOffset({ offset: 0, animated: false })
  }
  const notice = access.loading ? (
    <Text tx="decks:stats.loading" />
  ) : !access.ready ? (
    <EmptyState
      imageSource={null}
      headingTx={access.signedIn ? "decks:stats.unavailable" : "decks:stats.signIn"}
      content={access.signedIn ? (access.message ?? translate("account:cloud.reconnect")) : ""}
      button={
        access.actionLabel ?? translate(access.signedIn ? "common:tryAgain" : "account:signIn")
      }
      buttonOnPress={access.request}
    />
  ) : !deckKey ? (
    <EmptyState
      imageSource={null}
      headingTx="decks:stats.noResults"
      contentTx="decks:stats.emptyHint"
    />
  ) : !summary ? (
    <Text tx="decks:stats.loading" />
  ) : null
  if (notice || !summary)
    return (
      <View style={[themed($content), $hero]}>
        {header}
        {notice}
      </View>
    )
  const record = exactRecord(summary.all, "all")
  const empty = record.games === 0
  const rate = honestRate(record)
  const range = likelyRange(record)
  const chance = chanceRate(summary.slices)
  const lists = labelLists(listRows, listContext)
  const rawMatchups = summary.matchups ?? []
  const scopes = matchupScopes(rawMatchups)
  const activeMatchupScope: MatchupScope = scopes.showToggle
    ? matchupScope
    : scopes.hasDuel
      ? "duel"
      : "multiplayer"
  const matchupList = matchupRows(rawMatchups, activeMatchupScope)
  const shownMatchups = showAllMatchups ? matchupList : matchupList.slice(0, INITIAL_MATCHUPS)
  const podRows = [...new Set(summary.slices.map((slice) => slice.podSize))]
    .sort((a, b) => (b ?? 0) - (a ?? 0))
    .map((podSize) => ({ podSize, record: sumSlices(summary.slices, "all", { podSize }) }))
  const turnOrderRows = summary.slices.some((slice) => slice.wentFirst !== null)
    ? ([true, false, null] as const)
        .map((wentFirst) => ({
          wentFirst,
          record: sumSlices(summary.slices, "all", { wentFirst }),
        }))
        .filter((row) => row.record.games > 0)
    : []
  const handRows = [
    ...new Set(
      summary.slices.flatMap((slice) => (slice.keptHand === null ? [] : [slice.keptHand])),
    ),
  ]
    .sort((a, b) => b - a)
    .map((keptHand) => ({ keptHand, record: sumSlices(summary.slices, "all", { keptHand }) }))
  const perGame = mulligansPerGame(summary.slices)
  const sourceRows = (["scryve", "manual"] as const).map((value) => ({
    value,
    record: exactRecord(summary.all, value),
  }))
  const [newest, previous] = lists.filter((list) => list.fingerprint !== null)
  const comparePreview = newest && previous ? ([newest, previous] as const) : undefined
  const showSources = sourceRows.every((row) => row.record.games > 0)
  const smallSample = [
    record,
    ...lists.map((list) => list.record),
    ...matchupList.map((row) => row.record),
    ...podRows.map((row) => row.record),
    ...turnOrderRows.map((row) => row.record),
    ...handRows.map((row) => row.record),
    ...(showSources ? sourceRows.map((row) => row.record) : []),
  ].some((row) => row.games > 0 && honestRate(row).tooFew)
  const manualMatches = summary.all?.manualMatches
  const connectedMatches = summary.all?.connectedMatches
  return (
    <>
      <List
        ref={listRef}
        style={$flex}
        contentContainerStyle={themed($content)}
        data={games.results}
        keyExtractor={(result) => result.resultId}
        estimatedItemSize={GAME_ROW_HEIGHT}
        ListHeaderComponent={
          <>
            {header}
            {empty ? (
              <View style={$hero}>
                <Text weight="medium" tx="decks:stats.noResults" />
                <Text size="sm" tone="dim" tx="decks:stats.emptyHint" />
              </View>
            ) : null}
            {!filter && !empty ? (
              <>
                <View style={$hero}>
                  <Text testID="stats-headline" text={rate.text} style={[$headline, $numbers]} />
                  <Text
                    text={joinParts([
                      rate.tooFew ? undefined : recordText(record),
                      translate("decks:stats.gameCount", { count: record.games }),
                    ])}
                    style={$numbers}
                  />
                  {manualMatches || connectedMatches ? (
                    <Text
                      size="xs"
                      tone="dim"
                      text={translate("decks:stats.matchesRecord", {
                        record: formatRecord(
                          (manualMatches?.wins ?? 0) + (connectedMatches?.wins ?? 0),
                          (manualMatches?.losses ?? 0) + (connectedMatches?.losses ?? 0),
                          (manualMatches?.draws ?? 0) + (connectedMatches?.draws ?? 0),
                        ),
                      })}
                    />
                  ) : null}
                  {chance && !honestRate(chance.record).tooFew ? (
                    <Text
                      size="xs"
                      tone="dim"
                      tx="decks:stats.chance"
                      txOptions={{
                        rate: chance.record.wins / honestRate(chance.record).games,
                        podSize: chance.podSize,
                        expected: chance.expected,
                      }}
                    />
                  ) : null}
                  {range ? (
                    <Text
                      size="xs"
                      tone="dim"
                      tx="decks:stats.likely"
                      txOptions={{ low: range.low / 100, high: range.high / 100 }}
                    />
                  ) : null}
                  {smallSample ? (
                    <Text
                      size="xs"
                      tone="dim"
                      tx="decks:stats.smallSample"
                      txOptions={{ count: MIN_RATED_GAMES }}
                    />
                  ) : null}
                </View>
                {!summary.scannedAll ? (
                  <Text
                    size="xs"
                    tone="dim"
                    tx="decks:stats.limited"
                    txOptions={{ count: BREAKDOWN_SCAN }}
                  />
                ) : null}
                {lists.length ? (
                  <>
                    <SectionHeader
                      label={translate("decks:stats.lists")}
                      style={themed($section)}
                      action={
                        lists.filter((list) => list.fingerprint !== null).length < 2 ? undefined : (
                          <TextAction
                            testID="stats-compare"
                            tx="decks:stats.compare"
                            disabled={!capacity}
                            style={$laneAction}
                            onPress={() =>
                              capacity?.premium
                                ? router.push({
                                    pathname: "/connected/decks/compare",
                                    params: { deckKey, deckName, game, format },
                                  })
                                : setProPrompt(true)
                            }
                          />
                        )
                      }
                    />
                    {lists.map((list) => (
                      <StatsRow
                        key={list.fingerprint ?? "untracked"}
                        testID={`stats-list-${list.fingerprint ?? "untracked"}`}
                        label={listLabel(list)}
                        detail={listDetail(list)}
                        record={list.record}
                        onPress={() =>
                          showGames({ fingerprint: list.fingerprint, label: listLabel(list) })
                        }
                      />
                    ))}
                  </>
                ) : null}
                {matchupList.length ? (
                  <>
                    <SectionHeader
                      testID="stats-matchups-header"
                      label={translate("decks:stats.matchups")}
                      style={themed($section)}
                      action={
                        scopes.showToggle ? (
                          <MatchupScopeToggle
                            scope={activeMatchupScope}
                            onSelect={setMatchupScope}
                          />
                        ) : undefined
                      }
                    />
                    {shownMatchups.map((row) => {
                      const label = formatSum(row.names)
                      const scopedFilter = scopes.showToggle && activeMatchupScope !== "all"
                      const filterLabel = scopedFilter
                        ? joinParts([
                            label,
                            activeMatchupScope === "duel"
                              ? translate("decks:stats.scopeDuel", { count: 2 })
                              : translate("decks:stats.scopeMultiplayer", { count: 3 }),
                          ])
                        : label
                      return (
                        <MatchupRow
                          key={row.key}
                          testID={`stats-matchup-${row.key}`}
                          label={label}
                          record={row.record}
                          scope={activeMatchupScope}
                          onPress={() =>
                            showGames({
                              matchupKey: row.key,
                              ...(scopedFilter ? { podScope: activeMatchupScope } : {}),
                              label: filterLabel,
                            })
                          }
                        />
                      )
                    })}
                    {matchupList.length > INITIAL_MATCHUPS ? (
                      <View style={themed($matchupToggleRow)}>
                        <TextAction
                          testID="stats-matchups-more"
                          text={
                            showAllMatchups
                              ? translate("decks:stats.showFewerMatchups")
                              : translate("decks:stats.showAllMatchups", {
                                  count: matchupList.length,
                                })
                          }
                          onPress={() => setShowAllMatchups((current) => !current)}
                        />
                      </View>
                    ) : null}
                  </>
                ) : null}
                {podRows.length ? (
                  <>
                    <SectionHeader
                      label={translate("decks:stats.podSize")}
                      style={themed($section)}
                    />
                    {podRows.map(({ podSize, record: podRecord }) => (
                      <StatsRow
                        key={podSize ?? "unknown"}
                        label={
                          podSize === null
                            ? translate("decks:stats.unknownPod")
                            : translate("decks:stats.players", { count: podSize })
                        }
                        record={podRecord}
                        onPress={
                          podSize === null
                            ? undefined
                            : () =>
                                showGames({
                                  podSize,
                                  label: translate("decks:stats.players", { count: podSize }),
                                })
                        }
                      />
                    ))}
                  </>
                ) : null}
                {turnOrderRows.length ? (
                  <>
                    <SectionHeader
                      label={translate("decks:stats.turnOrder")}
                      style={themed($section)}
                    />
                    {turnOrderRows.map(({ wentFirst, record: turnRecord }) => {
                      const label = translate(
                        wentFirst === null
                          ? "decks:stats.turnOrderNotTracked"
                          : wentFirst
                            ? "decks:stats.wentFirst"
                            : "decks:stats.notFirst",
                      )
                      return (
                        <StatsRow
                          key={String(wentFirst)}
                          testID={`stats-turn-order-${wentFirst}`}
                          label={label}
                          record={turnRecord}
                          onPress={() => showGames({ wentFirst, label })}
                        />
                      )
                    })}
                  </>
                ) : null}
                {handRows.length ? (
                  <>
                    <SectionHeader
                      label={translate("decks:stats.openingHand")}
                      style={themed($section)}
                    />
                    {handRows.map(({ keptHand, record: handRecord }) => {
                      const label = translate("decks:stats.keptHand", { count: keptHand })
                      return (
                        <StatsRow
                          key={keptHand}
                          testID={`stats-kept-hand-${keptHand}`}
                          label={label}
                          record={handRecord}
                          onPress={() => showGames({ keptHand, label })}
                        />
                      )
                    })}
                    {perGame === undefined ? null : (
                      <Text
                        testID="stats-mulligans-per-game"
                        size="xs"
                        tone="dim"
                        text={translate("decks:stats.mulligansPerGame", {
                          value: formatNumber(perGame, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          }),
                        })}
                      />
                    )}
                  </>
                ) : null}
                {showSources ? (
                  <>
                    <SectionHeader
                      label={translate("decks:stats.sources")}
                      style={themed($section)}
                    />
                    {sourceRows.map(({ value, record: sourceRecord }) => (
                      <StatsRow
                        key={value}
                        testID={`stats-source-${value}`}
                        label={statsSourceLabel(value)}
                        record={sourceRecord}
                        onPress={() => showGames({ source: value, label: statsSourceLabel(value) })}
                      />
                    ))}
                  </>
                ) : null}
              </>
            ) : null}
            {empty ? null : (
              <SectionHeader
                style={themed($section)}
                label={
                  filter
                    ? joinParts([translate("decks:stats.games"), filter.label])
                    : translate("decks:stats.games")
                }
                action={
                  filter ? (
                    <TextAction
                      tx="decks:stats.all"
                      style={$laneAction}
                      onPress={() => setFilter(undefined)}
                    />
                  ) : undefined
                }
              />
            )}
          </>
        }
        ListEmptyComponent={
          !empty && (games.status === "LoadingFirstPage" || games.status === "Exhausted") ? (
            <Text
              size="sm"
              tone="dim"
              tx={
                games.status === "LoadingFirstPage"
                  ? "decks:stats.loading"
                  : "decks:stats.noResults"
              }
            />
          ) : null
        }
        renderItem={({ item }) => {
          const letter = translate(
            item.outcome === "win"
              ? "decks:stats.winLetter"
              : item.outcome === "loss"
                ? "decks:stats.lossLetter"
                : item.outcome === "draw"
                  ? "decks:stats.drawLetter"
                  : "decks:stats.unknownLetter",
          )
          return (
            <TouchableOpacity
              accessibilityRole="button"
              testID={`stats-game-${item.resultId}`}
              disabled={!item.gamePublicId && !item.matchPublicId}
              style={themed($statsRow)}
              onPress={() =>
                item.gamePublicId
                  ? router.push({
                      pathname: "/history/[gameId]",
                      params: {
                        gameId: item.gamePublicId,
                        ...(item.source === "connected" ? { source: "connected" } : {}),
                      },
                    })
                  : item.matchPublicId
                    ? router.push({
                        pathname: "/history/match/[publicId]",
                        params: { publicId: item.matchPublicId },
                      })
                    : undefined
              }
            >
              <Text
                text={letter}
                weight="bold"
                style={themed(
                  item.outcome === "win" ? $win : item.outcome === "loss" ? $loss : $dim,
                )}
              />
              <View style={$flex}>
                <Text
                  size="sm"
                  weight="medium"
                  text={joinParts([
                    statsDate(item.finishedAt),
                    item.podSize === null
                      ? translate("decks:stats.unknownPod")
                      : translate("decks:stats.players", { count: item.podSize }),
                  ])}
                />
                <Text
                  size="meta"
                  tone="dim"
                  text={
                    item.opponents.length
                      ? formatList(
                          item.opponents.map((opponent) =>
                            joinParts([
                              opponent.name,
                              opponent.deckName ??
                                (opponent.identity?.length
                                  ? formatSum(opponent.identity.map((card) => card.name))
                                  : undefined),
                            ]),
                          ),
                        )
                      : translate("decks:stats.opponentsMissing")
                  }
                />
              </View>
              <ChevronSlot shown={Boolean(item.gamePublicId || item.matchPublicId)} />
            </TouchableOpacity>
          )
        }}
        ListFooterComponent={
          games.status === "CanLoadMore" || games.status === "LoadingMore" ? (
            <Button
              testID="stats-more-games"
              tx="decks:stats.moreGames"
              disabled={games.status === "LoadingMore"}
              onPress={() => games.loadMore(20)}
            />
          ) : null
        }
      />
      {proPrompt ? (
        <DeckComparePrompt preview={comparePreview} onClose={() => setProPrompt(false)} />
      ) : null}
    </>
  )
}

const $hero: ViewStyle = { paddingVertical: 24, gap: 4 }
const $headline: TextStyle = { fontSize: 64, lineHeight: 76, fontWeight: "700" }
const $laneAction: ViewStyle = { alignItems: "flex-end" }
const $matchupToggleRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.xs,
  alignItems: "flex-start",
})
const $win: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $loss: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
