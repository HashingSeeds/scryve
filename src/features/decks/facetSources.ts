import {
  isScryfallGame,
  supportsLocalCatalog,
  type LocalFacetCard,
} from "@/features/rules/localCards"

import type { CardSource, FilterField } from "./cardFilters"
import { stat } from "./cardSources"
import type { LocalCardGame } from "../../../convex/lib/localCards"
import type {
  FabCardFilterId,
  LorcanaCardFilterId,
  OnePieceCardFilterId,
} from "../../../convex/lib/systems"

const list = (facet: string, separator = ", ") => ({
  read: ({ facets }: LocalFacetCard) => facets.get(facet)?.split(separator),
})
const number = (facet: string) => ({
  read: ({ facets }: LocalFacetCard) => stat(facets.get(facet)),
})

const LORCANA_FIELDS = {
  // why: a dual-ink card reads "Amber-Steel" and belongs to both inks.
  ink: { keys: ["ink", "color"], ...list("color", "-") },
  inkwell: {
    keys: ["is"],
    read: ({ facets }) => [facets.get("inkwell") === "true" ? "inkable" : "uninkable"],
  },
  format: { keys: ["f", "format", "legal"], read: (card) => card.legalFormats },
  type: {
    keys: ["t", "type"],
    // why: a Song is an Action by category, and players search for it as its own type.
    read: ({ category, facets }) => [
      ...(category ? [category] : []),
      ...(facets.get("subtypes") === "Song" ? ["Song"] : []),
    ],
  },
  cost: { keys: ["cost"], ...number("cost") },
  strength: { keys: ["str", "strength"], ...number("strength") },
  willpower: { keys: ["wp", "willpower"], ...number("willpower") },
  lore: { keys: ["lore"], ...number("lore") },
  keyword: { keys: ["kw", "keyword"], ...list("keywords") },
  classification: {
    keys: ["c", "class", "classification"],
    read: ({ category, facets }) =>
      category === "Character" ? facets.get("subtypes")?.split(" • ") : undefined,
  },
} satisfies Record<LorcanaCardFilterId, FilterField<LocalFacetCard>>

const FAB_FIELDS = {
  pitch: { keys: ["pitch"], aliases: { 1: "red", 2: "yellow", 3: "blue" }, ...list("color") },
  class: { keys: ["class"], ...list("types") },
  format: { keys: ["f", "format", "legal"], read: (card) => card.legalFormats },
  type: { keys: ["t", "type"], ...list("types") },
  cost: { keys: ["cost"], ...number("cost") },
  power: { keys: ["pow", "power"], ...number("power") },
  defense: { keys: ["def", "defense"], ...number("defense") },
  keyword: {
    keys: ["kw", "keyword"],
    // why: "Ward 1" and "Ward 4" are one keyword at different values.
    read: ({ facets }) =>
      facets
        .get("keywords")
        ?.split(", ")
        .map((keyword) => keyword.replace(/ (?:\d+|X)$/, "")),
  },
} satisfies Record<FabCardFilterId, FilterField<LocalFacetCard>>

const ONEPIECE_FIELDS = {
  color: { keys: ["c", "color"], ...list("color") },
  category: {
    keys: ["cat", "category"],
    read: ({ category }) => (category ? [category] : undefined),
  },
  cost: { keys: ["cost"], ...number("cost") },
  power: { keys: ["pow", "power"], ...number("power") },
  counter: { keys: ["counter"], ...list("counter") },
  attribute: { keys: ["attr", "attribute"], ...list("attributes") },
  type: { keys: ["t", "type"], ...list("types") },
  keyword: { keys: ["kw", "keyword"], ...list("keywords") },
} satisfies Record<OnePieceCardFilterId, FilterField<LocalFacetCard>>

const FACET_SOURCES: Partial<Record<LocalCardGame, CardSource<LocalFacetCard>>> = {
  lorcana: new Map(Object.entries(LORCANA_FIELDS)),
  fab: new Map(Object.entries(FAB_FIELDS)),
  onepiece: new Map(Object.entries(ONEPIECE_FIELDS)),
}

/** why: games other than Magic filter on the offline card file, which web doesn't keep. */
export function facetSource(game: string) {
  return supportsLocalCatalog(game) ? FACET_SOURCES[game] : undefined
}

export function hasCardFilters(game: string) {
  return isScryfallGame(game) || facetSource(game) !== undefined
}
