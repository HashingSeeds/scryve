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
