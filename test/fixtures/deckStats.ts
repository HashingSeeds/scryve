import type { DeckSummary } from "@/features/stats/deckStatsMath"

import type { Id } from "../../convex/_generated/dataModel"

const totals = {
  _id: "totals" as Id<"deckKeyStats">,
  _creationTime: 1,
  userId: "owner" as Id<"users">,
  deckKey: "key",
  fingerprint: "all",
  games: 20,
  wins: 12,
  losses: 8,
  draws: 0,
  unknown: 0,
  updatedAt: 30,
  manualGames: { total: 12, wins: 7, losses: 5, draws: 0, unknown: 0 },
  manualMatches: { total: 5, wins: 3, losses: 2, draws: 0, unknown: 0 },
}
const { manualGames: _manualGames, manualMatches: _manualMatches, ...listTotals } = totals
export const deckStatsSummary: DeckSummary = {
  all: totals,
  lists: [
    { ...listTotals, fingerprint: "current", games: 8, wins: 4, losses: 4 },
    { ...listTotals, fingerprint: "previous", games: 12, wins: 8, losses: 4 },
  ],
  slices: [
    {
      source: "scryve",
      fingerprint: "current",
      podSize: 4,
      wentFirst: true,
      keptHand: null,
      mulligans: null,
      games: 8,
      wins: 4,
      losses: 4,
      draws: 0,
      firstAt: 20,
      lastAt: 30,
    },
    {
      source: "scryve",
      fingerprint: "previous",
      podSize: 2,
      wentFirst: false,
      keptHand: null,
      mulligans: null,
      games: 12,
      wins: 8,
      losses: 4,
      draws: 0,
      firstAt: 1,
      lastAt: 10,
    },
    {
      source: "manual",
      fingerprint: null,
      podSize: null,
      wentFirst: null,
      keptHand: null,
      mulligans: null,
      games: 5,
      wins: 3,
      losses: 2,
      draws: 0,
      firstAt: 5,
      lastAt: 6,
    },
  ],
  matchups: [
    {
      key: "name:boros energy",
      names: ["Boros Energy"],
      duel: { games: 12, wins: 8, losses: 4, draws: 0 },
      multiplayer: { games: 0, wins: 0, losses: 0, draws: 0 },
      lastAt: 30,
    },
    {
      key: "id:atraxa",
      names: ["Atraxa, Praetors' Voice"],
      duel: { games: 2, wins: 1, losses: 1, draws: 0 },
      multiplayer: { games: 4, wins: 2, losses: 2, draws: 0 },
      lastAt: 25,
    },
    {
      key: "id:krenko",
      names: ["Krenko, Mob Boss"],
      duel: { games: 0, wins: 0, losses: 0, draws: 0 },
      multiplayer: { games: 6, wins: 2, losses: 4, draws: 0 },
      lastAt: 20,
    },
  ],
  scannedAll: false,
}
export const deckStatsAccess = {
  ready: true,
  loading: false,
  signedIn: true,
  ownerId: "owner",
  request: jest.fn(),
}
export const deckStatsParams = { deckKey: "key", deckName: "Burn", game: "mtg", format: "modern" }
