import { cardsWithText, type MagicCards } from "@/features/decks/localMagicSearch"
import { normalizeRuleNumber } from "@/features/rules/comprehensiveRules"

import type { BoardSearchHit } from "./boardSearchRows"
import type { LocalCard } from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"

/** why: a card whose rules text matched carries its excerpt, so the row shows why it matched. */
export type BoardCardMatch = { card: LocalCard; excerpt?: string }
const EFFECT_CANDIDATES = 20

/** why: the Magic text index is tens of MB, so the board loads it only for multi-word queries that are not a card name or rule number. */
export function needsMagicText(query: string, names: readonly LocalCard[]) {
  const key = textSearchKey(query)
  return (
    key.length >= 3 &&
    key.includes(" ") &&
    !normalizeRuleNumber(query.trim().toLowerCase()) &&
    !names.some((card) => textSearchKey(card.name) === key)
  )
}

/** why: names that hold every typed word lead, then text matches resolved to local card records in one SQLite batch, then fuzzy names. */
export function boardCardMatches(
  names: readonly LocalCard[],
  magic: MagicCards | undefined,
  query: string,
  limit: number,
  resolve: (names: string[]) => LocalCard[],
): BoardCardMatch[] {
  const key = textSearchKey(query)
  const words = key.split(" ")
  const direct = names.filter((card) =>
    words.every((word) => textSearchKey(card.name).includes(word)),
  )
  const matched: BoardCardMatch[] = direct.map((card) => ({ card }))
  if (magic && matched.length < limit) {
    const effects = cardsWithText(
      magic,
      {
        text: query,
        commander: false,
        colors: [],
        colorMatch: "exact",
        filters: {},
      },
      new Set(direct.map((card) => card.name)),
    ).slice(0, EFFECT_CANDIDATES)
    const records = new Map(
      resolve(effects.map(({ card }) => textSearchKey(card.name))).map((card) => [card.name, card]),
    )
    for (const effect of effects) {
      const card = records.get(effect.card.name)
      if (card) matched.push({ card, excerpt: effect.excerpt })
    }
  }
  const seen = new Set(matched.map(({ card }) => card.cardId))
  return [
    ...matched,
    ...names.filter((card) => !seen.has(card.cardId)).map((card) => ({ card })),
  ].slice(0, limit)
}

export function boardCardRows(matches: readonly BoardCardMatch[], query: string): BoardSearchHit[] {
  const needle = query.trim().toLowerCase()
  return matches.map(({ card, excerpt }) => ({
    key: `card:${card.cardId}`,
    title: card.name,
    detail: excerpt ?? card.typeLine,
    detailLines: excerpt ? 2 : undefined,
    exact: card.name.toLowerCase() === needle,
    target: { kind: "card", card },
  }))
}
