import type { CardSource, FilterField } from "./cardFilters"
import { stat } from "./cardSources"
import type { FacetCardGame, LocalFacetCard } from "../../../convex/lib/localCards"
import type { SYSTEMS } from "../../../convex/lib/systems"

type FilterFields<Game extends FacetCardGame> = Record<
  (typeof SYSTEMS)[Game]["cardFilters"][number]["id"],
  FilterField<LocalFacetCard>
>

const list = (facet: string, separator = ", ") => ({
  read: ({ facets }: LocalFacetCard) => facets.get(facet)?.split(separator),
})
const number = (facet: string) => ({
  read: ({ facets }: LocalFacetCard) => stat(facets.get(facet)),
})

const YGO_FIELDS = {
  category: { keys: ["cat", "category"], ...list("cardType") },
  kind: { keys: ["kind"], ...list("kinds") },
  attribute: { keys: ["attr", "attribute"], ...list("attribute") },
  type: { keys: ["t", "type"], ...list("race") },
  level: { keys: ["level", "rank"], ...number("level") },
  link: { keys: ["link"], ...number("linkRating") },
  scale: { keys: ["scale"], ...number("scale") },
  atk: { keys: ["atk"], ...number("atk") },
  def: { keys: ["def"], ...number("def") },
  icon: { keys: ["icon"], ...list("icon") },
  archetype: { keys: ["arch", "archetype"], ...list("archetype", "\n") },
  banlist: { keys: ["ban", "banlist"], ...list("banlist") },
} satisfies FilterFields<"ygo">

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
} satisfies FilterFields<"lorcana">

const POKEMON_FIELDS = {
  category: {
    keys: ["cat", "category"],
    aliases: { pokémon: "pokemon" },
    read: ({ category }) => (category ? [category] : undefined),
  },
  format: { keys: ["f", "format", "legal"], read: (card) => card.legalFormats },
  type: { keys: ["t", "type"], ...list("types") },
  stage: {
    keys: ["stage"],
    aliases: { "stage 1": "stage1", "stage 2": "stage2", "1": "stage1", "2": "stage2" },
    ...list("stage"),
  },
  mechanic: { keys: ["is"], ...list("mechanics") },
  trainer: { keys: ["trainer"], ...list("trainerType") },
  energy: { keys: ["energy"], aliases: { basic: "normal" }, ...list("energyType") },
  hp: { keys: ["hp"], ...number("hp") },
  weakness: { keys: ["weak", "weakness"], ...list("weaknesses") },
  retreat: { keys: ["retreat"], ...number("retreat") },
  regulation: { keys: ["reg", "regulation"], ...list("regulation") },
} satisfies FilterFields<"pokemon">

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
} satisfies FilterFields<"fab">

const RIFTBOUND_FIELDS = {
  domain: { keys: ["d", "domain"], ...list("domains") },
  category: {
    keys: ["cat", "category"],
    read: ({ category }) => (category ? [category] : undefined),
  },
  supertype: { keys: ["super", "supertype"], ...list("supertype") },
  energyCost: { keys: ["energy", "cost"], ...number("energy") },
  runePower: { keys: ["power"], ...number("power") },
  might: { keys: ["might"], ...number("might") },
  tag: { keys: ["t", "tag"], ...list("tags") },
  keyword: { keys: ["kw", "keyword"], ...list("keywords") },
} satisfies FilterFields<"riftbound">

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
} satisfies FilterFields<"onepiece">

const GUNDAM_FIELDS = {
  color: { keys: ["c", "color"], ...list("color") },
  category: {
    keys: ["cat", "category"],
    read: ({ category }) => (category ? [category] : undefined),
  },
  lv: { keys: ["lv", "level"], ...number("level") },
  cost: { keys: ["cost"], ...number("cost") },
  // why: a Pilot's AP and HP read "+2", what it adds to the Unit it pairs with.
  ap: { keys: ["ap"], ...number("ap") },
  hitPoints: { keys: ["hp"], ...number("hp") },
  zone: { keys: ["zone"], ...list("zone") },
  trait: { keys: ["t", "trait"], ...list("traits") },
  keyword: { keys: ["kw", "keyword"], ...list("keywords") },
} satisfies FilterFields<"gundam">

/** why: free of React Native, so the card file build can check each filter against real cards. */
export const FACET_SOURCES = {
  ygo: new Map(Object.entries(YGO_FIELDS)),
  lorcana: new Map(Object.entries(LORCANA_FIELDS)),
  pokemon: new Map(Object.entries(POKEMON_FIELDS)),
  fab: new Map(Object.entries(FAB_FIELDS)),
  riftbound: new Map(Object.entries(RIFTBOUND_FIELDS)),
  onepiece: new Map(Object.entries(ONEPIECE_FIELDS)),
  gundam: new Map(Object.entries(GUNDAM_FIELDS)),
} satisfies Record<FacetCardGame, CardSource<LocalFacetCard>>
