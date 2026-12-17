import { cardsWithText, type MagicCards } from "@/features/decks/localMagicSearch"
import { normalizeRuleNumber } from "@/features/rules/comprehensiveRules"

import type { BoardSearchHit } from "./boardSearchRows"
import type { LocalCard } from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"

export type BoardCardMatch = { card: LocalCard; excerpt?: string }
const EFFECT_CANDIDATES = 20

const namesHolding = (names: readonly LocalCard[], key: string) =>
  names.filter((card) => {
    const nameWords = textSearchKey(card.name).split(" ")
    return key.split(" ").every((word) => nameWords.some((name) => name.startsWith(word)))
  })

export function needsMagicText(query: string, names: readonly LocalCard[]) {
  const key = textSearchKey(query)
  return (
    key.length >= 3 &&
    key.includes(" ") &&
    !normalizeRuleNumber(query.trim().toLowerCase()) &&
    namesHolding(names, key).length === 0
  )
}

export function boardCardMatches(
  names: readonly LocalCard[],
  magic: MagicCards | undefined,
  query: string,
  limit: number,
  resolve: (names: string[]) => LocalCard[],
): BoardCardMatch[] {
  const direct = namesHolding(names, textSearchKey(query))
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
    const records = new Map<string, LocalCard>()
    for (const card of resolve(effects.map(({ card }) => textSearchKey(card.name))))
      if (!records.has(textSearchKey(card.name))) records.set(textSearchKey(card.name), card)
    for (const effect of effects) {
      const card = records.get(textSearchKey(effect.card.name))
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
