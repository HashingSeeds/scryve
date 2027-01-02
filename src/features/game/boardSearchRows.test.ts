import type { SettingsItem } from "@/features/settings/settingsItems"

import { type BoardSearchHit, boardSearchRows } from "./boardSearchRows"

const card = (title: string): BoardSearchHit => ({ key: `card:${title}`, title })
const term = (title: string): BoardSearchHit => ({ key: `term:${title}`, title, leads: true })
const rule = (title: string): BoardSearchHit => ({ key: `rule:${title}`, title })
const firstInAll = (query: string, cards: BoardSearchHit[], rules: BoardSearchHit[]) =>
  boardSearchRows({
    query,
    tab: "all",
    cards,
    rules,
    decks: [],
    screens: [],
    settings: [],
    scan: false,
  })[0].title

it("leads All with the list whose first name holds the typed text", () => {
  expect(firstInAll("deatht", [card("Deathcap Glade")], [term("Deathtouch")])).toBe("Deathtouch")
  expect(firstInAll("death", [card("Living Death")], [term("Deathtouch")])).toBe("Living Death")
  expect(firstInAll("blood to", [card("Blood-Toll Harpy")], [term("Blood Token")])).toBe(
    "Blood-Toll Harpy",
  )
  expect(
    firstInAll("sword of fire", [card("Sword of Fire and Ice")], [rule("Combat Damage Step")]),
  ).toBe("Sword of Fire and Ice")
})

const listed = (tab: "settings" | "support", query = "", settings: SettingsItem[] = []) =>
  boardSearchRows({
    query,
    tab,
    cards: [],
    rules: [],
    decks: [],
    screens: [],
    settings,
    feedback: { unread: 0, hasFeedback: false },
    scan: false,
  })

it("flips a switch in the list and opens Settings for anything else", () => {
  const rows = listed("settings", "", [
    { id: "syncStats", title: "Stats for nerds", on: false },
    { id: "theme", title: "Theme", value: "Dark" },
  ])
  expect(rows.map(({ on, target }) => ({ on, target }))).toEqual([
    { on: false, target: { kind: "switch", item: "syncStats", on: true } },
    { on: undefined, target: { kind: "setting", item: "theme" } },
  ])
})

it("finds a help answer by a word in it, and offers to send a question with no answer", () => {
  expect(listed("support", "cancel").map(({ key }) => key)).toEqual(["support:manageSubscription"])
  expect(listed("support", "zebra").at(-1)?.target).toEqual({
    kind: "support",
    open: { to: "suggest", kind: "feature", message: "zebra" },
  })
})
