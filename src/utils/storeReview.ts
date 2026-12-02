import { Platform } from "react-native"

import { storage } from "@/utils/storage"

const GAMES_KEY = "scryve.review.completedGames.v1"
const ANSWERED_KEY = "scryve.review.requested.v1"
const SNOOZED_KEY = "scryve.review.snoozedAt.v1"
const HELP_SHOWN_KEY = "scryve.help.secondGameShown.v1"
const MIN_GAMES = 3
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000

export type RatingAnswer = "rate" | "feedback" | "later"

export function recordReviewCompletion(gameId: string) {
  try {
    if (storage.getBoolean(ANSWERED_KEY)) return
    const games = completedGames()
    if (games.length >= MIN_GAMES || games.includes(gameId)) return
    storage.set(GAMES_KEY, JSON.stringify([...games, gameId]))
  } catch {}
}

function completedGames(): string[] {
  const value: unknown = JSON.parse(storage.getString(GAMES_KEY) ?? "[]")
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
}

export function claimSecondGameHelp(gameId: string) {
  try {
    if (storage.getBoolean(HELP_SHOWN_KEY)) return false
    const games = completedGames()
    if (games.length !== 2 || games[1] !== gameId) return false
    storage.set(HELP_SHOWN_KEY, true)
    return true
  } catch {
    return false
  }
}

export function canAskForRating(now = Date.now()) {
  if (Platform.OS === "web") return false
  try {
    if (storage.getBoolean(ANSWERED_KEY) || completedGames().length < MIN_GAMES) return false
    const snoozedAt = storage.getNumber(SNOOZED_KEY)
    return snoozedAt === undefined || now - snoozedAt >= SNOOZE_MS
  } catch {
    return false
  }
}

export function answerRatingAsk(answer: RatingAnswer, now = Date.now()) {
  try {
    if (answer === "later" && storage.getNumber(SNOOZED_KEY) === undefined)
      storage.set(SNOOZED_KEY, now)
    else storage.set(ANSWERED_KEY, true)
  } catch {}
}
