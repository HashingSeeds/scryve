import { objectRecord } from "./scryfall"
import type { SystemId } from "./systems"

export type CardRuling = {
  comment: string
  publishedAt?: string
  question?: string
  source?: string
}

export type CardRulingsEntry = {
  cardId: string
  oracleId?: string
  rulings: CardRuling[]
}

export const CARD_RULINGS_GAMES = ["mtg"] as const satisfies readonly SystemId[]
export type CardRulingsGame = (typeof CARD_RULINGS_GAMES)[number]

export function isCardRulingsGame(game: string): game is CardRulingsGame {
  return CARD_RULINGS_GAMES.some((candidate) => candidate === game)
}

export function cardRulingsPath(game: CardRulingsGame) {
  return `/datasets/${game}/rulings.jsonl`
}

export function cardRulingsUrl(game: CardRulingsGame) {
  return `https://ygo-images.scryve.sow.care${cardRulingsPath(game)}`
}

export function rulingIdentity(ruling: CardRuling): string {
  return `${ruling.publishedAt ?? ""}\u0000${ruling.question ?? ""}\u0000${ruling.comment}`
}

export function encodeCardRulings(version: string, entries: readonly CardRulingsEntry[]) {
  return [JSON.stringify({ version }), ...entries.map((entry) => JSON.stringify(entry))].join("\n")
}

export function cardRulingsVersion(header: string): string {
  const version = objectRecord(JSON.parse(header))?.version
  if (typeof version !== "string") throw new Error("Card rulings file is missing its version")
  return version
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

export function decodeCardRulingsEntry(line: string): CardRulingsEntry | undefined {
  const entry = objectRecord(JSON.parse(line))
  const cardId = optionalString(entry?.cardId) ?? optionalString(entry?.oracleId)
  if (!entry || !cardId || !Array.isArray(entry.rulings)) return undefined
  const rulings: CardRuling[] = []
  for (const item of entry.rulings) {
    const ruling = objectRecord(item)
    const comment = optionalString(ruling?.comment)
    if (!comment) continue
    const publishedAt = optionalString(ruling?.publishedAt)
    const question = optionalString(ruling?.question)
    const source = optionalString(ruling?.source)
    rulings.push({
      comment,
      ...(publishedAt ? { publishedAt } : {}),
      ...(question ? { question } : {}),
      ...(source ? { source } : {}),
    })
  }
  if (rulings.length === 0) return undefined
  const oracleId = optionalString(entry.oracleId)
  return { cardId, ...(oracleId ? { oracleId } : {}), rulings }
}
