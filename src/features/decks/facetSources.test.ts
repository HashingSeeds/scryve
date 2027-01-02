import type { LocalFacetCard } from "@/features/rules/localCards"

import { cardOptions, matchesCardFilters } from "./cardFilters"
import { parseCardQuery } from "./cardQuery"
import { facetSource } from "./facetSources"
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
