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

it("offers the fix a question names, and always offers to send it", () => {
  expect(listed("support", "cancel").map(({ key }) => key)).toEqual([
    "support:manage",
    "support:send",
  ])
  expect(listed("support", "zebra").map(({ target }) => target)).toEqual([
    { kind: "support", open: { to: "support", message: "zebra" } },
  ])
})

it("finds Support in All by the words players type for it", () => {
  const rows = boardSearchRows({
    query: "bug",
    tab: "all",
    cards: [card("Grotag Bug-Catcher")],
    rules: [],
    decks: [],
    screens: [{ screen: "support", label: "Support" }],
    settings: [],
    scan: false,
  })
  expect(rows.map(({ title }) => title)).toEqual(["Grotag Bug-Catcher", "Support"])
})
