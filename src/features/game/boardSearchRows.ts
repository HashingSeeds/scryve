import type { IconTypes } from "@/components/Icon"
import type { FeedbackSummary } from "@/features/feedback/FeedbackSummarySource"
import { matchesWords, supportFaqs, type SupportTarget } from "@/features/feedback/supportItems"
import {
  type ComprehensiveRules,
  type ExcerptSegment,
  excerptSegments,
  normalizeRuleNumber,
  ruleContext,
  rulePreviewText,
  ruleReferences,
  type RuleSearchResult,
} from "@/features/rules/comprehensiveRules"
import type {
  SettingsItem,
  SettingsItemId,
  SettingsSwitchId,
} from "@/features/settings/settingsItems"
import { translate } from "@/i18n/translate"

import type { LocalCard } from "../../../convex/lib/localCards"

export type BoardSearchTab = "all" | "cards" | "rules" | "support" | "settings"
export type BoardScreen =
  "history" | "account" | "settings" | "events" | "support" | "decks" | "join" | "host"

export type BoardSearchTarget =
  | { kind: "card"; card: LocalCard }
  | { kind: "ruling"; card: LocalCard; rulingKey: string }
  | { kind: "rule"; ruleId?: string }
  | { kind: "deck" }
  | { kind: "screen"; screen: BoardScreen }
  | { kind: "setting"; item: SettingsItemId }
  | { kind: "switch"; item: SettingsSwitchId; on: boolean }
  | { kind: "support"; open: SupportTarget }
  | { kind: "scan" }
  | { kind: "collection" }

export type BoardSearchTag = "card" | "rule" | "ruling" | "deck" | "setting" | "goTo"

export interface BoardSearchRow {
  key: string
  title: string
  /** why: a typed result names its kind; a shortcut shows an icon instead. */
  tag?: BoardSearchTag
  icon?: IconTypes
  detail?: string
  detailLines?: number
  detailSegments?: readonly ExcerptSegment[]
  /** why: a setting's current value or a rule's number, shown trailing and muted. */
  value?: string
  /** why: a switch flips in the list, so its row shows its state instead of leading anywhere. */
  on?: boolean
  /** why: a "nothing found" row only explains, so it can have nowhere to go. */
  target?: BoardSearchTarget
}

export type BoardSearchHit = Omit<BoardSearchRow, "tag"> & {
  tag?: "rule" | "ruling"
  exact?: boolean
  /** why: a glossary term that starts with the typed text. */
  leads?: boolean
}

const MAX_ROWS = 5
// why: in All one source could fill every row, so each gets two first; leftover slots fill from sources that still have hits.
const PER_SOURCE_IN_ALL = 2

// why: React Native reads 0 lines as no limit.
const WHOLE_TEXT = 0

const SCREEN_ICONS = {
  history: "history",
  account: "account",
  settings: "settings",
  events: "events",
  support: "support",
  decks: "decks",
  join: "nearby",
  host: "plus",
} as const satisfies Record<BoardScreen, IconTypes>

const findsScreen = (screen: BoardScreen, label: string, needle: string) =>
  label.toLowerCase().startsWith(needle) ||
  ((screen === "join" || screen === "host") &&
    ` ${translate(`board:search.words.${screen}`).toLowerCase()}`.includes(` ${needle}`))

const nothingRow = (tab: BoardSearchTab, query: string): BoardSearchRow =>
  tab === "rules"
    ? {
        key: "nothing",
        title: translate("board:search.nothing", { query }),
        detail: translate("board:search.openRules"),
        target: { kind: "rule" },
      }
    : { key: "nothing", title: translate("board:search.nothing", { query }) }

// why: a source leads while its first name holds the typed text, so the lists swap only when that name stops matching.
function rulesLeadAll(
  query: string,
  cards: readonly BoardSearchHit[],
  rules: readonly BoardSearchHit[],
) {
  if (cards.length === 0) return true
  if (cards[0]?.exact) return false
  if (rules[0]?.exact) return true
  // why: card search reads a hyphen as a space, so "blood to" finds Blood-Toll Harpy.
  const spaced = (text: string) => ` ${text.toLowerCase().replaceAll("-", " ")}`
  if (spaced(cards[0].title).includes(spaced(query))) return false
  return Boolean(rules[0]?.leads) || query.split(/\s+/).filter(Boolean).length >= 3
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

const matchesSetting = (item: SettingsItem, needle: string) =>
  `${item.title} ${item.keywords ?? ""}`.toLowerCase().includes(needle)

export function boardRuleRows(
  rules: ComprehensiveRules,
  results: readonly RuleSearchResult[],
  query: string,
  references: RegExp,
): BoardSearchHit[] {
  const needle = query.trim().toLowerCase()
  const ruleNumber = normalizeRuleNumber(needle)
  const ruleRows = results.flatMap((result): BoardSearchHit[] => {
    if (result.kind === "term") {
      // why: a glossary entry opens at the rule it cites, as it does in Rules; one that cites none has nowhere to go.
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
              leads: result.leads,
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
  const exact = ruleRows.findIndex((hit) => hit.key.toLowerCase() === `term:${needle}`)
  return exact > 0 ? [ruleRows[exact], ...ruleRows.filter((_, index) => index !== exact)] : ruleRows
}

function supportRows(query: string, feedback: FeedbackSummary | undefined): BoardSearchRow[] {
  const action = (
    key: string,
    title: string,
    open: SupportTarget,
    more?: Pick<BoardSearchRow, "detail" | "value">,
  ): BoardSearchRow => ({
    key: `support:${key}`,
    title,
    ...more,
    target: { kind: "support", open },
  })
  const matches = (rows: BoardSearchRow[]) =>
    rows.filter(({ title, detail }) => matchesWords(`${title} ${detail ?? ""}`, query))
  const rows = [
    ...matches([
      action("feature", translate("feedback:support.suggestFeature"), {
        to: "suggest",
        kind: "feature",
      }),
      action("bug", translate("feedback:support.reportBug"), { to: "suggest", kind: "bug" }),
      ...(feedback?.hasFeedback
        ? [
            action(
              "yourFeedback",
              translate("feedback:support.yourFeedback"),
              { to: "yourFeedback" },
              {
                value: feedback.unread
                  ? translate("feedback:support.newCount", { count: feedback.unread })
                  : undefined,
              },
            ),
          ]
        : []),
    ]),
    ...supportFaqs(query).map(({ id, question, answer }): BoardSearchRow => ({
      key: `support:${id}`,
      title: question,
      detail: answer,
      detailLines: WHOLE_TEXT,
    })),
    ...matches([
      action(
        "email",
        translate("feedback:support.email"),
        { to: "email" },
        { detail: translate("feedback:support.emailDetail") },
      ),
    ]),
  ]
  return rows.length
    ? rows
    : [
        { key: "nothing", title: translate("feedback:support.noMatch", { query }) },
        action("ask", translate("feedback:support.ask", { query }), {
          to: "suggest",
          kind: "feature",
          message: query,
        }),
      ]
}

/** why: the search's sources run as hooks, so they arrive already searched; this decides which show, in what order, and how many. */
export function boardSearchRows({
  query,
  tab,
  cards,
  rules,
  decks,
  screens,
  settings,
  feedback,
  scan,
}: {
  query: string
  tab: BoardSearchTab
  cards: readonly BoardSearchHit[]
  rules: readonly BoardSearchHit[]
  decks: readonly string[]
  screens: readonly { screen: BoardScreen; label: string }[]
  settings: readonly SettingsItem[]
  feedback?: FeedbackSummary
  scan: boolean
}): BoardSearchRow[] {
  const text = query.trim()
  const needle = text.toLowerCase()
  const want = (source: BoardSearchTab) => tab === "all" || tab === source
  const take = <T>(items: readonly T[]) => items.slice(0, MAX_ROWS)
  const screen = (only: BoardScreen) =>
    screens
      .filter((each) => each.screen === only)
      .map(({ label }): BoardSearchRow => ({
        key: `screen:${only}`,
        icon: SCREEN_ICONS[only],
        title: label,
        target: { kind: "screen", screen: only },
      }))
  const setting = (item: SettingsItem, tag?: "setting"): BoardSearchRow => ({
    key: `setting:${item.id}`,
    tag,
    title: item.title,
    ...(item.on === undefined
      ? { value: item.value, target: { kind: "setting", item: item.id } }
      : {
          on: item.on,
          detail: item.helper,
          detailLines: WHOLE_TEXT,
          target: { kind: "switch", item: item.id, on: !item.on },
        }),
  })

  if (!text) {
    switch (tab) {
      case "all":
        return [
          ...(scan
            ? [
                {
                  key: "scan",
                  icon: "camera",
                  title: translate("board:search.scanCard"),
                  target: { kind: "scan" },
                } satisfies BoardSearchRow,
              ]
            : []),
          ...screen("history"),
          ...screen("events"),
        ]
      case "cards":
        return [
          {
            key: "collection",
            icon: "cards",
            title: translate("board:search.collection"),
            target: { kind: "collection" },
          },
        ]
      case "rules":
        return [
          {
            key: "rules",
            icon: "book",
            title: translate("board:search.fullRules"),
            target: { kind: "rule" },
          },
        ]
      case "support":
        return supportRows(text, feedback)
      case "settings":
        return [...screen("account"), ...settings.map((item) => setting(item))]
    }
  }

  if (tab === "support") return supportRows(text, feedback)

  if (tab !== "all") {
    const rows: BoardSearchRow[] = []
    if (want("cards")) rows.push(...take(cards).map((hit) => ({ ...hit, tag: "card" as const })))
    if (want("rules"))
      rows.push(...take(rules).map((hit) => ({ ...hit, tag: hit.tag ?? ("rule" as const) })))
    if (want("settings"))
      rows.push(
        ...take(settings.filter((item) => matchesSetting(item, needle))).map((item) =>
          setting(item),
        ),
      )
    return rows.length ? rows : [nothingRow(tab, text)]
  }

  const cardRows = cards.map((hit) => ({ ...hit, tag: "card" as const }))
  const ruleRows = rules.map((hit) => ({ ...hit, tag: hit.tag ?? ("rule" as const) }))
  const deckRows = decks
    .filter((name) => name.toLowerCase().includes(needle))
    .map((name): BoardSearchRow => ({
      key: `deck:${name}`,
      tag: "deck",
      title: name,
      target: { kind: "deck" },
    }))
  const settingRows = settings
    .filter((item) => matchesSetting(item, needle))
    .map((item) => setting(item, "setting"))
  const screenRows = screens
    .filter(({ screen, label }) => findsScreen(screen, label, needle))
    .map(({ screen, label }): BoardSearchRow => ({
      key: `screen:${screen}`,
      tag: "goTo",
      title: label,
      target: { kind: "screen", screen },
    }))
  const primary = rulesLeadAll(needle, cards, rules) ? ruleRows : cardRows
  const secondary = primary === ruleRows ? cardRows : ruleRows
  const rows = fillAll([primary, secondary, deckRows, settingRows], screenRows)
  return rows.length ? rows : [nothingRow(tab, text)]
}
