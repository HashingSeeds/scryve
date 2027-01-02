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

const LEFT_OUT: ReadonlySet<string> = new Set(["price", "power", "toughness"])

const PRINTING_FILTERS: ReadonlySet<string> = new Set(["set", "rarity"])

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

export const setOption = ({ setCode, setName }: Pick<CatalogPrinting, "setCode" | "setName">) =>
  setName ? `${setName} (${setCode.toUpperCase()})` : setCode.toUpperCase()

const SOURCE = new Map<string, FilterField<LookedAtCard>>([
  ...SCRYFALL_SOURCE,
  ["set", { keys: [], read: (card) => [card.set] }],
])

export const PRINTING_LOOKING_FOR_FILTERS = LOOKING_FOR_FILTERS.filter(({ id }) =>
  PRINTING_FILTERS.has(id),
)

export const needsCardFile = (picked: CardFilterState) =>
  Object.entries(picked).some(([id, options]) => options.length > 0 && !PRINTING_FILTERS.has(id))

export const printingPicks = (picked: CardFilterState): CardFilterState =>
  Object.fromEntries(Object.entries(picked).filter(([id]) => PRINTING_FILTERS.has(id)))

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
