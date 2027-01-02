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
