import { cardsWithText, type MagicCards } from "@/features/decks/localMagicSearch"
import { normalizeRuleNumber } from "@/features/rules/comprehensiveRules"

import type { LocalCard } from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"

export type BoardCardMatch = { card: LocalCard; excerpt?: string }
const EFFECT_CANDIDATES = 20

export function needsMagicText(query: string, names: readonly LocalCard[]) {
  const key = textSearchKey(query)
  return (
    key.length >= 3 &&
    key.includes(" ") &&
    !normalizeRuleNumber(query.trim().toLowerCase()) &&
    !names.some((card) => textSearchKey(card.name) === key)
  )
}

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
