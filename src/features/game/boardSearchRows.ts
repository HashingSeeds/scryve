import { normalizeManualCode } from "@/features/connected/inviteLinks"
import { translate } from "@/i18n/translate"

import type { LocalCard } from "../../../convex/lib/localCards"

export type BoardSearchScope = "all" | "cards" | "rules" | "join"
export type BoardScreen = "history" | "account" | "settings" | "events" | "support" | "decks"

export type BoardSearchTarget =
  | { kind: "join"; code: string }
  | { kind: "card"; card: LocalCard }
  | { kind: "rule"; ruleId?: string }
  | { kind: "deck" }
  | { kind: "screen"; screen: BoardScreen }

export type BoardSearchTag = "game" | "card" | "rule" | "deck" | "goTo"

export interface BoardSearchRow {
  key: string
  tag: BoardSearchTag
  title: string
  detail?: string
  /** why: the join hint and "nothing found" rows explain, so they have nowhere to go. */
  target?: BoardSearchTarget
}

export type BoardSearchHit = Omit<BoardSearchRow, "tag">

const MAX_ROWS = 5
// why: in the open search one source could fill every row, so each gets two and the rest can still show.
const PER_SOURCE_IN_ALL = 2

/** why: the search's sources run as hooks, so they arrive already searched; this decides which show, in what order, and how many. */
export function boardSearchRows({
  query,
  scope,
  cards,
  rules,
  decks,
  screens,
}: {
  query: string
  scope: BoardSearchScope
  cards: readonly BoardSearchHit[]
  rules: readonly BoardSearchHit[]
  decks: readonly string[]
  screens: readonly { screen: BoardScreen; label: string }[]
}): BoardSearchRow[] {
  const text = query.trim()
  const needle = text.toLowerCase()
  const want = (source: BoardSearchScope) => scope === "all" || scope === source
  const take = <T>(items: readonly T[]) =>
    items.slice(0, scope === "all" ? PER_SOURCE_IN_ALL : MAX_ROWS)
  const rows: BoardSearchRow[] = []

  const code = normalizeManualCode(text)
  const cardNamed = cards.some((card) => card.title.toLowerCase().startsWith(needle))
  if (want("join") && code && (scope === "join" || !cardNamed))
    rows.push({
      key: `join:${code}`,
      tag: "game",
      title: translate("board:search.join", { code }),
      target: { kind: "join", code },
    })
  if (scope === "join") {
    return rows.length
      ? rows
      : [{ key: "join-hint", tag: "game", title: translate("board:search.joinHint") }]
  }
  // why: a game whose rules live on the publisher's site has one row, the link, and it shows before any typing.
  if (!text)
    return scope === "rules" ? rules.slice(0, 1).map((hit) => ({ ...hit, tag: "rule" })) : []

  if (want("cards")) rows.push(...take(cards).map((hit) => ({ ...hit, tag: "card" as const })))
  if (want("rules")) rows.push(...take(rules).map((hit) => ({ ...hit, tag: "rule" as const })))
  if (scope === "all") {
    rows.push(
      ...take(decks.filter((name) => name.toLowerCase().includes(needle))).map(
        (name): BoardSearchRow => ({
          key: `deck:${name}`,
          tag: "deck",
          title: name,
          target: { kind: "deck" },
        }),
      ),
      ...screens
        .filter(({ label }) => label.toLowerCase().startsWith(needle))
        .map(({ screen, label }): BoardSearchRow => ({
          key: `screen:${screen}`,
          tag: "goTo",
          title: label,
          target: { kind: "screen", screen },
        })),
    )
  }
  // why: in the Rules scope it opens Rules, where a first download that failed here can retry.
  if (!rows.length)
    rows.push(
      scope === "rules"
        ? {
            key: "nothing",
            tag: "rule",
            title: translate("board:search.nothing", { query: text }),
            detail: translate("board:search.openRules"),
            target: { kind: "rule" },
          }
        : {
            key: "nothing",
            tag: "card",
            title: translate("board:search.nothing", { query: text }),
          },
    )
  return rows.slice(0, MAX_ROWS)
}
