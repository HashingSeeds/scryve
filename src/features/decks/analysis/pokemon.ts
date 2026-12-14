import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatNumber, formatPercent, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { hypergeometric } from "../deckAnalysis"
import {
  incompleteDeck,
  mainSectionCards,
  parseCardFacets,
  sumQuantities,
  type AnalyzerInput,
  type DeckAnalysisBlock,
  type DeckAnalysisReport,
  type FacetMap,
} from "./types"

export function classifyPokemonCard(info: FocusedCardDetails, facets: FacetMap) {
  const typeLine = info.typeLine ?? ""
  const parts = typeLine.split("·").map((part) => part.trim())
  const head = (parts[0] ?? "").toLowerCase()
  const lower = typeLine.toLowerCase()
  if (head === "trainer" || /\btrainer\b/.test(lower)) {
    const raw = (facets.get("trainerType") ?? parts[1] ?? "").toLowerCase()
    const subtype = raw.includes("supporter")
      ? "supporter"
      : raw.includes("stadium")
        ? "stadium"
        : raw.includes("tool")
          ? "tool"
          : "item"
    return { category: "trainer" as const, subtype }
  }
  if (head === "energy" || /\benergy\b/.test(lower)) {
    const raw = (facets.get("energyType") ?? parts[1] ?? "").toLowerCase()
    const subtype = raw.includes("special") ? "special" : "basic"
    return { category: "energy" as const, subtype }
  }
  const stageRaw = (facets.get("stage") ?? parts[1] ?? "").toLowerCase()
  const stage =
    stageRaw.includes("stage2") || stageRaw.includes("stage 2")
      ? "stage2"
      : stageRaw.includes("stage1") || stageRaw.includes("stage 1")
        ? "stage1"
        : /\bbasic\b/.test(stageRaw)
          ? "basic"
          : "other"
  return { category: "pokemon" as const, stage }
}

export function analyzePokemonReport({ cards, details }: AnalyzerInput): DeckAnalysisReport {
  const mainCards = mainSectionCards(cards)
  const totalCards = sumQuantities(mainCards)
  let detailed = 0
  let missing = 0
  let pokemon = 0
  let basicPokemon = 0
  let stage1 = 0
  let stage2 = 0
  let trainers = 0
  let supporters = 0
  let items = 0
  let tools = 0
  let stadiums = 0
  let energy = 0
  let basicEnergy = 0
  let specialEnergy = 0

  for (const card of mainCards) {
    const info = details(card)
    if (!info?.typeLine) {
      missing += card.quantity
      continue
    }
    detailed += card.quantity
    const parsed = classifyPokemonCard(info, parseCardFacets(info.facets))
    if (parsed.category === "pokemon") {
      pokemon += card.quantity
      if (parsed.stage === "basic") basicPokemon += card.quantity
      else if (parsed.stage === "stage1") stage1 += card.quantity
      else if (parsed.stage === "stage2") stage2 += card.quantity
    } else if (parsed.category === "trainer") {
      trainers += card.quantity
      if (parsed.subtype === "supporter") supporters += card.quantity
      else if (parsed.subtype === "stadium") stadiums += card.quantity
      else if (parsed.subtype === "tool") tools += card.quantity
      else items += card.quantity
    } else {
      energy += card.quantity
      if (parsed.subtype === "special") specialEnergy += card.quantity
      else basicEnergy += card.quantity
    }
  }

  const mulliganChance = totalCards >= 7 ? hypergeometric(totalCards, basicPokemon, 7, 0, 0) : 0
  const twoBasicsChance = totalCards >= 7 ? hypergeometric(totalCards, basicPokemon, 7, 2) : 0
  const supporterIn8 = totalCards >= 8 ? hypergeometric(totalCards, supporters, 8, 1) : 0

  const blocks: DeckAnalysisBlock[] = [
    {
      kind: "composition",
      title: translate("decks:analysis.pokemon.split"),
      meta: translate("decks:cardCount", { count: totalCards }),
      items: [
        {
          label: translate("decks:analysis.pokemon.pokemon"),
          detail: joinParts([
            basicPokemon > 0 &&
              translate("decks:analysis.pokemon.stageBasic", { count: basicPokemon }),
            stage1 > 0 &&
              translate("decks:analysis.pokemon.stageCount", { count: stage1, stage: 1 }),
            stage2 > 0 &&
              translate("decks:analysis.pokemon.stageCount", { count: stage2, stage: 2 }),
          ]),
          count: pokemon,
          tone: "accent",
        },
        {
          label: translate("decks:analysis.pokemon.trainers"),
          detail: joinParts([
            supporters > 0 &&
              translate("decks:analysis.pokemon.supporterCount", { count: supporters }),
            items > 0 && translate("decks:analysis.pokemon.itemCount", { count: items }),
            tools > 0 && translate("decks:analysis.pokemon.toolCount", { count: tools }),
            stadiums > 0 && translate("decks:analysis.pokemon.stadiumCount", { count: stadiums }),
          ]),
          count: trainers,
          tone: "blue",
        },
        {
          label: translate("decks:analysis.pokemon.energy"),
          detail: joinParts([
            basicEnergy > 0 &&
              translate("decks:analysis.pokemon.basicEnergyCount", { count: basicEnergy }),
            specialEnergy > 0 &&
              translate("decks:analysis.pokemon.specialEnergyCount", { count: specialEnergy }),
          ]),
          count: energy,
          tone: "amber",
        },
      ],
      testID: "deck-analysis-pokemon-split",
    },
    {
      kind: "lines",
      title: translate("decks:analysis.pokemon.subtypes"),
      lines: [
        {
          label: translate("decks:analysis.pokemon.basicPokemon"),
          value: formatNumber(basicPokemon),
          tone: basicPokemon >= 8 ? "good" : undefined,
        },
        {
          label: translate("decks:analysis.pokemon.evolutions", { first: 1, second: 2 }),
          value: `${formatNumber(stage1)} / ${formatNumber(stage2)}`,
        },
        {
          label: translate("decks:analysis.pokemon.supportersItems"),
          value: `${formatNumber(supporters)} / ${formatNumber(items)}`,
        },
        {
          label: translate("decks:analysis.pokemon.toolsStadiums"),
          value: `${formatNumber(tools)} / ${formatNumber(stadiums)}`,
        },
        {
          label: translate("decks:analysis.pokemon.energyTypes"),
          value: `${formatNumber(basicEnergy)} / ${formatNumber(specialEnergy)}`,
        },
      ],
    },
  ]

  if (totalCards >= 7) {
    blocks.push({
      kind: "odds",
      title: translate("decks:analysis.pokemon.odds"),
      cells: [
        { label: translate("decks:analysis.mulligan"), value: formatPercent(mulliganChance) },
        {
          label: translate("decks:analysis.pokemon.minBasics", { count: 2 }),
          value: formatPercent(twoBasicsChance),
        },
        ...(totalCards >= 8
          ? [
              {
                label: translate("decks:analysis.pokemon.supporterInCards", { count: 8 }),
                value: formatPercent(supporterIn8),
              },
            ]
          : []),
        ...[1, 2, 4].map((copies) => ({
          label: translate("decks:analysis.pokemon.allPrized", { copies }),
          value: formatPercent(hypergeometric(totalCards, copies, 6, copies)),
        })),
      ],
      testID: "deck-analysis-pokemon-odds",
    })
  }

  return {
    game: "pokemon",
    detailed,
    missing,
    ...incompleteDeck(totalCards, 60),
    needsCommander: false,
    strip: {
      visual: {
        kind: "ratio",
        segments: [
          { count: pokemon, tone: "accent" },
          { count: trainers, tone: "blue" },
          { count: energy, tone: "amber" },
        ],
      },
      stats: [
        { label: translate("decks:analysis.pokemon.basics"), value: basicPokemon },
        {
          label: translate("decks:analysis.mulligan"),
          value: totalCards >= 7 ? formatPercent(mulliganChance) : undefined,
        },
        { label: translate("decks:analysis.pokemon.supporters"), value: supporters },
      ],
    },
    blocks,
  }
}
