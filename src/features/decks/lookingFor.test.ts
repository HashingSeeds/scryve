import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { parseMagicCards } from "./localMagicSearch"
import { isLookedFor, LOOKING_FOR_FILTERS, needsCardFile, setOption } from "./lookingFor"

const cards = parseMagicCards(
  JSON.stringify({
    version: "2026-12-01",
    cards: [
      { name: "Goblin Guide", scryfallId: "guide", typeLine: "Creature — Goblin Scout" },
      { name: "Llanowar Elves", scryfallId: "elves", typeLine: "Creature — Elf Druid" },
      { name: "Shock", scryfallId: "shock", typeLine: "Instant", manaCost: "{R}" },
    ],
  }),
)
const printing = (name: string, setCode = "m19", rarity = "common"): CatalogPrinting => ({
  game: "mtg",
  printingId: `${setCode}-${name}`,
  cardId: name,
  name,
  nameNormalized: name.toLowerCase(),
  setCode,
  setName: setCode === "m19" ? "Core Set 2019" : "Zendikar",
  collectorNumber: "1",
  rarity,
  finishes: ["nonfoil"],
})

it("finds a card with any picked type, and only when every group fits", () => {
  const picks = { type: ["Goblin", "Elf"], rarity: ["rare"] }
  const found = (card: CatalogPrinting) => isLookedFor([card], picks, cards)
  expect(found(printing("Goblin Guide", "zen", "rare"))).toBe(true)
  expect(found(printing("Llanowar Elves", "m19", "rare"))).toBe(true)
  expect(found(printing("Llanowar Elves"))).toBe(false)
  expect(found(printing("Shock", "m19", "rare"))).toBe(false)
})

it("finds a card when any printing it could be is from a picked set", () => {
  const picks = { set: ["Zendikar (ZEN)"] }
  const unclear = [printing("Goblin Guide", "m19"), printing("Goblin Guide", "zen")]
  expect(isLookedFor(unclear, picks, undefined)).toBe(true)
  expect(isLookedFor(unclear.slice(0, 1), picks, undefined)).toBe(false)
})

it("finds a card with any picked mana symbol", () => {
  const shock = [printing("Shock")]
  expect(isLookedFor(shock, { manaCost: ["U", "R"] }, cards)).toBe(true)
  expect(isLookedFor(shock, { manaCost: ["R", "R"] }, cards)).toBe(false)
})

it("needs the Magic card file for every filter but set and rarity", () => {
  expect(needsCardFile({ set: ["M10"], rarity: ["rare"], type: [] })).toBe(false)
  for (const { id } of LOOKING_FOR_FILTERS.filter(({ id }) => id !== "set" && id !== "rarity"))
    expect(needsCardFile({ [id]: ["any"] })).toBe(true)
})

it("offers a set by its code when the catalog has no name for it", () => {
  expect(setOption({ setCode: "m10" })).toBe("M10")
})

it("offers no price filter", () => {
  expect(LOOKING_FOR_FILTERS.map(({ id }) => id)).toEqual([
    "set",
    "rarity",
    "type",
    "format",
    "manaValue",
    "manaCost",
    "keyword",
  ])
})
