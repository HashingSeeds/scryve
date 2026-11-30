import type { IconTypes } from "@/components/Icon"
import type { SettingsItem, SettingsItemId } from "@/features/settings/settingsItems"
import { translate } from "@/i18n/translate"

import type { LocalCard } from "../../../convex/lib/localCards"

export type BoardSearchTab = "all" | "cards" | "rules" | "settings"
export type BoardScreen =
  "history" | "account" | "settings" | "events" | "support" | "decks" | "join" | "host"

export type BoardSearchTarget =
  | { kind: "card"; card: LocalCard }
  | { kind: "rule"; ruleId?: string }
  | { kind: "deck" }
  | { kind: "screen"; screen: BoardScreen }
  | { kind: "setting"; item: SettingsItemId }
  | { kind: "scan" }
  | { kind: "collection" }

export type BoardSearchTag = "card" | "rule" | "deck" | "setting" | "goTo"

export interface BoardSearchRow {
  key: string
  title: string
  /** why: a typed result names its kind; a shortcut shows an icon instead. */
  tag?: BoardSearchTag
  icon?: IconTypes
  detail?: string
  /** why: a setting's row shows what it is set to now. */
  value?: string
  /** why: a "nothing found" row only explains, so it can have nowhere to go. */
  target?: BoardSearchTarget
}

export type BoardSearchHit = Omit<BoardSearchRow, "tag">

const MAX_ROWS = 5
// why: in All one source could fill every row, so each gets two and the rest can still show.
const PER_SOURCE_IN_ALL = 2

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

const searchWords = (screen: BoardScreen, label: string) => [
  label.toLowerCase(),
  ...(screen === "join" || screen === "host"
    ? translate(`board:search.words.${screen}`).toLowerCase().split(" ")
    : []),
]

/** why: the search's sources run as hooks, so they arrive already searched; this decides which show, in what order, and how many. */
export function boardSearchRows({
  query,
  tab,
  cards,
  rules,
  decks,
  screens,
  settings,
  scan,
  collection,
}: {
  query: string
  tab: BoardSearchTab
  cards: readonly BoardSearchHit[]
  rules: readonly BoardSearchHit[]
  decks: readonly string[]
  screens: readonly { screen: BoardScreen; label: string }[]
  settings: readonly SettingsItem[]
  scan: boolean
  collection: boolean
}): BoardSearchRow[] {
  const text = query.trim()
  const needle = text.toLowerCase()
  const want = (source: BoardSearchTab) => tab === "all" || tab === source
  const take = <T>(items: readonly T[]) =>
    items.slice(0, tab === "all" ? PER_SOURCE_IN_ALL : MAX_ROWS)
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
    value: item.value,
    target: { kind: "setting", item: item.id },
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
        return collection
          ? [
              {
                key: "collection",
                icon: "cards",
                title: translate("board:search.collection"),
                target: { kind: "collection" },
              },
            ]
          : []
      case "rules":
        return [
          {
            key: "rules",
            icon: "book",
            title: translate("board:search.fullRules"),
            target: { kind: "rule" },
          },
        ]
      case "settings":
        return [...screen("account"), ...settings.map((item) => setting(item))]
    }
  }

  const rows: BoardSearchRow[] = []
  if (want("cards")) rows.push(...take(cards).map((hit) => ({ ...hit, tag: "card" as const })))
  if (want("rules")) rows.push(...take(rules).map((hit) => ({ ...hit, tag: "rule" as const })))
  if (tab === "all")
    rows.push(
      ...take(decks.filter((name) => name.toLowerCase().includes(needle))).map(
        (name): BoardSearchRow => ({
          key: `deck:${name}`,
          tag: "deck",
          title: name,
          target: { kind: "deck" },
        }),
      ),
    )
  if (want("settings"))
    rows.push(
      ...take(settings.filter((item) => item.title.toLowerCase().includes(needle))).map((item) =>
        setting(item, tab === "all" ? "setting" : undefined),
      ),
    )
  if (tab === "all")
    rows.push(
      ...screens
        .filter(({ screen, label }) =>
          searchWords(screen, label).some((word) => word.startsWith(needle)),
        )
        .map(({ screen, label }): BoardSearchRow => ({
          key: `screen:${screen}`,
          tag: "goTo",
          title: label,
          target: { kind: "screen", screen },
        })),
    )
  // why: in Rules it opens Rules, where a first download that failed here can retry.
  if (!rows.length)
    rows.push(
      tab === "rules"
        ? {
            key: "nothing",
            title: translate("board:search.nothing", { query: text }),
            detail: translate("board:search.openRules"),
            target: { kind: "rule" },
          }
        : { key: "nothing", title: translate("board:search.nothing", { query: text }) },
    )
  return rows
}
