import type { GameVariant } from "../treachery"

export type DeckSection = {
  readonly id: string
  readonly label: string
  readonly identity?: true
  readonly startingValueFacet?: string
}

/** why: survive games knock a seat out at `lethalAt` (default 0) or below; race games end when any seat reaches `to`, counting toward it from the default value. */
export type CounterGoal =
  | { readonly kind: "survive"; readonly lethalAt?: number }
  | { readonly kind: "race"; readonly to: number }

export type CounterDefinition = {
  readonly label: string
  readonly heading: string
  readonly singular: string
  readonly plural: string
  readonly defaultValue: number
  readonly presets: readonly number[]
  readonly tapStep: number
  readonly longPressStep?: number
  readonly quickAdjustments: readonly [number, number]
  readonly scrubStep: number
  readonly scrubSteps: number
  readonly goal: CounterGoal
  readonly maxStartingValue: number
  /** why: some games move the counter by typed amounts in the thousands; their seats open a calculator instead of the slider editor, and the running change sits above the total, where a five-digit label fits. */
  readonly calculator?: true
  readonly flooredAtZero?: true
}

export type DeckCheckId =
  | "riftboundIdentity"
  | "commanderIdentity"
  | "pauperCommander"
  | "lorcanaInkColors"
  | "fabAdultDeck60"
  | "fabYoungDeck40"

export type DeckRule<Section extends string = string> =
  | {
      readonly kind: "size"
      readonly sections: readonly Section[]
      readonly min?: number
      readonly max?: number
    }
  | {
      readonly kind: "copies"
      readonly sections: readonly Section[]
      readonly max: number
      readonly allowance?: "mtgCardText" | "lorcanaCardLimit" | "fabCardLimit"
    }
  | { readonly kind: "unique"; readonly section: Section }
  | {
      readonly kind: "legal"
      readonly format: string
      readonly sections?: readonly Section[]
      readonly allowRestricted?: true
    }
  | { readonly kind: "check"; readonly check: DeckCheckId }

export type FormatDefinition = {
  readonly id: string
  readonly label: string
  readonly blurb?: string
  readonly sections: readonly DeckSection[]
  readonly rules?: readonly DeckRule[]
  readonly startingValue?: number
  readonly multiplayerStartingValue?: number
  readonly commanderDamage?: { readonly lethal: number }
  readonly singleton?: boolean
  readonly roundClock?: Partial<RoundClockDefinition>
}

/** why: `satisfies SystemDefinition` cannot see which sections a format has, so a rule naming a missing section would type-check without this. */
function withDeckRules<const Sections extends readonly DeckSection[]>(
  sections: Sections,
  rules: readonly DeckRule<Sections[number]["id"]>[],
) {
  return { sections, rules }
}

export const CAPABILITY_KEYS = [
  "integration",
  "cardCatalog",
  "deckImport",
  "exampleDecks",
  "images",
  "playTracking",
  "aggregateMetagameStats",
  "rules",
] as const
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number]
export type CapabilityRelease = "enabled" | "permission_required" | "disabled"

export type Capability = {
  readonly technical: "available" | "unavailable"
  readonly release: CapabilityRelease
  readonly provider?: string
  readonly note?: string
}

export type IntegrationDefinition = {
  readonly identityNamespace: string
  readonly capabilities: Readonly<Record<CapabilityKey, Capability>>
  readonly rights: {
    readonly review: "reviewed" | "permission_pending" | "blocked"
    readonly basis: "fan_policy" | "fair_use" | "explicit_license" | "publisher_api" | "unknown"
    readonly imageUse: "licensed" | "functional_card_context" | "text_only" | "none"
    readonly requiredNotices: readonly string[]
    readonly imageCredit?: string
  }
}

export type TableCounterDefinition = {
  readonly id: string
  readonly label: string
  readonly step: number
  readonly max: number
  readonly losesAt?: number
  readonly commandZoneOnly?: boolean
  readonly shared?: boolean
}

/** why: an exclusive designation (the Monarch) has one holder at the table. `exclusive: false` (Marked) lets any number of seats hold it, stored as a 1 in each seat's counters so older builds still read the table. */
export type DesignationDefinition = {
  readonly id: string
  readonly label: string
  readonly exclusive?: false
}

export type PokemonBoardDefinition = { readonly benchSize: number; readonly damageStep: number }

export type TableDefinition = {
  readonly counters: readonly TableCounterDefinition[]
  readonly designations: readonly DesignationDefinition[]
  readonly pokemon?: PokemonBoardDefinition
  readonly customCounters?: boolean
}

export type FirstPlayerDefinition = {
  readonly die: "d6" | "d20"
  readonly winnerChooses: boolean
  readonly twoPlayerCoinFlip: boolean
}

export type RoundClockDefinition = {
  readonly minutes: number
  readonly bestOfOneMinutes?: number
  readonly endOfRoundTurns: number
  readonly overtimeMinutes?: number
  readonly slowPlayTurns?: number
}

/**
 * why: a game declares what its card search can filter; the adapter for its card catalog
 * reads each filter's field from a card and turns picked options into the catalog's query.
 * Every pick narrows the search: a card must match each option picked. `options: "cards"` lists
 * the values cards carry, most common first. A range filter compares a card's number with one
 * picked value. A `count` filter picks an option once per copy, and a card must carry each option
 * at least that many times. Filters sharing a `group` show as rows under that group's heading.
 */
export type CardFilterDefinition = {
  readonly id: string
  readonly label: string
  readonly group?: { readonly id: string; readonly label: string }
} & (
  | {
      readonly match: "all" | "any"
      readonly options: readonly string[] | "cards"
      /** why: the options a `cards` filter offers before the card file loads, or when it can't. */
      readonly fallback?: readonly string[]
    }
  | {
      readonly match?: never
      readonly options: "range"
      /** why: a price bound is in dollars, picked from steps, and never exact. */
      readonly price?: true
      /** why: the values offered when a game's numbers don't count up from 0 by 1, such as One Piece power. */
      readonly steps?: readonly number[]
    }
  | { readonly match: "count"; readonly options: readonly string[] }
)

/** why: Scryve's Magic formats that Scryfall tracks legality for, under the same ids. */
export const LEGALITY_FORMATS = [
  "commander",
  "standard",
  "pioneer",
  "modern",
  "legacy",
  "vintage",
  "pauper",
  "paupercommander",
  "brawl",
] as const

export const CARD_RARITIES = ["common", "uncommon", "rare", "mythic"] as const

const COST = { id: "cost", label: "Cost" } as const

export const MAGIC_CARD_FILTERS = [
  { id: "format", label: "Legal in", match: "all", options: LEGALITY_FORMATS },
  {
    id: "type",
    label: "Type",
    match: "all",
    options: "cards",
    fallback: [
      "Creature",
      "Instant",
      "Sorcery",
      "Artifact",
      "Enchantment",
      "Planeswalker",
      "Land",
      "Battle",
      "Legendary",
    ],
  },
  { id: "rarity", label: "Rarity", match: "any", options: CARD_RARITIES },
  { id: "manaValue", label: "Mana value", group: COST, options: "range" },
  {
    id: "manaCost",
    label: "Includes",
    group: COST,
    match: "count",
    options: ["W", "U", "B", "R", "G", "C"],
  },
  { id: "power", label: "Power", options: "range" },
  { id: "toughness", label: "Toughness", options: "range" },
  {
    id: "keyword",
    label: "Keywords",
    match: "all",
    options: "cards",
    fallback: [
      "Flying",
      "Reach",
      "Vigilance",
      "Lifelink",
      "Deathtouch",
      "Trample",
      "Haste",
      "First Strike",
      "Menace",
      "Flash",
      "Defender",
      "Ward",
    ],
  },
  { id: "price", label: "Price", options: "range", price: true },
] as const satisfies readonly CardFilterDefinition[]

export type MagicCardFilterId = (typeof MAGIC_CARD_FILTERS)[number]["id"]

export const YGO_CARD_FILTERS = [
  {
    id: "category",
    label: "Category",
    match: "any",
    options: ["Monster", "Spell", "Trap"],
  },
  {
    id: "kind",
    label: "Monster card",
    match: "all",
    options: [
      "Normal",
      "Effect",
      "Ritual",
      "Fusion",
      "Synchro",
      "Xyz",
      "Pendulum",
      "Link",
      "Tuner",
      "Flip",
      "Gemini",
      "Spirit",
      "Toon",
      "Union",
    ],
  },
  {
    id: "attribute",
    label: "Attribute",
    match: "any",
    options: ["DARK", "LIGHT", "EARTH", "WATER", "FIRE", "WIND", "DIVINE"],
  },
  { id: "type", label: "Type", match: "any", options: "cards" },
  {
    id: "level",
    label: "Level/Rank",
    options: "range",
    steps: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  },
  { id: "link", label: "Link Rating", options: "range", steps: [1, 2, 3, 4, 5, 6] },
  { id: "scale", label: "Pendulum Scale", options: "range" },
  {
    id: "atk",
    label: "ATK",
    options: "range",
    steps: [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000],
  },
  {
    id: "def",
    label: "DEF",
    options: "range",
    steps: [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000],
  },
  {
    id: "icon",
    label: "Spell/Trap icon",
    match: "any",
    options: ["Normal", "Quick-Play", "Continuous", "Equip", "Field", "Ritual", "Counter"],
  },
  { id: "archetype", label: "Archetype", match: "any", options: "cards" },
  {
    id: "banlist",
    label: "TCG banlist",
    match: "any",
    options: ["Forbidden", "Limited", "Semi-Limited"],
  },
] as const satisfies readonly CardFilterDefinition[]

export const LORCANA_CARD_FILTERS = [
  {
    id: "ink",
    label: "Ink",
    match: "any",
    options: ["Amber", "Amethyst", "Emerald", "Ruby", "Sapphire", "Steel"],
  },
  { id: "inkwell", label: "Inkwell", match: "any", options: ["inkable", "uninkable"] },
  { id: "format", label: "Legal in", match: "all", options: ["core", "infinity"] },
  {
    id: "type",
    label: "Type",
    match: "any",
    options: ["Character", "Action", "Song", "Item", "Location"],
  },
  { id: "cost", label: "Cost", options: "range" },
  { id: "strength", label: "Strength", options: "range" },
  { id: "willpower", label: "Willpower", options: "range" },
  { id: "lore", label: "Lore", options: "range" },
  { id: "keyword", label: "Keywords", match: "all", options: "cards" },
  { id: "classification", label: "Classification", match: "all", options: "cards" },
] as const satisfies readonly CardFilterDefinition[]

const POKEMON_ENERGY_TYPES = [
  "Grass",
  "Fire",
  "Water",
  "Lightning",
  "Psychic",
  "Fighting",
  "Darkness",
  "Metal",
  "Fairy",
  "Dragon",
  "Colorless",
] as const

export const POKEMON_CARD_FILTERS = [
  { id: "category", label: "Category", match: "any", options: ["Pokemon", "Trainer", "Energy"] },
  { id: "format", label: "Legal in", match: "all", options: ["standard", "expanded"] },
  { id: "type", label: "Type", match: "any", options: POKEMON_ENERGY_TYPES },
  { id: "stage", label: "Stage", match: "any", options: ["Basic", "Stage1", "Stage2"] },
  { id: "mechanic", label: "Special Pokémon", match: "any", options: "cards" },
  {
    id: "trainer",
    label: "Trainer card",
    match: "any",
    options: ["Item", "Supporter", "Stadium", "Tool"],
  },
  { id: "energy", label: "Energy card", match: "any", options: ["Normal", "Special"] },
  {
    id: "hp",
    label: "HP",
    options: "range",
    steps: [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330],
  },
  { id: "weakness", label: "Weakness", match: "any", options: POKEMON_ENERGY_TYPES },
  { id: "retreat", label: "Retreat cost", options: "range", steps: [0, 1, 2, 3, 4, 5] },
  {
    id: "regulation",
    label: "Regulation mark",
    match: "any",
    options: ["D", "E", "F", "G", "H", "I", "J"],
  },
] as const satisfies readonly CardFilterDefinition[]

export const FAB_CLASSES = [
  "Adjudicator",
  "Assassin",
  "Bard",
  "Brute",
  "Guardian",
  "Illusionist",
  "Mechanologist",
  "Merchant",
  "Necromancer",
  "Ninja",
  "Pirate",
  "Ranger",
  "Runeblade",
  "Shapeshifter",
  "Thief",
  "Warrior",
  "Wizard",
] as const

export const FAB_CARD_FILTERS = [
  { id: "pitch", label: "Pitch", match: "any", options: ["Red", "Yellow", "Blue"] },
  {
    id: "class",
    label: "Class",
    match: "any",
    options: ["Generic", ...FAB_CLASSES],
  },
  { id: "format", label: "Legal in", match: "all", options: ["cc", "blitz", "silverAge", "ll"] },
  { id: "type", label: "Type", match: "all", options: "cards" },
  { id: "cost", label: "Cost", options: "range" },
  { id: "power", label: "Power", options: "range" },
  { id: "defense", label: "Defense", options: "range" },
  { id: "keyword", label: "Keywords", match: "all", options: "cards" },
] as const satisfies readonly CardFilterDefinition[]

export const RIFTBOUND_CARD_FILTERS = [
  {
    id: "domain",
    label: "Domain",
    match: "any",
    options: ["Fury", "Calm", "Mind", "Body", "Chaos", "Order", "Colorless"],
  },
  {
    id: "category",
    label: "Category",
    match: "any",
    options: ["Unit", "Spell", "Gear", "Legend", "Battlefield", "Rune"],
  },
  {
    id: "supertype",
    label: "Supertype",
    match: "any",
    options: ["Champion", "Signature", "Basic"],
  },
  { id: "energyCost", label: "Energy", options: "range" },
  { id: "runePower", label: "Power", options: "range", steps: [1, 2, 3, 4] },
  { id: "might", label: "Might", options: "range" },
  { id: "tag", label: "Tags", match: "all", options: "cards" },
  { id: "keyword", label: "Keywords", match: "all", options: "cards" },
] as const satisfies readonly CardFilterDefinition[]

export const ONEPIECE_CARD_FILTERS = [
  {
    id: "color",
    label: "Color",
    match: "any",
    options: ["Red", "Green", "Blue", "Purple", "Black", "Yellow"],
  },
  {
    id: "category",
    label: "Category",
    match: "any",
    options: ["Leader", "Character", "Event", "Stage"],
  },
  { id: "cost", label: "Cost", options: "range" },
  {
    id: "power",
    label: "Power",
    options: "range",
    steps: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10_000, 11_000, 12_000, 13_000],
  },
  { id: "counter", label: "Counter", match: "any", options: ["1000", "2000"] },
  {
    id: "attribute",
    label: "Attribute",
    match: "any",
    options: ["Slash", "Strike", "Ranged", "Special", "Wisdom"],
  },
  { id: "type", label: "Type", match: "all", options: "cards" },
  { id: "keyword", label: "Keywords", match: "all", options: "cards" },
] as const satisfies readonly CardFilterDefinition[]

export const GUNDAM_CARD_FILTERS = [
  {
    id: "color",
    label: "Color",
    match: "any",
    options: ["Blue", "Green", "Red", "White", "Purple"],
  },
  {
    id: "category",
    label: "Category",
    match: "any",
    options: ["Unit", "Pilot", "Command", "Base", "Resource"],
  },
  { id: "lv", label: "Lv.", options: "range" },
  { id: "cost", label: "Cost", options: "range" },
  { id: "ap", label: "AP", options: "range" },
  { id: "hitPoints", label: "HP", options: "range" },
  { id: "zone", label: "Zone", match: "all", options: ["Space", "Earth"] },
  { id: "trait", label: "Trait", match: "all", options: "cards" },
  {
    id: "keyword",
    label: "Keywords",
    match: "all",
    options: [
      "Blocker",
      "Breach",
      "First Strike",
      "High-Maneuver",
      "Repair",
      "Support",
      "Suppression",
    ],
  },
] as const satisfies readonly CardFilterDefinition[]

export type DeckAnalysisModel = "mtg" | "pokemon" | "ygo" | "lorcana" | "fab" | "onepiece"

export type OpeningHandRule = {
  readonly handSize: number
  readonly extraDraw?: boolean
}

export type SampleHandRule = {
  readonly mulligan: "full" | "pokemonBasic" | "selective" | "none"
  readonly maxMulligans?: number
  readonly sidePile?: "prizes" | "life"
}

export type DeckAnalysisDefinition = {
  readonly model: DeckAnalysisModel
  readonly groupByType?: true
  readonly versionDiff?: true
  readonly opening: OpeningHandRule
  readonly formatOpening?: Readonly<Record<string, Partial<OpeningHandRule>>>
  readonly formatMinMain?: Readonly<Record<string, number>>
  readonly sampleHand: SampleHandRule
}

export type SystemDefinition = {
  readonly label: string
  readonly shortLabel: string
  readonly release: "alpha" | "beta" | "general"
  readonly defaultFormat: { readonly deck: string; readonly play: string }
  readonly counter: CounterDefinition
  readonly formats: readonly FormatDefinition[]
  readonly table: TableDefinition
  readonly variants: readonly GameVariant[]
  /** why: a mode of play can move the finish line, as Riftbound 2v2 races to 11 (Core Rules 491.3). */
  readonly variantGoals?: { readonly [Variant in GameVariant]?: CounterGoal }
  readonly planechase?: true
  readonly firstPlayer: FirstPlayerDefinition
  readonly mulligan?: { readonly handSize: number }
  readonly roundClock: RoundClockDefinition
  readonly deckAnalysis: false | DeckAnalysisDefinition
  readonly resultTracking: boolean
  readonly integration: IntegrationDefinition
  readonly cardFilters?: readonly CardFilterDefinition[]
}

function available<const Provider extends string>(provider: Provider, note?: string) {
  return {
    technical: "available",
    release: "enabled",
    provider,
    ...(note ? { note } : {}),
  } as const
}

const MTG_COMMANDER_SECTIONS = [
  { id: "commander", label: "Commander", identity: true },
  { id: "main", label: "Main deck" },
  { id: "sideboard", label: "Sideboard" },
] as const

const MTG_COMMAND_ZONE_SECTIONS = [
  { id: "commander", label: "Commander" },
  { id: "main", label: "Main deck" },
  { id: "sideboard", label: "Sideboard" },
] as const

const MTG_CONSTRUCTED_SECTIONS = [
  { id: "main", label: "Main deck" },
  { id: "sideboard", label: "Sideboard" },
] as const

const YUGIOH_SECTIONS = [
  { id: "main", label: "Main Deck" },
  { id: "extra", label: "Extra Deck" },
  { id: "side", label: "Side Deck" },
] as const

const POKEMON_SECTIONS = [{ id: "main", label: "Deck" }] as const

const LORCANA_SECTIONS = [{ id: "main", label: "Deck" }] as const

const FAB_SECTIONS = [
  { id: "hero", label: "Hero", identity: true, startingValueFacet: "health" },
  { id: "arena", label: "Arena" },
  { id: "main", label: "Deck" },
] as const

const RIFTBOUND_SECTIONS = [
  { id: "legend", label: "Legend", identity: true },
  { id: "champion", label: "Chosen Champion" },
  { id: "main", label: "Main deck" },
  { id: "battlefields", label: "Battlefields" },
  { id: "runes", label: "Rune deck" },
  { id: "sideboard", label: "Sideboard" },
] as const

const ONEPIECE_SECTIONS = [
  { id: "leader", label: "Leader", identity: true, startingValueFacet: "life" },
  { id: "main", label: "Deck" },
] as const

const GUNDAM_SECTIONS = [{ id: "main", label: "Deck" }] as const

export const SYSTEM_IDS = [
  "mtg",
  "ygo",
  "pokemon",
  "lorcana",
  "fab",
  "riftbound",
  "onepiece",
  "gundam",
] as const
export type SystemId = (typeof SYSTEM_IDS)[number]

export const SYSTEMS = {
  mtg: {
    label: "Magic: The Gathering",
    shortLabel: "Magic",
    release: "general",
    defaultFormat: { deck: "commander", play: "standard" },
    counter: {
      label: "life",
      heading: "Life",
      singular: "life",
      plural: "life",
      defaultValue: 20,
      presets: [20, 30, 40],
      tapStep: 1,
      quickAdjustments: [10, 5],
      scrubStep: 1,
      scrubSteps: 20,
      goal: { kind: "survive" },
      maxStartingValue: 999,
    },
    formats: [
      {
        id: "commander",
        label: "Commander",
        blurb: "100 cards, singleton",
        ...withDeckRules(MTG_COMMANDER_SECTIONS, [
          { kind: "size", sections: ["commander"], min: 1, max: 2 },
          { kind: "size", sections: ["commander", "main"], min: 100, max: 100 },
          { kind: "copies", sections: ["commander", "main"], max: 1, allowance: "mtgCardText" },
          { kind: "legal", format: "commander" },
          { kind: "check", check: "commanderIdentity" },
        ]),
        startingValue: 40,
        commanderDamage: { lethal: 21 },
        singleton: true,
      },
      {
        id: "standard",
        label: "Standard",
        blurb: "Recent sets",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
      {
        id: "pioneer",
        label: "Pioneer",
        blurb: "Return to Ravnica forward",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
      {
        id: "modern",
        label: "Modern",
        blurb: "8th Edition forward",
        ...withDeckRules(MTG_CONSTRUCTED_SECTIONS, [
          { kind: "size", sections: ["main"], min: 60 },
          { kind: "size", sections: ["sideboard"], max: 15 },
          { kind: "copies", sections: ["main", "sideboard"], max: 4, allowance: "mtgCardText" },
        ]),
      },
      {
        id: "legacy",
        label: "Legacy",
        blurb: "Nearly every set",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
      {
        id: "vintage",
        label: "Vintage",
        blurb: "Restricted list",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
      { id: "pauper", label: "Pauper", blurb: "Commons only", sections: MTG_CONSTRUCTED_SECTIONS },
      {
        id: "paupercommander",
        label: "Pauper Commander",
        blurb: "Uncommon commander, commons",
        ...withDeckRules(MTG_COMMANDER_SECTIONS, [
          { kind: "size", sections: ["commander"], min: 1, max: 2 },
          { kind: "size", sections: ["commander", "main"], min: 100, max: 100 },
          { kind: "copies", sections: ["commander", "main"], max: 1, allowance: "mtgCardText" },
          { kind: "legal", format: "paupercommander", sections: ["main"] },
          { kind: "check", check: "commanderIdentity" },
          { kind: "check", check: "pauperCommander" },
        ]),
        startingValue: 30,
        commanderDamage: { lethal: 16 },
        singleton: true,
      },
      {
        id: "brawl",
        label: "Brawl",
        blurb: "60 cards, singleton",
        sections: MTG_COMMAND_ZONE_SECTIONS,
        startingValue: 25,
        multiplayerStartingValue: 30,
        singleton: true,
      },
      {
        id: "limited",
        label: "Limited",
        blurb: "Draft and sealed",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
      {
        id: "constructed",
        label: "Constructed",
        blurb: "Anything else",
        sections: MTG_CONSTRUCTED_SECTIONS,
      },
    ],
    table: {
      counters: [
        { id: "poison", label: "Poison", step: 1, max: 99, losesAt: 10 },
        { id: "energy", label: "Energy", step: 1, max: 99 },
        { id: "experience", label: "Experience", step: 1, max: 99, commandZoneOnly: true },
        { id: "commanderTax", label: "Commander tax", step: 2, max: 98, commandZoneOnly: true },
      ],
      designations: [
        { id: "monarch", label: "Monarch" },
        { id: "initiative", label: "Initiative" },
      ],
      customCounters: true,
    },
    variants: ["treachery", "archenemy", "twoHeadedGiant"],
    planechase: true,
    firstPlayer: { die: "d20", winnerChooses: false, twoPlayerCoinFlip: false },
    mulligan: { handSize: 7 },
    roundClock: { minutes: 50, endOfRoundTurns: 5, slowPlayTurns: 2 },
    deckAnalysis: {
      model: "mtg",
      groupByType: true,
      versionDiff: true,
      opening: { handSize: 7 },
      sampleHand: { mulligan: "full" },
    },
    resultTracking: true,
    cardFilters: MAGIC_CARD_FILTERS,
    integration: {
      identityNamespace: "scryfall-oracle",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("scryfall"),
        deckImport: available("scryfall"),
        exampleDecks: available("mtgjson"),
        images: available("scryfall", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available("wizards-of-the-coast", "Comprehensive Rules download to the device."),
      },
      rights: {
        review: "reviewed",
        basis: "fan_policy",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Scryve is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.",
        ],
      },
    },
  },
  ygo: {
    label: "Yu-Gi-Oh!",
    shortLabel: "Yu-Gi-Oh!",
    release: "general",
    defaultFormat: { deck: "advanced", play: "advanced" },
    counter: {
      label: "Life Points",
      heading: "Life Points",
      singular: "Life Point",
      plural: "Life Points",
      defaultValue: 8000,
      presets: [8000],
      tapStep: 1000,
      quickAdjustments: [1000, 50],
      scrubStep: 100,
      scrubSteps: 80,
      longPressStep: 1000,
      goal: { kind: "survive" },
      maxStartingValue: 999_999,
      calculator: true,
      flooredAtZero: true,
    },
    formats: [
      { id: "advanced", label: "Advanced", sections: YUGIOH_SECTIONS },
      { id: "traditional", label: "Traditional", sections: YUGIOH_SECTIONS },
      { id: "rush", label: "Rush Duel", sections: YUGIOH_SECTIONS },
      { id: "speed", label: "Speed Duel", sections: YUGIOH_SECTIONS, startingValue: 4000 },
    ],
    table: { counters: [], designations: [] },
    variants: [],
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: true },
    roundClock: { minutes: 50, endOfRoundTurns: 0 },
    deckAnalysis: {
      model: "ygo",
      opening: { handSize: 5, extraDraw: true },
      formatOpening: {
        speed: { handSize: 4, extraDraw: false },
        rush: { handSize: 4, extraDraw: false },
      },
      formatMinMain: { speed: 20 },
      sampleHand: { mulligan: "none" },
    },
    resultTracking: true,
    cardFilters: YGO_CARD_FILTERS,
    integration: {
      identityNamespace: "ygoprodeck-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("ygoprodeck", "Card metadata is cached in Convex."),
        deckImport: available("ygoprodeck"),
        exampleDecks: available("ygoprodeck-decks", "Cleaned Top Decks only."),
        images: available("cloudflare-r2", "Functional card context through Scryve's mirror."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available(
          "scryve",
          "Original Scryve quick reference and glossary with link to the official rules.",
        ),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Yu-Gi-Oh!, card names, card artwork, and related marks remain property of their respective owners. Scryve is not affiliated with or endorsed by Konami.",
        ],
      },
    },
  },
  pokemon: {
    label: "Pokémon TCG",
    shortLabel: "Pokémon",
    release: "general",
    defaultFormat: { deck: "standard", play: "standard" },
    counter: {
      label: "Prize cards",
      heading: "Prize cards",
      singular: "Prize card",
      plural: "Prize cards",
      defaultValue: 6,
      presets: [6],
      tapStep: 1,
      quickAdjustments: [2, 1],
      scrubStep: 1,
      scrubSteps: 20,
      goal: { kind: "race", to: 0 },
      maxStartingValue: 99,
    },
    formats: [
      { id: "standard", label: "Standard", sections: POKEMON_SECTIONS },
      { id: "expanded", label: "Expanded", sections: POKEMON_SECTIONS },
      { id: "unlimited", label: "Unlimited", sections: POKEMON_SECTIONS },
    ],
    table: { counters: [], designations: [], pokemon: { benchSize: 5, damageStep: 10 } },
    variants: [],
    firstPlayer: { die: "d20", winnerChooses: false, twoPlayerCoinFlip: true },
    roundClock: { minutes: 50, bestOfOneMinutes: 30, endOfRoundTurns: 3, overtimeMinutes: 15 },
    deckAnalysis: {
      model: "pokemon",
      opening: { handSize: 7 },
      sampleHand: { mulligan: "pokemonBasic", sidePile: "prizes" },
    },
    resultTracking: true,
    cardFilters: POKEMON_CARD_FILTERS,
    integration: {
      identityNamespace: "tcgdex-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("tcgdex"),
        deckImport: available("tcgdex"),
        exampleDecks: available("limitless", "Cleaned tournament deck data only."),
        images: available("tcgdex", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available(
          "scryve",
          "Original Scryve quick reference and glossary with link to the official rules.",
        ),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Pokémon, card names, card artwork, characters, and related marks remain property of Nintendo, Creatures, GAME FREAK, The Pokémon Company, and their respective owners. Scryve is not affiliated with or endorsed by Nintendo, Creatures, GAME FREAK, or The Pokémon Company.",
        ],
      },
    },
  },
  lorcana: {
    label: "Disney Lorcana",
    shortLabel: "Lorcana",
    release: "beta",
    defaultFormat: { deck: "core", play: "core" },
    counter: {
      label: "lore",
      heading: "Lore",
      singular: "lore",
      plural: "lore",
      defaultValue: 0,
      presets: [0],
      tapStep: 1,
      quickAdjustments: [2, 1],
      scrubStep: 1,
      scrubSteps: 20,
      goal: { kind: "race", to: 20 },
      maxStartingValue: 19,
      flooredAtZero: true,
    },
    formats: [
      {
        id: "core",
        label: "Core Constructed",
        ...withDeckRules(LORCANA_SECTIONS, [
          { kind: "size", sections: ["main"], min: 60 },
          { kind: "copies", sections: ["main"], max: 4, allowance: "lorcanaCardLimit" },
          { kind: "legal", format: "core" },
          { kind: "check", check: "lorcanaInkColors" },
        ]),
      },
      {
        id: "infinity",
        label: "Infinity Constructed",
        ...withDeckRules(LORCANA_SECTIONS, [
          { kind: "size", sections: ["main"], min: 60 },
          { kind: "copies", sections: ["main"], max: 4, allowance: "lorcanaCardLimit" },
          { kind: "legal", format: "infinity" },
          { kind: "check", check: "lorcanaInkColors" },
        ]),
      },
    ],
    table: { counters: [], designations: [] },
    variants: [],
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: false },
    roundClock: { minutes: 50, endOfRoundTurns: 5 },
    deckAnalysis: {
      model: "lorcana",
      opening: { handSize: 7 },
      sampleHand: { mulligan: "selective", maxMulligans: 1 },
    },
    resultTracking: true,
    cardFilters: LORCANA_CARD_FILTERS,
    integration: {
      identityNamespace: "lorcanajson-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("lorcanajson", "Synced from the LorcanaJSON dataset."),
        deckImport: available("lorcanajson"),
        exampleDecks: available("lorcanajson", "Official starter decks only."),
        images: available("ravensburger", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available(
          "scryve",
          "Original Scryve quick reference and glossary with link to the official rules.",
        ),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Disney Lorcana is a trademark of Disney and is published by Ravensburger. Card names, card artwork, characters, and related marks remain property of Disney, Ravensburger, and their respective owners. Scryve is not published, endorsed, or specifically approved by Disney or Ravensburger.",
        ],
      },
    },
  },
  fab: {
    label: "Flesh and Blood",
    shortLabel: "FaB",
    release: "beta",
    defaultFormat: { deck: "cc", play: "cc" },
    counter: {
      label: "life",
      heading: "Life",
      singular: "life",
      plural: "life",
      defaultValue: 40,
      presets: [20, 40],
      tapStep: 1,
      quickAdjustments: [5, 1],
      scrubStep: 1,
      scrubSteps: 20,
      goal: { kind: "survive" },
      maxStartingValue: 999,
      flooredAtZero: true,
    },
    formats: [
      {
        id: "cc",
        label: "Classic Constructed",
        blurb: "60+ cards, 3 copies",
        ...withDeckRules(FAB_SECTIONS, [
          { kind: "size", sections: ["hero"], min: 1, max: 1 },
          { kind: "size", sections: ["arena", "main"], max: 80 },
          { kind: "copies", sections: ["arena", "main"], max: 3, allowance: "fabCardLimit" },
          { kind: "legal", format: "cc" },
          { kind: "check", check: "fabAdultDeck60" },
        ]),
      },
      {
        id: "blitz",
        label: "Blitz",
        blurb: "Young hero, 40 cards",
        ...withDeckRules(FAB_SECTIONS, [
          { kind: "size", sections: ["hero"], min: 1, max: 1 },
          { kind: "size", sections: ["arena", "main"], max: 52 },
          { kind: "copies", sections: ["arena", "main"], max: 1, allowance: "fabCardLimit" },
          { kind: "legal", format: "blitz" },
          { kind: "check", check: "fabYoungDeck40" },
        ]),
        startingValue: 20,
        roundClock: { bestOfOneMinutes: 35 },
      },
      {
        id: "silverAge",
        label: "Silver Age",
        blurb: "Commons and rares",
        ...withDeckRules(FAB_SECTIONS, [
          { kind: "size", sections: ["hero"], min: 1, max: 1 },
          { kind: "size", sections: ["arena", "main"], max: 55 },
          { kind: "copies", sections: ["arena", "main"], max: 2, allowance: "fabCardLimit" },
          { kind: "legal", format: "silverAge" },
          { kind: "check", check: "fabYoungDeck40" },
        ]),
        startingValue: 20,
        roundClock: { bestOfOneMinutes: 35 },
      },
      {
        id: "ll",
        label: "Living Legend",
        blurb: "Legends allowed",
        ...withDeckRules(FAB_SECTIONS, [
          { kind: "size", sections: ["hero"], min: 1, max: 1 },
          { kind: "size", sections: ["arena", "main"], max: 80 },
          { kind: "copies", sections: ["arena", "main"], max: 3, allowance: "fabCardLimit" },
          { kind: "legal", format: "ll", allowRestricted: true },
          { kind: "check", check: "fabAdultDeck60" },
        ]),
      },
      {
        id: "upf",
        label: "Ultimate Pit Fight",
        blurb: "Multiplayer",
        ...withDeckRules(FAB_SECTIONS, [
          { kind: "size", sections: ["hero"], min: 1, max: 1 },
          { kind: "size", sections: ["arena", "main"], max: 52 },
          { kind: "copies", sections: ["arena", "main"], max: 2, allowance: "fabCardLimit" },
          { kind: "legal", format: "upf" },
          { kind: "check", check: "fabYoungDeck40" },
        ]),
        startingValue: 20,
      },
    ],
    table: {
      counters: [],
      designations: [{ id: "marked", label: "Marked", exclusive: false }],
    },
    variants: [],
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: false },
    roundClock: { minutes: 55, endOfRoundTurns: 1 },
    deckAnalysis: {
      model: "fab",
      opening: { handSize: 4 },
      sampleHand: { mulligan: "none" },
    },
    resultTracking: true,
    cardFilters: FAB_CARD_FILTERS,
    integration: {
      identityNamespace: "fab-cube-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("fab-cube", "Synced from the fab-cube dataset."),
        deckImport: available("fab-cube"),
        exampleDecks: available("legend-story-studios", "Official precon lists only."),
        images: available("legend-story-studios", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available("legend-story-studios", "Comprehensive Rules download to the device."),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Scryve is in no way affiliated with Legend Story Studios. Legend Story Studios®, Flesh and Blood™, and set names are trademarks of Legend Story Studios. Flesh and Blood characters, cards, logos, and art are property of Legend Story Studios.",
        ],
        imageCredit: "© Legend Story Studios",
      },
    },
  },
  riftbound: {
    label: "Riftbound",
    shortLabel: "Riftbound",
    release: "beta",
    defaultFormat: { deck: "constructed", play: "constructed" },
    counter: {
      label: "points",
      heading: "Points",
      singular: "point",
      plural: "points",
      defaultValue: 0,
      presets: [0],
      tapStep: 1,
      quickAdjustments: [2, 1],
      scrubStep: 1,
      scrubSteps: 8,
      goal: { kind: "race", to: 8 },
      maxStartingValue: 7,
      flooredAtZero: true,
    },
    formats: [
      {
        id: "constructed",
        label: "Constructed",
        blurb: "40 cards, 3 copies",
        ...withDeckRules(RIFTBOUND_SECTIONS, [
          { kind: "size", sections: ["legend"], min: 1, max: 1 },
          { kind: "size", sections: ["champion"], min: 1, max: 1 },
          { kind: "size", sections: ["champion", "main"], min: 40, max: 40 },
          { kind: "size", sections: ["battlefields"], min: 3, max: 3 },
          { kind: "size", sections: ["runes"], min: 12, max: 12 },
          { kind: "size", sections: ["sideboard"], max: 10 },
          { kind: "copies", sections: ["champion", "main", "sideboard"], max: 3 },
          { kind: "unique", section: "battlefields" },
          { kind: "check", check: "riftboundIdentity" },
        ]),
      },
    ],
    table: { counters: [{ id: "xp", label: "XP", step: 1, max: 99 }], designations: [] },
    variants: ["twoVsTwo"],
    variantGoals: { twoVsTwo: { kind: "race", to: 11 } },
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: false },
    roundClock: { minutes: 50, endOfRoundTurns: 3 },
    // why: Riot's Riftbound policy prohibits publishing or retaining metagame-defining statistics.
    deckAnalysis: false,
    resultTracking: false,
    cardFilters: RIFTBOUND_CARD_FILTERS,
    integration: {
      identityNamespace: "riftbound-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("riot", "Synced from the Riot Games Riftbound Content API."),
        deckImport: available("riot"),
        exampleDecks: {
          technical: "unavailable",
          release: "disabled",
          provider: "riot",
          note: "No deck endpoint in the approved Riot Riftbound API.",
        },
        images: available("riot", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: {
          technical: "available",
          release: "disabled",
          note: "Riot prohibits publishing or retaining metagame-defining statistics.",
        },
        rules: {
          technical: "unavailable",
          release: "permission_required",
          provider: "riot",
          note: "The Core Rules PDF needs a PDF parser, so Rules links out.",
        },
      },
      rights: {
        review: "reviewed",
        basis: "publisher_api",
        imageUse: "functional_card_context",
        requiredNotices: [
          'Scryve was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.',
          "Riftbound card data and images are provided through the Riot Games API. Riftbound, card names, card text, card artwork, characters, and related marks are property of Riot Games.",
        ],
      },
    },
  },
  onepiece: {
    label: "One Piece Card Game",
    shortLabel: "One Piece",
    release: "beta",
    defaultFormat: { deck: "standard", play: "standard" },
    counter: {
      label: "Life",
      heading: "Life",
      singular: "Life",
      plural: "Life",
      defaultValue: 5,
      presets: [4, 5],
      tapStep: 1,
      quickAdjustments: [2, 1],
      scrubStep: 1,
      scrubSteps: 10,
      goal: { kind: "survive", lethalAt: -1 },
      maxStartingValue: 99,
    },
    formats: [
      {
        id: "standard",
        label: "Standard",
        blurb: "Leader + 50 cards, 4 copies",
        ...withDeckRules(ONEPIECE_SECTIONS, [
          { kind: "size", sections: ["leader"], min: 1, max: 1 },
          { kind: "size", sections: ["main"], min: 50, max: 50 },
          { kind: "copies", sections: ["main"], max: 4 },
        ]),
      },
    ],
    table: {
      counters: [{ id: "don", label: "DON!!", step: 1, max: 10 }],
      designations: [],
    },
    variants: [],
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: false },
    roundClock: { minutes: 35, endOfRoundTurns: 3 },
    deckAnalysis: {
      model: "onepiece",
      opening: { handSize: 5 },
      sampleHand: { mulligan: "full", maxMulligans: 1, sidePile: "life" },
    },
    resultTracking: true,
    cardFilters: ONEPIECE_CARD_FILTERS,
    integration: {
      identityNamespace: "onepiece-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: available("punk-records", "Synced from the punk-records dataset."),
        deckImport: available("punk-records"),
        exampleDecks: {
          technical: "unavailable",
          release: "disabled",
          provider: "limitless",
          note: "Tournament deck feeds are not wired yet.",
        },
        images: available("bandai", "Functional card context only."),
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available(
          "bandai",
          "Comprehensive Rules PDF downloaded and extracted on the device.",
        ),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "One Piece Card Game, card names, card artwork, characters, and related marks remain property of Eiichiro Oda/Shueisha, Toei Animation, and Bandai. Scryve is not affiliated with or endorsed by Bandai, Shueisha, or Toei Animation.",
        ],
      },
    },
  },
  gundam: {
    label: "Gundam Card Game",
    shortLabel: "Gundam",
    release: "beta",
    defaultFormat: { deck: "standard", play: "standard" },
    counter: {
      label: "Shield",
      heading: "Shield",
      singular: "shield",
      plural: "shields",
      defaultValue: 6,
      presets: [6],
      tapStep: 1,
      quickAdjustments: [3, 1],
      scrubStep: 1,
      scrubSteps: 10,
      goal: { kind: "survive" },
      maxStartingValue: 99,
    },
    formats: [
      {
        id: "standard",
        label: "Standard",
        blurb: "{{cards}} cards, {{copies}} copies",
        ...withDeckRules(GUNDAM_SECTIONS, [
          { kind: "size", sections: ["main"], min: 50, max: 50 },
          { kind: "copies", sections: ["main"], max: 4 },
        ]),
      },
    ],
    table: { counters: [], designations: [] },
    variants: [],
    firstPlayer: { die: "d6", winnerChooses: true, twoPlayerCoinFlip: false },
    roundClock: { minutes: 50, endOfRoundTurns: 3 },
    deckAnalysis: false,
    resultTracking: true,
    cardFilters: GUNDAM_CARD_FILTERS,
    integration: {
      identityNamespace: "gundam-card",
      capabilities: {
        integration: available("scryve"),
        cardCatalog: {
          technical: "unavailable",
          release: "disabled",
          provider: "tcgplayer",
          note: "Card search and scanning run on the local printings dataset; no server catalog yet.",
        },
        deckImport: {
          technical: "unavailable",
          release: "disabled",
          provider: "scryve",
          note: "Deck lists cannot be resolved until a card catalog exists.",
        },
        exampleDecks: {
          technical: "unavailable",
          release: "disabled",
          provider: "bandai",
          note: "No deck endpoint is available.",
        },
        images: {
          technical: "unavailable",
          release: "disabled",
          note: "Card images load from the local printings dataset.",
        },
        playTracking: available("scryve"),
        aggregateMetagameStats: available("scryve"),
        rules: available(
          "bandai",
          "Comprehensive Rules PDF downloaded and extracted on the device.",
        ),
      },
      rights: {
        review: "reviewed",
        basis: "fair_use",
        imageUse: "functional_card_context",
        requiredNotices: [
          "Gundam Card Game, card names, card artwork, characters, and related marks remain property of Bandai Namco Entertainment, Sotsu, and Sunrise. Scryve is not affiliated with or endorsed by Bandai Namco Entertainment.",
        ],
      },
    },
  },
} as const satisfies Record<SystemId, SystemDefinition>

export type FormatId<System extends SystemId = SystemId> =
  (typeof SYSTEMS)[System]["formats"][number]["id"]
export type CatalogProvider =
  (typeof SYSTEMS)[SystemId]["integration"]["capabilities"]["cardCatalog"]["provider"]
