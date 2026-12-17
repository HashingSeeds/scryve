import { isPlayerMarkShape, type PlayerMarkShape } from "./appearance"

export const MIN_PLAYERS = 2
export const MAX_PLAYERS = 10
/** why: builds from before 7–10 seats draw at most six and don't say how many they can, so a game with more seats asks them to update. */
export const SEATS_BEFORE_CLIENT_LIMIT = 6
export const INVITE_LIFETIME_MS = 24 * 60 * 60 * 1000
export const MAX_MANUAL_CODE_CANDIDATES = 8
export const MAX_RULESET_LENGTH = 32
export const MAX_DISPLAY_NAME_LENGTH = 32
export const MAX_AVATAR_URL_LENGTH = 512
export const MEMBERSHIP_MIGRATION_VERSION = 1
export const HISTORY_MIGRATION_VERSION = 1
export const FREE_DECK_LIMIT = 2
export const MAX_PREMIUM_DECKS = 100
export const MAX_DECK_CARDS = 300
export const FREE_DECK_VERSIONS = 2
export const MAX_DECK_VERSIONS = 5
export const MAX_DECK_NOTE_LENGTH = 1000
export const MAX_VERSION_NAME_LENGTH = 40
export const STALE_GAME_INACTIVITY_MS = 30 * 24 * 60 * 60 * 1000
export const STALE_GAME_CLEANUP_BATCH_SIZE = 25
export const UNTOUCHED_REMATCH_LIFETIME_MS = 12 * 60 * 60 * 1000
export const MAX_EVENT_NAME_LENGTH = 80
export const MAX_GAME_NAME_LENGTH = 40
export const MAX_VENUE_LENGTH = 80
export const MAX_EVENT_ABOUT_LENGTH = 500
export const MAX_COVER_MEGABYTES = 5
const COVER_TYPES = ["image/jpeg", "image/png"]
export const MAX_ROUND_NUMBER = 99
// why: a date picked in a time zone ahead of the server may already read as tomorrow.
export const MATCH_FINISHED_AT_GRACE_MS = 24 * 60 * 60 * 1000

export function assertPlayerCount(count: number) {
  if (!Number.isInteger(count) || count < MIN_PLAYERS || count > MAX_PLAYERS) {
    throw new Error(`A connected lobby must have ${MIN_PLAYERS}–${MAX_PLAYERS} seats`)
  }
}

export function clientSeesSeats(playerCount: number, maxSeats = SEATS_BEFORE_CLIENT_LIMIT) {
  return playerCount <= maxSeats
}

export function assertStartingLife(life: number, { min, max }: { min: number; max: number }) {
  if (!Number.isInteger(life) || life < min || life > max)
    throw new Error(`Starting value must be ${min}–${max}`)
}

export function assertInviteToken(token: string) {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token))
    throw new Error("Invite token must contain at least 256 bits of URL-safe entropy")
}

export function assertRuleset(ruleset: string) {
  const value = ruleset.trim()
  if (value.length < 1 || value.length > MAX_RULESET_LENGTH)
    throw new Error(`Ruleset must be 1–${MAX_RULESET_LENGTH} characters`)
  return value
}

export function assertManualCodeCandidates(candidates: string[]) {
  if (candidates.length < 1 || candidates.length > MAX_MANUAL_CODE_CANDIDATES)
    throw new Error(`Provide 1–${MAX_MANUAL_CODE_CANDIDATES} manual code candidates`)
  for (const candidate of candidates) {
    if (candidate.length < 6 || candidate.length > 16)
      throw new Error("Manual code candidates must be 6–16 characters")
  }
}

export function normalizeManualCode(code: string) {
  const normalized = code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
  if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new Error("Manual code must be 6 letters or numbers")
  return normalized
}

export function assertAllowedColor(color: string) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(color)) throw new Error("Choose a valid six-digit color")
}

export function assertAllowedShape(shape: string, shapes?: readonly PlayerMarkShape[]) {
  if (!isPlayerMarkShape(shape) || (shapes && !shapes.includes(shape)))
    throw new Error("Choose an available player shape")
}

export function assertDisplayName(name: string) {
  const value = name.trim()
  if (value.length < 1 || value.length > MAX_DISPLAY_NAME_LENGTH)
    throw new Error(`Display name must be 1–${MAX_DISPLAY_NAME_LENGTH} characters`)
  return value
}

export function assertUsername(username: string) {
  const value = username.trim()
  if (value.length < 4 || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value))
    throw new Error("Username must be 4–64 letters, numbers, underscores, or hyphens")
  return value
}

export function normalizeUsername(username: string) {
  return assertUsername(username).toLowerCase()
}

export function assertDeckName(name: string) {
  const value = name.trim()
  if (value.length < 1 || value.length > 80) throw new Error("Deck name must be 1–80 characters")
  return value
}

export function assertDeckFormat(format: string) {
  const value = format.trim().toLowerCase()
  if (value.length < 1 || value.length > 32) throw new Error("Deck format must be 1–32 characters")
  return value
}

export function assertDeckNote(note: string) {
  const value = note.trim()
  if (value.length > MAX_DECK_NOTE_LENGTH)
    throw new Error(`Notes must be at most ${MAX_DECK_NOTE_LENGTH} characters`)
  return value
}

export function assertVersionName(name: string) {
  const value = name.trim()
  if (value.length < 1 || value.length > MAX_VERSION_NAME_LENGTH)
    throw new Error(`Version name must be 1–${MAX_VERSION_NAME_LENGTH} characters`)
  return value
}

export function assertEventName(name: string) {
  const value = name.trim()
  if (value.length > MAX_EVENT_NAME_LENGTH)
    throw new Error(`Event name must be at most ${MAX_EVENT_NAME_LENGTH} characters`)
  return value
}

export function assertGameName(name: string) {
  const value = name.trim()
  if (value.length > MAX_GAME_NAME_LENGTH)
    throw new Error(`Game name must be at most ${MAX_GAME_NAME_LENGTH} characters`)
  return value
}

export function assertRoundNumber(round: number) {
  if (!Number.isInteger(round) || round < 1 || round > MAX_ROUND_NUMBER)
    throw new Error(`Round must be 1–${MAX_ROUND_NUMBER}`)
  return round
}

export function assertMatchFinishedAt(finishedAt: number, now: number) {
  if (!Number.isFinite(finishedAt) || finishedAt <= 0) throw new Error("Choose a valid match date")
  if (finishedAt > now + MATCH_FINISHED_AT_GRACE_MS)
    throw new Error("Match date cannot be in the future")
  return finishedAt
}

export function assertAvatarUrl(avatarUrl: string | undefined) {
  if (avatarUrl === undefined) return undefined
  if (avatarUrl.length > MAX_AVATAR_URL_LENGTH)
    throw new Error(`Avatar URL must be at most ${MAX_AVATAR_URL_LENGTH} characters`)
  let parsed: URL
  try {
    parsed = new URL(avatarUrl)
  } catch {
    throw new Error("Avatar URL must be a valid HTTPS URL")
  }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password)
    throw new Error("Avatar URL must be a valid HTTPS URL without credentials")
  if (parsed.href.length > MAX_AVATAR_URL_LENGTH)
    throw new Error(
      `Avatar URL must be at most ${MAX_AVATAR_URL_LENGTH} characters after normalization`,
    )
  return parsed.href
}

export function inviteIsUsable(invite: { expiresAt: number; revokedAt?: number }, now: number) {
  return invite.revokedAt === undefined && invite.expiresAt > now
}

/** why: the app checks before uploading so a refused photo never lands in storage; the backend checks the stored file again. */
export const isCoverPhoto = ({ type, size }: { type?: string; size: number }) =>
  COVER_TYPES.includes(type ?? "") && size <= MAX_COVER_MEGABYTES * 1024 * 1024

export const SCRYFALL_COLLECTION_SIZE = 75
