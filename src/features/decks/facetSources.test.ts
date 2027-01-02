import { cardOptions, matchesCardFilters } from "./cardFilters"
import { parseCardQuery } from "./cardQuery"
import { facetSource } from "./facetFilters"
import type { LocalFacetCard } from "../../../convex/lib/localCards"
import { systemDefinition } from "../../../convex/lib/systems"

const card = (
  facets: Record<string, string>,
  rest: Partial<LocalFacetCard> = {},
): LocalFacetCard => ({
  cardId: "1",
  nameKey: "card",
  facets: new Map(Object.entries(facets)),
  legalFormats: [],
  ...rest,
})

function finds(game: string, query: string, candidate: LocalFacetCard) {
  const source = facetSource(game)!
  const filters = systemDefinition(game)?.cardFilters ?? []
  const parsed = parseCardQuery(source, query, filters, () => [])
  expect(parsed.rest).toBe("")
  return matchesCardFilters(source, candidate, filters, parsed.filters)
}

it("reads a Yu-Gi-Oh! Synchro Tuner, a Quick-Play Spell, and a banned card", () => {
  const synchro = card({
    cardType: "Monster",
    kinds: "Synchro, Tuner, Effect",
    race: "Sea Serpent",
    attribute: "WATER",
    level: "2",
    atk: "200",
  })
  expect(finds("ygo", 'kind:synchro kind:tuner t:"sea serpent" attr:water', synchro)).toBe(true)
  expect(finds("ygo", "kind:fusion", synchro)).toBe(false)
  expect(finds("ygo", "rank<=4 atk>=500", synchro)).toBe(false)
  const spell = card({ cardType: "Spell", icon: "Quick-Play", banlist: "Forbidden" })
  expect(finds("ygo", "cat:spell icon:quick-play ban:forbidden", spell)).toBe(true)
  expect(finds("ygo", "icon:continuous", spell)).toBe(false)
})

it("reads Flesh and Blood pitch by color or value, any picked class, and a keyword at any value", () => {
  const red = card({
    color: "Red",
    types: "Guardian, Action, Attack",
    keywords: "Ward 4, Go again",
  })
  expect(finds("fab", "pitch:red", red)).toBe(true)
  expect(finds("fab", "pitch:1", red)).toBe(true)
  expect(finds("fab", "pitch:3", red)).toBe(false)
  expect(finds("fab", "(class:generic or class:guardian) t:attack", red)).toBe(true)
  expect(finds("fab", "class:ninja", red)).toBe(false)
  expect(cardOptions(facetSource("fab")!, [red], "keyword", [])).toEqual(["Go again", "Ward"])
})

it("reads a Pokémon by either type, its weakness, its stage as players write it, and its format", () => {
  const dualType = card(
    {
      types: "Fire, Water",
      stage: "Stage1",
      hp: "180",
      mechanics: "TAG TEAM, GX",
      weaknesses: "Lightning",
      retreat: "0",
    },
    { category: "Pokemon", legalFormats: ["expanded"] },
  )
  expect(finds("pokemon", "cat:pokémon t:water stage:1 is:gx", dualType)).toBe(true)
  expect(finds("pokemon", "weak:lightning retreat=0 hp>=150 f:expanded", dualType)).toBe(true)
  expect(finds("pokemon", "f:standard", dualType)).toBe(false)
  const energy = card({ energyType: "Normal" }, { category: "Energy" })
  expect(finds("pokemon", "energy:basic", energy)).toBe(true)
})

it("reads One Piece power in thousands, either color of a two-color leader, and a multi-word type", () => {
  const leader = card(
    { color: "Red, Green", power: "5000", types: "Supernovas, Straw Hat Crew" },
    { category: "Leader" },
  )
  expect(finds("onepiece", 'power>=5000 t:"straw hat crew" cat:leader', leader)).toBe(true)
  expect(finds("onepiece", "power>=6000", leader)).toBe(false)
  expect(finds("onepiece", "c:green", leader)).toBe(true)
  expect(finds("onepiece", "c:blue", leader)).toBe(false)
  expect(finds("onepiece", "counter:2000", leader)).toBe(false)
})

it("reads a Riftbound champion by either domain, its tags, its keywords, and its stats", () => {
  const jinx = card(
    {
      domains: "Chaos, Fury",
      supertype: "Champion",
      energy: "5",
      power: "1",
      might: "5",
      tags: "Jinx, Zaun",
      keywords: "Assault, Quick-Draw",
    },
    { category: "Unit" },
  )
  expect(finds("riftbound", "d:fury cat:unit super:champion t:zaun kw:quick-draw", jinx)).toBe(true)
  expect(finds("riftbound", "energy<=5 power=1 might>=5", jinx)).toBe(true)
  expect(finds("riftbound", "d:calm", jinx)).toBe(false)
})

it("reads a dual-ink Lorcana card as both inks, and a Song as its own type", () => {
  const song = card({ color: "Amber-Steel", subtypes: "Song" }, { category: "Action" })
  expect(finds("lorcana", "ink:amber t:song", song)).toBe(true)
  expect(finds("lorcana", "ink:steel t:action", song)).toBe(true)
  expect(finds("lorcana", "ink:ruby", song)).toBe(false)
})

it("reads a Gundam Unit by color, either of its traits, where it fights, and a Pilot's added AP", () => {
  const unit = card(
    { color: "Blue", level: "4", ap: "5", zone: "Space, Earth", traits: "Zeon, Newtype" },
    { category: "Unit" },
  )
  expect(finds("gundam", "c:blue cat:unit lv<=4 ap>=5 zone:space t:newtype", unit)).toBe(true)
  expect(finds("gundam", "t:titans", unit)).toBe(false)
  expect(finds("gundam", "ap=2", card({ ap: "+2" }, { category: "Pilot" }))).toBe(true)
})
