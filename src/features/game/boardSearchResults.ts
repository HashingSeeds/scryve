import {
  excerptSegments,
  normalizeRuleNumber,
  ruleContext,
  rulePreviewText,
  ruleReferences,
  type ComprehensiveRules,
  type RuleSearchResult,
} from "@/features/rules/comprehensiveRules"

import type { BoardCardMatch } from "./boardCardSearch"
import type { BoardSearchHit, BoardSearchRow, BoardSearchTab } from "./boardSearchTypes"

const MAX_ROWS = 5
const PER_SOURCE_IN_ALL = 2

function rulesLeadAll(
  query: string,
  cards: readonly BoardSearchHit[],
  rules: readonly BoardSearchHit[],
) {
  if (cards.length === 0) return true
  if (cards[0]?.exact) return false
  return Boolean(rules[0]?.exact) || query.split(/\s+/).filter(Boolean).length >= 3
}

function fillAll(
  fill: readonly (readonly BoardSearchRow[])[],
  reserved: readonly BoardSearchRow[] = [],
) {
  const sources = [...fill, reserved]
  const rows: BoardSearchRow[] = []
  const taken = sources.map((source) => {
    const slice = source.slice(0, PER_SOURCE_IN_ALL)
    rows.push(...slice)
    return slice.length
  })
  for (let i = 0; i < fill.length && rows.length < MAX_ROWS; i++) {
    const extra = fill[i].slice(taken[i], taken[i] + (MAX_ROWS - rows.length))
    rows.push(...extra)
  }
  return rows
}

export function selectBoardResults(
  query: string,
  tab: BoardSearchTab,
  cards: readonly BoardSearchHit[],
  rules: readonly BoardSearchHit[],
  other: readonly (readonly BoardSearchRow[])[] = [],
  reserved: readonly BoardSearchRow[] = [],
): BoardSearchRow[] {
  const cardRows = cards.map((hit) => ({ ...hit, tag: "card" as const }))
  const ruleRows = rules.map((hit) => ({ ...hit, tag: hit.tag ?? ("rule" as const) }))
  if (tab === "cards") return cardRows.slice(0, MAX_ROWS)
  if (tab === "rules") return ruleRows.slice(0, MAX_ROWS)
  if (tab !== "all") return []
  const primary = rulesLeadAll(query, cards, rules) ? ruleRows : cardRows
  const secondary = primary === ruleRows ? cardRows : ruleRows
  return fillAll([primary, secondary, ...other], reserved)
}

export function boardCardRows(matches: readonly BoardCardMatch[], query: string): BoardSearchHit[] {
  return matches.map(({ card, excerpt }) => ({
    key: `card:${card.cardId}`,
    title: card.name,
    detail: excerpt ?? card.typeLine,
    detailLines: excerpt ? 2 : undefined,
    exact: card.name.toLowerCase() === query.trim().toLowerCase(),
    target: { kind: "card", card },
  }))
}

export function boardRuleRows(
  rules: ComprehensiveRules,
  results: readonly RuleSearchResult[],
  query: string,
  references: RegExp,
): BoardSearchHit[] {
  const needle = query.trim().toLowerCase()
  const ruleNumber = normalizeRuleNumber(needle)
  const rows = results.flatMap((result): BoardSearchHit[] => {
    if (result.kind === "term") {
      const citedId =
        result.entry.ruleId ??
        ruleReferences(result.entry.text, references).find((part) => typeof part !== "string")?.id
      return citedId
        ? [
            {
              key: `term:${result.entry.term}`,
              title: result.entry.term,
              value: citedId,
              detail: result.entry.text,
              detailSegments: excerptSegments(result.entry.text),
              exact: result.entry.term.toLowerCase() === needle,
              target: { kind: "rule", ruleId: citedId },
            },
          ]
        : []
    }
    const context = ruleContext(rules, result.rule.id)
    const heading = context?.topic ?? context?.section.title
    const preview = rulePreviewText(context?.group ?? [result.rule], result.rule)
    return [
      {
        key: `rule:${result.rule.id}`,
        title: heading ?? result.rule.id,
        value: heading ? result.rule.id : undefined,
        detail: preview,
        detailSegments: excerptSegments(preview, result.matched, result.partial),
        exact: Boolean(ruleNumber),
        target: { kind: "rule", ruleId: result.rule.id },
      },
    ]
  })
  const exact = rows.findIndex((hit) => hit.key.toLowerCase() === `term:${needle}`)
  return exact > 0 ? [rows[exact], ...rows.filter((_, index) => index !== exact)] : rows
}
