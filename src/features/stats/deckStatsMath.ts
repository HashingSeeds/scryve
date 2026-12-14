import type { FunctionReturnType } from "convex/server"

import { honestRate, recordText } from "@/features/decks/deckCopy"
import type { StatsSource } from "@/features/decks/deckStatLines"

import type { api } from "../../../convex/_generated/api"

export type DeckSummary = FunctionReturnType<typeof api.deckStats.summary>
export type StatsSlice = DeckSummary["slices"][number]
export type MatchupSummary = DeckSummary["matchups"][number]
export type MatchupScope = "all" | "duel" | "multiplayer"
export type RecordCounts = Pick<StatsSlice, "games" | "wins" | "losses" | "draws">

export function sumSlices(
  slices: readonly StatsSlice[],
  source: StatsSource = "all",
  filter: {
    fingerprint?: string | null
    podSize?: number | null
    wentFirst?: boolean | null
    keptHand?: number | null
  } = {},
): RecordCounts {
  return slices.reduce(
    (total, slice) => {
      if (source !== "all" && slice.source !== source) return total
      if (filter.fingerprint !== undefined && slice.fingerprint !== filter.fingerprint) return total
      if (filter.podSize !== undefined && slice.podSize !== filter.podSize) return total
      if (filter.wentFirst !== undefined && slice.wentFirst !== filter.wentFirst) return total
      if (filter.keptHand !== undefined && slice.keptHand !== filter.keptHand) return total
      return {
        games: total.games + slice.games,
        wins: total.wins + slice.wins,
        losses: total.losses + slice.losses,
        draws: total.draws + slice.draws,
      }
    },
    { games: 0, wins: 0, losses: 0, draws: 0 },
  )
}

export function mulligansPerGame(slices: readonly StatsSlice[]) {
  const tracked = slices.filter((slice) => slice.mulligans !== null)
  const games = tracked.reduce((total, slice) => total + slice.games, 0)
  if (games === 0) return undefined
  return tracked.reduce((total, slice) => total + (slice.mulligans ?? 0) * slice.games, 0) / games
}

export function exactRecord(row: DeckSummary["all"], source: StatsSource): RecordCounts {
  const scryve = {
    games: row?.games ?? 0,
    wins: row?.wins ?? 0,
    losses: row?.losses ?? 0,
    draws: row?.draws ?? 0,
  }
  const manual = row?.manualMatches
  if (source === "scryve") return scryve
  return {
    games: (source === "all" ? scryve.games : 0) + (manual?.total ?? 0),
    wins: (source === "all" ? scryve.wins : 0) + (manual?.wins ?? 0),
    losses: (source === "all" ? scryve.losses : 0) + (manual?.losses ?? 0),
    draws: (source === "all" ? scryve.draws : 0) + (manual?.draws ?? 0),
  }
}

export { honestRate, recordText }

export function chanceRate(slices: readonly StatsSlice[], source: StatsSource = "all") {
  const pods = new Set(
    slices.flatMap((slice) =>
      slice.podSize !== null && slice.podSize > 0 && (source === "all" || slice.source === source)
        ? [slice.podSize]
        : [],
    ),
  )
  const common = [...pods]
    .map((podSize) => ({ podSize, record: sumSlices(slices, source, { podSize }) }))
    .sort((a, b) => b.record.games - a.record.games)[0]
  return common ? { ...common, expected: 1 / common.podSize } : undefined
}

export function likelyRange({ wins, losses, draws }: RecordCounts) {
  const games = wins + losses + draws
  if (!games) return undefined
  const z = 1.645
  const p = wins / games
  const denominator = 1 + (z * z) / games
  const center = (p + (z * z) / (2 * games)) / denominator
  const radius = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * games)) / games)) / denominator
  return { low: Math.round(100 * (center - radius)), high: Math.round(100 * (center + radius)) }
}

export function listStats(summary: DeckSummary, source: StatsSource = "all") {
  const fingerprints = new Set([
    ...summary.lists.map((row) => row.fingerprint),
    ...summary.slices.map((slice) => slice.fingerprint),
  ])
  const rows = [...fingerprints].map((fingerprint) => {
    const slices = summary.slices.filter((slice) => slice.fingerprint === fingerprint)
    const exact = summary.lists.find((row) => row.fingerprint === fingerprint)
    const firstAt = slices.length ? Math.min(...slices.map((slice) => slice.firstAt)) : undefined
    const lastAt = slices.length ? Math.max(...slices.map((slice) => slice.lastAt)) : undefined
    return {
      fingerprint,
      record: exact ? exactRecord(exact, source) : sumSlices(slices, source),
      firstAt,
      lastAt,
      sortAt: lastAt ?? 0,
    }
  })
  return rows.sort((a, b) => b.sortAt - a.sortAt)
}

export function matchupScopes(matchups: readonly MatchupSummary[]) {
  const hasDuel = matchups.some((row) => row.duel.games > 0)
  const hasMultiplayer = matchups.some((row) => row.multiplayer.games > 0)
  return { hasDuel, hasMultiplayer, showToggle: hasDuel && hasMultiplayer }
}

export function matchupRecord(row: MatchupSummary, scope: MatchupScope): RecordCounts {
  if (scope === "duel") return row.duel
  if (scope === "multiplayer") return row.multiplayer
  return {
    games: row.duel.games + row.multiplayer.games,
    wins: row.duel.wins + row.multiplayer.wins,
    losses: row.duel.losses + row.multiplayer.losses,
    draws: row.duel.draws + row.multiplayer.draws,
  }
}

export function matchupRows(matchups: readonly MatchupSummary[], scope: MatchupScope) {
  return matchups
    .map((row) => ({
      key: row.key,
      names: row.names,
      record: matchupRecord(row, scope),
      lastAt: row.lastAt,
    }))
    .filter((row) => row.record.games > 0)
    .sort((left, right) => {
      if (right.record.games !== left.record.games) return right.record.games - left.record.games
      if (right.lastAt !== left.lastAt) return right.lastAt - left.lastAt
      return left.key.localeCompare(right.key)
    })
}
