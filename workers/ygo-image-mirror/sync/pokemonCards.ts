import { createHash } from "node:crypto"

import {
  compact,
  facet,
  fetchDatasetJson,
  objectRecord,
  stringValue,
  type BulkDataset,
} from "../../../convex/lib/games/cards"
import { normalizePokemonCards } from "../../../convex/lib/games/pokemon"

const DATASET_CATEGORIES = ["Pokemon", "Trainer", "Energy"]
const EVOLUTION_STAGES = new Set(["Basic", "Stage1", "Stage2"])
const NAMED_MECHANIC = / (ex|GX|V|VMAX|VSTAR)$/i
const MEGA_NAME = /^(?:M|Mega) /
const MECHANIC_NAMES: Partial<Record<string, string>> = {
  "EX": "ex",
  "MEGA": "Mega",
  "LEVEL-UP": "LV.X",
  "RESTORED": "Restored",
}

/** why: TCGdex keeps one mechanic in the stage (VMAX), another in the suffix (GX), and some only in the card's name. */
function mechanics(card: Record<string, unknown>) {
  const stage = stringValue(card.stage)
  const name = card.category === "Pokemon" ? (stringValue(card.name) ?? "") : ""
  const found = compact([
    ...(stringValue(card.suffix)?.split("-") ?? []),
    stage && !EVOLUTION_STAGES.has(stage) ? stage : undefined,
    NAMED_MECHANIC.exec(name)?.[1],
    MEGA_NAME.test(name) ? "MEGA" : undefined,
  ])
  return [...new Set(found.map((mechanic) => MECHANIC_NAMES[mechanic] ?? mechanic))]
}

/** why: the filters read more of a card than Convex caches, so only the card file carries these. */
function filterFacets(card: Record<string, unknown>) {
  const legal = objectRecord(card.legal)
  const weaknesses = Array.isArray(card.weaknesses)
    ? card.weaknesses.flatMap((weakness) => stringValue(objectRecord(weakness)?.type) ?? [])
    : []
  const regulation = stringValue(card.regulationMark)?.toUpperCase()
  return compact([
    facet("mechanics", mechanics(card).join(", ")),
    facet("weaknesses", weaknesses.join(", ")),
    facet("retreat", card.retreat),
    facet("regulation", regulation?.length === 1 ? regulation : undefined),
    facet("legality:standard", legal?.standard === true ? "legal" : undefined),
    facet("legality:expanded", legal?.expanded === true ? "legal" : undefined),
  ])
}

async function graphqlRecords(field: string, query: string) {
  const payload = await fetchDatasetJson("https://api.tcgdex.net/v2/graphql", undefined, query)
  const found = objectRecord(objectRecord(payload)?.data)?.[field]
  if (!Array.isArray(found) || !found.length) throw new Error(`TCGdex returned no ${field}`)
  return compact(found.map((item) => objectRecord(item) ?? undefined))
}

/** why: every printed card, for the card file the phone filters on. TCGdex answers a whole category at once, but not all of them. */
export const POKEMON_CARD_DATASET = {
  fetch: async () => {
    const series = await graphqlRecords("series", "{series{id sets{id}}}")
    // why: TCGdex also lists the mobile game's cards, which nobody can own on paper.
    const mobile = series.find(({ id }) => id === "tcgp")?.sets
    const mobileSets = new Set(
      Array.isArray(mobile) ? mobile.map((set) => objectRecord(set)?.id) : [],
    )
    const cards: Record<string, unknown>[] = []
    for (const category of DATASET_CATEGORIES) {
      const found = await graphqlRecords(
        "cards",
        `{cards(filters:{category:"${category}"}){id localId name category hp types stage suffix trainerType energyType retreat regulationMark rarity image effect legal{standard expanded} weaknesses{type} abilities{name effect} attacks{name damage effect} set{id}}}`,
      )
      cards.push(...found.filter(({ set }) => !mobileSets.has(objectRecord(set)?.id)))
    }
    return {
      version: createHash("sha256").update(JSON.stringify(cards)).digest("hex").slice(0, 16),
      load: () =>
        cards.flatMap((card) =>
          normalizePokemonCards(card).map(({ game: _game, ...normalized }) => ({
            ...normalized,
            facets: [...normalized.facets, ...filterFacets(card)],
          })),
        ),
    }
  },
} satisfies BulkDataset
