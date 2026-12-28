import { matchesCardFilters, type CardFilterState, type FilterField } from "./cardFilters"
import { SCRYFALL_SOURCE, type MagicFilterCard } from "./cardSources"
import type { MagicCards } from "./localMagicSearch"
import { MAGIC_CARD_FILTERS, type CardFilterDefinition } from "../../../convex/lib/systems"
import type { CatalogPrinting } from "../../storage/catalogDbTypes"

type LookedAtCard = MagicFilterCard & { set: string }

const SET_FILTER = {
  id: "set",
  label: "Set",
  match: "any",
  options: "cards",
} as const satisfies CardFilterDefinition

// why: a price filter would let anyone comb a store's bulk for its few expensive cards.
const LEFT_OUT: ReadonlySet<string> = new Set(["price", "power", "toughness"])

/** why: picks here are a list of wants, so Elf and Goblin finds either, where a card search asks for both. */
export const LOOKING_FOR_FILTERS: readonly CardFilterDefinition[] = [
  ...MAGIC_CARD_FILTERS.filter(({ id }) => id === "type"),
  SET_FILTER,
  ...MAGIC_CARD_FILTERS.filter(({ id }) => id !== "type" && !LEFT_OUT.has(id)),
].map((filter) =>
  "match" in filter && filter.match === "all" ? { ...filter, match: "any" } : filter,
)

/** why: the filter's search box matches an option's text, so it carries the set's name and code. */
export const setOption = ({ setCode, setName }: Pick<CatalogPrinting, "setCode" | "setName">) =>
  setName ? `${setName} (${setCode.toUpperCase()})` : setCode.toUpperCase()

const SOURCE = new Map<string, FilterField<LookedAtCard>>([
  ...SCRYFALL_SOURCE,
  ["set", { keys: [], read: (card) => [card.set] }],
])

const PRINTING_FILTERS: ReadonlySet<string> = new Set(["set", "rarity"])

/** why: set and rarity come with the printing; the other filters need the Magic card file. */
export const needsCardFile = (picked: CardFilterState) =>
  Object.entries(picked).some(([id, options]) => options.length > 0 && !PRINTING_FILTERS.has(id))

/** why: an unclear printing passes when any printing it could be does, since a false alarm costs less than a missed card. */
export function isLookedFor(
  printings: readonly CatalogPrinting[],
  picked: CardFilterState,
  cards: MagicCards | undefined,
) {
  return printings.some((printing) =>
    matchesCardFilters(
      SOURCE,
      { ...cards?.byName.get(printing.name), rarity: printing.rarity, set: setOption(printing) },
      LOOKING_FOR_FILTERS,
      picked,
    ),
  )
}
