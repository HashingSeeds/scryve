import type { FacetCardGame, LocalCard } from "../../../convex/lib/localCards"
import { localFacetCard } from "../../../convex/lib/localCards"
import { textSearchKey } from "../../../convex/lib/magicDataset"
import { systemDefinition } from "../../../convex/lib/systems"
import { matchesCardFilters, rangeOptions } from "../../../src/features/decks/cardFilters"
import { FACET_SOURCES } from "../../../src/features/decks/facetSources"

/**
 * why: a card source renames a value or prints a new one without notice, and its filter then
 * silently finds nothing. `unmatched` are options no card has; `uncovered` are card values that
 * a filter with a fixed list doesn't offer.
 */
export function checkCardFilters(game: FacetCardGame, cards: readonly LocalCard[]) {
  const source = FACET_SOURCES[game]
  const filters = systemDefinition(game)?.cardFilters ?? []
  const facetCards = cards.map((card) =>
    localFacetCard({ ...card, nameKey: textSearchKey(card.name) }),
  )
  const unmatched: string[] = []
  const uncovered: string[] = []
  for (const filter of filters) {
    const read = source.get(filter.id)?.read
    const values = new Set(
      facetCards.flatMap((card) => {
        const value = read?.(card)
        return value === undefined ? [] : typeof value === "number" ? [String(value)] : value
      }),
    )
    const steps = "steps" in filter ? filter.steps?.map(String) : undefined
    const options: readonly string[] | undefined =
      typeof filter.options === "string" ? steps : filter.options
    if (values.size === 0) unmatched.push(filter.id)
    if (!options || values.size === 0) continue
    for (const option of options) {
      const picked = {
        [filter.id]: filter.options === "range" ? rangeOptions("=", Number(option)) : [option],
      }
      if (!facetCards.some((card) => matchesCardFilters(source, card, filters, picked)))
        unmatched.push(`${filter.id}:${option}`)
    }
    // why: steps are round numbers to tap, so a card between two of them is expected.
    if (steps) continue
    const offered = new Set(options.map((option) => option.toLowerCase()))
    for (const value of values)
      if (!offered.has(value.toLowerCase())) uncovered.push(`${filter.id}:${value}`)
  }
  return { unmatched, uncovered }
}
