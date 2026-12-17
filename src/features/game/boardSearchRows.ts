import type { IconTypes } from "@/components/Icon"
import type { SettingsItem } from "@/features/settings/settingsItems"
import { translate } from "@/i18n/translate"

import { selectBoardResults } from "./boardSearchResults"
import type {
  BoardScreen,
  BoardSearchHit,
  BoardSearchRow,
  BoardSearchTab,
} from "./boardSearchTypes"

export type {
  BoardScreen,
  BoardSearchHit,
  BoardSearchRow,
  BoardSearchTab,
  BoardSearchTag,
  BoardSearchTarget,
} from "./boardSearchTypes"

const MAX_ROWS = 5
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

const matchesSetting = (item: SettingsItem, needle: string) =>
  `${item.title} ${item.keywords ?? ""}`.toLowerCase().includes(needle)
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

  if (tab !== "all") {
    const rows: BoardSearchRow[] = []
    if (want("cards") || want("rules")) rows.push(...selectBoardResults(needle, tab, cards, rules))
    if (want("settings"))
      rows.push(
        ...take(settings.filter((item) => matchesSetting(item, needle))).map((item) =>
          setting(item),
        ),
      )
    return rows.length ? rows : [nothingRow(tab, text)]
  }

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
  const rows = selectBoardResults(needle, tab, cards, rules, [deckRows, settingRows], screenRows)
  return rows.length ? rows : [nothingRow(tab, text)]
}
