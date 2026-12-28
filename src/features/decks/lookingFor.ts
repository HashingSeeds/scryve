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

const PRINTING_FILTERS: ReadonlySet<string> = new Set(["set", "rarity"])

/**
 * why: picks here are a list of wants, so Elf and Goblin finds either, where a card search asks for both.
 * Set and rarity come first because they work without the Magic card file, so the rest load in below them.
 */
export const LOOKING_FOR_FILTERS: readonly CardFilterDefinition[] = [
  SET_FILTER,
  ...MAGIC_CARD_FILTERS.filter(({ id }) => id === "rarity"),
  ...MAGIC_CARD_FILTERS.filter(({ id }) => id === "type"),
  ...MAGIC_CARD_FILTERS.filter(
    ({ id }) => id !== "type" && !PRINTING_FILTERS.has(id) && !LEFT_OUT.has(id),
  ),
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

export const PRINTING_LOOKING_FOR_FILTERS = LOOKING_FOR_FILTERS.filter(({ id }) =>
  PRINTING_FILTERS.has(id),
)

/** why: set and rarity come with the printing; the other filters need the Magic card file. */
export const needsCardFile = (picked: CardFilterState) =>
  Object.entries(picked).some(([id, options]) => options.length > 0 && !PRINTING_FILTERS.has(id))

/** why: an unclear printing passes when any printing it could be does, since a false alarm costs less than a missed card. */
export function isLookedFor(
  printings: readonly CatalogPrinting[],
  picked: CardFilterState,
  cards: MagicCards | undefined,
) {
  const symbols = picked.manaCost ?? []
  const wants = symbols.length
    ? [...new Set(symbols)].map((symbol) => ({
        ...picked,
        manaCost: symbols.filter((other) => other === symbol),
      }))
    : [picked]
  return printings.some((printing) => {
    const card = {
      ...cards?.byName.get(printing.name),
      rarity: printing.rarity,
      set: setOption(printing),
    }
    return wants.some((want) => matchesCardFilters(SOURCE, card, LOOKING_FOR_FILTERS, want))
  })
}
