import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatNumber, formatOrMore, formatPercent, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import {
  analyzeDeck,
  CURVE_BUCKETS,
  hypergeometric,
  KEEPABLE_LANDS,
  OPENING_HAND,
  type MagicCardType,
  type ManaColor,
} from "./deckAnalysis"
import { cardSection, type DeckCard } from "./deckCards"
import { cardCountLabel } from "./deckCopy"
import {
  formatDefinition,
  systemDefinition,
  type DeckAnalysisModel,
  type SampleHandDefinition,
} from "../../../convex/lib/systems"

export type AnalysisTone =
  | "accent"
  | "blue"
  | "purple"
  | "green"
  | "amber"
  | "red"
  | "rose"
  | "neutral"
  | "W"
  | "U"
  | "B"
  | "R"
  | "G"

export type BarSegment = { count: number; tone: AnalysisTone }

export type StripVisual =
  | { kind: "bars"; bars: readonly { segments: readonly BarSegment[] }[] }
  | { kind: "ratio"; segments: readonly BarSegment[] }

export type AnalysisCurveBlock = {
  kind: "curve"
  title: string
  meta?: string
  legend: readonly { label: string; tone: AnalysisTone }[]
  buckets: readonly { label: string; segments: readonly BarSegment[] }[]
  testID?: string
}

export type AnalysisCompositionBlock = {
  kind: "composition"
  title: string
  meta?: string
  items: readonly { label: string; detail?: string; count: number; tone: AnalysisTone }[]
  testID?: string
}

export type AnalysisLine = {
  label: string
  value: string
  tone?: "good" | "warn"
  testID?: string
}

export type AnalysisTableBlock = {
  kind: "table"
  title: string
  columns: readonly [string, string, string]
  rows: readonly {
    label: string
    tone?: AnalysisTone
    values: readonly [string, string]
    testID?: string
  }[]
  lines?: readonly AnalysisLine[]
  testID?: string
}

export type AnalysisLinesBlock = {
  kind: "lines"
  title?: string
  lines: readonly AnalysisLine[]
  testID?: string
}

export type AnalysisOddsBlock = {
  kind: "odds"
  title: string
  cells: readonly { label: string; value: string }[]
  note?: string
  testID?: string
}

export type DeckAnalysisBlock =
  | AnalysisCurveBlock
  | AnalysisCompositionBlock
  | AnalysisTableBlock
  | AnalysisLinesBlock
  | AnalysisOddsBlock

export type DeckAnalysisReport = {
  game: string
  format?: string
  detailed: number
  missing: number
  incomplete?: { count: number; size: number }
  needsCommander: boolean
  strip: {
    visual: StripVisual
    stats: readonly { label: string; value?: string | number }[]
  }
  blocks: readonly DeckAnalysisBlock[]
  credit?: string
}

type FacetMap = ReadonlyMap<string, string>

export function parseCardFacets(serialized: string | undefined): FacetMap {
  const map = new Map<string, string>()
  if (!serialized) return map
  try {
    const parsed: unknown = JSON.parse(serialized)
    if (!Array.isArray(parsed)) return map
    for (const item of parsed) {
      if (
        typeof item === "object" &&
        item !== null &&
        "key" in item &&
        "value" in item &&
        typeof item.key === "string" &&
        typeof item.value === "string"
      ) {
        map.set(item.key, item.value)
      }
    }
  } catch {}
  return map
}

function numericFacet(facets: FacetMap, key: string): number | undefined {
  const raw = facets.get(key)
  if (raw === undefined || raw.trim() === "") return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function decimal(value: number, digits = 2) {
  return formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function resolveSampleHandDefinition(
  game: string,
  format?: string,
): { model: DeckAnalysisModel; sampleHand: SampleHandDefinition } | undefined {
  const config = systemDefinition(game)?.deckAnalysis
  if (!config) return undefined
  const override = format ? config.formatSampleHand?.[format] : undefined
  return {
    model: config.model,
    sampleHand: override ? { ...config.sampleHand, ...override } : config.sampleHand,
  }
}

function formatMinSize(game: string, format: string): number | undefined {
  const analysisConfig = systemDefinition(game)?.deckAnalysis
  const override = analysisConfig ? analysisConfig.formatMinMain?.[format] : undefined
  if (override !== undefined) return override
  const rules = formatDefinition(game, format)?.rules
  if (!rules) return undefined
  for (const rule of rules) {
    if (rule.kind === "size" && rule.sections.includes("main") && rule.min !== undefined) {
      return rule.min
    }
    if (rule.kind === "check" && rule.check === "fabYoungDeck40") return 40
    if (rule.kind === "check" && rule.check === "fabAdultDeck60") return 60
  }
  return undefined
}

const MAGIC_TYPE_TONE: Record<MagicCardType, AnalysisTone> = {
  creature: "accent",
  instant: "blue",
  sorcery: "purple",
  artifact: "amber",
  enchantment: "rose",
  planeswalker: "red",
  battle: "neutral",
  land: "green",
}

function analyzeMagicReport({
  cards,
  format,
  details,
}: {
  cards: readonly DeckCard[]
  format: string
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const analysis = analyzeDeck({ cards, format, details })
  const creaturesTotal = analysis.creatureCurve.reduce((sum, count) => sum + count, 0)
  const nonCreaturesTotal = analysis.nonCreatureCurve.reduce((sum, count) => sum + count, 0)
  const typeTotal = analysis.cardTypes.reduce((sum, item) => sum + item.count, 0)
  const hasCommander = cards.some((card) => cardSection(card) === "commander" && card.quantity > 0)

  const blocks: DeckAnalysisBlock[] = [
    {
      kind: "curve",
      title: translate("decks:analysis.curve"),
      meta: translate("decks:analysis.average", { value: decimal(analysis.averageManaValue, 2) }),
      legend: [
        {
          label: translate("decks:analysis.creaturesLegend", { count: creaturesTotal }),
          tone: "accent",
        },
        {
          label: translate("decks:analysis.nonCreaturesLegend", { count: nonCreaturesTotal }),
          tone: "blue",
        },
      ],
      buckets: analysis.curve.map((_, index) => ({
        label: index === CURVE_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments: [
          { count: analysis.creatureCurve[index] ?? 0, tone: "accent" },
          { count: analysis.nonCreatureCurve[index] ?? 0, tone: "blue" },
        ],
      })),
      testID: "deck-analysis-curve",
    },
  ]

  if (analysis.cardTypes.length > 0) {
    blocks.push({
      kind: "composition",
      title: translate("decks:analysis.cardTypes"),
      meta: hasCommander
        ? cardCountLabel(typeTotal)
        : translate("decks:analysis.mainCount", { count: typeTotal }),
      items: analysis.cardTypes.map(({ type, count }) => ({
        label: translate(`decks:analysis.type.${type}`),
        count,
        tone: MAGIC_TYPE_TONE[type],
      })),
      testID: "deck-analysis-types",
    })
  }

  const manaLines: AnalysisLine[] = [
    {
      label: translate("decks:analysis.lands"),
      value:
        analysis.modalLands > 0
          ? translate("decks:analysis.landsWithModal", {
              lands: analysis.lands,
              modal: analysis.modalLands,
            })
          : formatNumber(analysis.lands),
      testID: "deck-analysis-lands",
    },
    ...(analysis.suggestedLands
      ? [
          {
            label: translate("decks:analysis.suggested"),
            value: translate("decks:analysis.range", analysis.suggestedLands),
            tone: (analysis.lands + analysis.modalLands >= analysis.suggestedLands.low &&
            analysis.lands + analysis.modalLands <= analysis.suggestedLands.high
              ? "good"
              : undefined) as "good" | undefined,
            testID: "deck-analysis-suggested",
          },
        ]
      : []),
    {
      label: translate("decks:analysis.ramp"),
      value: formatNumber(analysis.ramp),
      testID: "deck-analysis-ramp",
    },
    {
      label: translate("decks:analysis.cheapDraw"),
      value: formatNumber(analysis.cheapDraw),
      testID: "deck-analysis-cheap-draw",
    },
  ]

  if (analysis.colors.length > 0) {
    blocks.push({
      kind: "table",
      title: translate("decks:analysis.colors"),
      columns: [
        translate("decks:analysis.colors"),
        translate("decks:analysis.pips"),
        translate("decks:analysis.sources"),
      ],
      rows: analysis.colors.map(({ color, pips, sources }) => ({
        label: translate(`decks:analysis.color.${color}`),
        tone: color as ManaColor,
        values: [formatNumber(pips), formatNumber(sources)],
        testID: `deck-analysis-color-${color}`,
      })),
      lines: manaLines,
      testID: "deck-analysis-colors",
    })
  } else {
    blocks.push({ kind: "lines", lines: manaLines })
  }

  if (analysis.landDrops.length > 0) {
    blocks.push({
      kind: "odds",
      title: translate(
        analysis.onThePlay ? "decks:analysis.landDropsOnPlay" : "decks:analysis.landDrops",
      ),
      cells: analysis.landDrops.map(({ turn, chance }) => ({
        label: translate("decks:analysis.turn", { turn }),
        value: formatPercent(chance),
      })),
      testID: "deck-analysis-land-drops",
    })
  }

  if (analysis.mulligans) {
    blocks.push({
      kind: "odds",
      title: translate("decks:analysis.openingHand", KEEPABLE_LANDS),
      cells: [
        {
          label: translate("decks:analysis.keepHand", { cards: OPENING_HAND }),
          value: formatPercent(analysis.mulligans.keep),
        },
        {
          label: translate("decks:analysis.mulligan"),
          value: formatPercent(analysis.mulligans.once),
        },
        {
          label: translate("decks:analysis.mulliganTwice"),
          value: formatPercent(analysis.mulligans.twice),
        },
      ],
      note: analysis.freeMulligan ? translate("decks:analysis.freeMulligan") : undefined,
      testID: "deck-analysis-mulligans",
    })
  }

  return {
    game: "mtg",
    detailed: analysis.detailed,
    missing: analysis.missing,
    incomplete: analysis.incomplete,
    needsCommander: analysis.needsCommander,
    strip: {
      visual: {
        kind: "bars",
        bars: analysis.curve.map((_, index) => ({
          segments: [
            { count: analysis.creatureCurve[index] ?? 0, tone: "accent" },
            { count: analysis.nonCreatureCurve[index] ?? 0, tone: "blue" },
          ],
        })),
      },
      stats: [
        {
          label: translate("decks:build.average"),
          value: decimal(analysis.averageManaValue, 1),
        },
        { label: translate("decks:analysis.lands"), value: analysis.lands },
        { label: translate("decks:analysis.ramp"), value: analysis.ramp },
      ],
    },
    blocks,
    credit: analysis.suggestedLands ? translate("decks:analysis.credit") : undefined,
  }
}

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

function analyzePokemonReport({
  cards,
  details,
}: {
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const mainCards = cards.filter((card) => cardSection(card) === "main")
  const totalCards = mainCards.reduce((sum, card) => sum + card.quantity, 0)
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
  const prize1 = totalCards >= 6 ? hypergeometric(totalCards, 1, 6, 1) : 0
  const prize2 = totalCards >= 6 ? hypergeometric(totalCards, 2, 6, 2) : 0
  const prize4 = totalCards >= 6 ? hypergeometric(totalCards, 4, 6, 4) : 0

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
        {
          label: translate("decks:analysis.pokemon.allPrized", { copies: 1 }),
          value: formatPercent(prize1),
        },
        {
          label: translate("decks:analysis.pokemon.allPrized", { copies: 2 }),
          value: formatPercent(prize2),
        },
        {
          label: translate("decks:analysis.pokemon.allPrized", { copies: 4 }),
          value: formatPercent(prize4),
        },
      ],
      testID: "deck-analysis-pokemon-odds",
    })
  }

  return {
    game: "pokemon",
    detailed,
    missing,
    ...(totalCards < 60 ? { incomplete: { count: totalCards, size: 60 } } : {}),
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
        { label: translate("decks:analysis.mulligan"), value: formatPercent(mulliganChance) },
        { label: translate("decks:analysis.pokemon.supporters"), value: supporters },
      ],
    },
    blocks,
  }
}

const YGO_LEVEL_BUCKETS = [1, 2, 3, 4, 5, 6, 7, 8] as const

export function classifyYgoCard(info: FocusedCardDetails, facets: FacetMap) {
  const frame = (facets.get("frameType") ?? "").toLowerCase()
  const type = (info.typeLine ?? "").toLowerCase()
  if (frame === "spell" || /\bspell\b/.test(type)) return { kind: "spell" as const, isTuner: false }
  if (frame === "trap" || /\btrap\b/.test(type)) return { kind: "trap" as const, isTuner: false }
  const extraKind =
    frame.includes("fusion") || /\bfusion\b/.test(type)
      ? "fusion"
      : frame.includes("synchro") || /\bsynchro\b/.test(type)
        ? "synchro"
        : frame.includes("xyz") || /\bxyz\b/.test(type)
          ? "xyz"
          : frame.includes("link") || /\blink\b/.test(type)
            ? "link"
            : undefined
  const isTuner = /\btuner\b/.test(type)
  const isNormal = frame === "normal" || (/\bnormal\b/.test(type) && !/\beffect\b/.test(type))
  return {
    kind: "monster" as const,
    extraKind,
    isTuner,
    isNormal,
    level: numericFacet(facets, "level"),
    archetype: facets.get("archetype"),
  }
}

function analyzeYgoReport({
  cards,
  format,
  details,
}: {
  cards: readonly DeckCard[]
  format: string
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const mainCards = cards.filter((card) => cardSection(card) === "main")
  const extraCards = cards.filter((card) => cardSection(card) === "extra")
  const mainTotal = mainCards.reduce((sum, card) => sum + card.quantity, 0)
  const extraTotal = extraCards.reduce((sum, card) => sum + card.quantity, 0)

  let detailed = 0
  let missing = 0
  let monsters = 0
  let normalMonsters = 0
  let effectMonsters = 0
  let tuners = 0
  let spells = 0
  let traps = 0
  let fusion = 0
  let synchro = 0
  let xyz = 0
  let link = 0
  const tunerLevels = new Map<number, number>()
  const nonTunerLevels = new Map<number, number>()
  const archetypes = new Map<string, number>()

  for (const card of mainCards) {
    const info = details(card)
    if (!info?.typeLine) {
      missing += card.quantity
      continue
    }
    detailed += card.quantity
    const facets = parseCardFacets(info.facets)
    const parsed = classifyYgoCard(info, facets)
    const arch = facets.get("archetype")
    if (arch) archetypes.set(arch, (archetypes.get(arch) ?? 0) + card.quantity)
    if (parsed.kind === "spell") {
      spells += card.quantity
    } else if (parsed.kind === "trap") {
      traps += card.quantity
    } else {
      monsters += card.quantity
      if (parsed.isTuner) tuners += card.quantity
      else if (parsed.isNormal) normalMonsters += card.quantity
      else effectMonsters += card.quantity
      if (parsed.level !== undefined && parsed.level >= 1) {
        const bucket = Math.min(Math.floor(parsed.level), 8)
        const target = parsed.isTuner ? tunerLevels : nonTunerLevels
        target.set(bucket, (target.get(bucket) ?? 0) + card.quantity)
      }
    }
  }

  for (const card of extraCards) {
    const info = details(card)
    if (!info?.typeLine) continue
    const parsed = classifyYgoCard(info, parseCardFacets(info.facets))
    if (parsed.kind === "monster") {
      if (parsed.extraKind === "fusion") fusion += card.quantity
      else if (parsed.extraKind === "synchro") synchro += card.quantity
      else if (parsed.extraKind === "xyz") xyz += card.quantity
      else if (parsed.extraKind === "link") link += card.quantity
    }
  }

  const levelBuckets = YGO_LEVEL_BUCKETS.map((level) => ({
    label:
      level === 8
        ? translate("decks:analysis.ygo.levelOrMore", { level })
        : translate("decks:analysis.ygo.levelLabel", { level }),
    segments: [
      { count: tunerLevels.get(level) ?? 0, tone: "blue" as const },
      { count: nonTunerLevels.get(level) ?? 0, tone: "amber" as const },
    ],
  }))

  const blocks: DeckAnalysisBlock[] = []
  if (monsters > 0) {
    blocks.push({
      kind: "curve",
      title: translate("decks:analysis.ygo.monsterLevels"),
      meta: translate("decks:analysis.ygo.monstersCount", { count: monsters }),
      legend: [
        { label: translate("decks:analysis.ygo.tunerLegend", { count: tuners }), tone: "blue" },
        {
          label: translate("decks:analysis.ygo.nonTunerLegend", { count: monsters - tuners }),
          tone: "amber",
        },
      ],
      buckets: levelBuckets,
      testID: "deck-analysis-ygo-levels",
    })
  }

  blocks.push({
    kind: "composition",
    title: translate("decks:analysis.ygo.typesTitle"),
    meta: joinParts([
      translate("decks:analysis.mainCount", { count: mainTotal }),
      extraTotal > 0 && translate("decks:analysis.ygo.extraCount", { count: extraTotal }),
    ]),
    items: [
      {
        label: translate("decks:analysis.ygo.monsters"),
        detail: joinParts([
          normalMonsters > 0 &&
            translate("decks:analysis.ygo.normalCount", { count: normalMonsters }),
          effectMonsters > 0 &&
            translate("decks:analysis.ygo.effectCount", { count: effectMonsters }),
          tuners > 0 && translate("decks:analysis.ygo.tunerCount", { count: tuners }),
        ]),
        count: monsters,
        tone: "amber",
      },
      {
        label: translate("decks:analysis.ygo.spells"),
        count: spells,
        tone: "green",
      },
      {
        label: translate("decks:analysis.ygo.traps"),
        count: traps,
        tone: "rose",
      },
      ...(extraTotal > 0
        ? [
            {
              label: translate("decks:analysis.ygo.extraDeck"),
              detail: joinParts([
                synchro > 0 && translate("decks:analysis.ygo.synchroCount", { count: synchro }),
                link > 0 && translate("decks:analysis.ygo.linkCount", { count: link }),
                fusion > 0 && translate("decks:analysis.ygo.fusionCount", { count: fusion }),
                xyz > 0 && translate("decks:analysis.ygo.xyzCount", { count: xyz }),
              ]),
              count: extraTotal,
              tone: "purple" as const,
            },
          ]
        : []),
    ],
    testID: "deck-analysis-ygo-types",
  })

  if (archetypes.size > 0 && mainTotal > 0) {
    const sorted = [...archetypes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
    const archSum = sorted.reduce((sum, [, count]) => sum + count, 0)
    const other = Math.max(0, mainTotal - archSum)
    blocks.push({
      kind: "lines",
      title: translate("decks:analysis.ygo.archetypes"),
      lines: [
        ...sorted.map(([name, count]) => ({
          label: name,
          value: translate("decks:analysis.ygo.archetypeValue", {
            count,
            share: count / mainTotal,
          }),
        })),
        ...(other > 0
          ? [
              {
                label: translate("decks:analysis.ygo.otherCards"),
                value: translate("decks:analysis.ygo.archetypeValue", {
                  count: other,
                  share: other / mainTotal,
                }),
              },
            ]
          : []),
      ],
    })
  }

  const sampleConfig = resolveSampleHandDefinition("ygo", format)?.sampleHand
  const openingSize = sampleConfig?.handSize ?? 5
  const hasGoingSecondDraw = Boolean(sampleConfig?.extraDraw)
  const secondSize = openingSize + 1
  const threeOfOpening =
    mainTotal >= openingSize && mainTotal >= 3 ? hypergeometric(mainTotal, 3, openingSize, 1) : 0
  const minOddsCards = hasGoingSecondDraw ? secondSize : openingSize
  if (mainTotal >= minOddsCards) {
    const copyTiers = [1, 2, 3, 6, 9, 12].filter((copies) => copies <= mainTotal)
    blocks.push({
      kind: "odds",
      title: hasGoingSecondDraw
        ? translate("decks:analysis.ygo.oddsTitle", { first: openingSize, second: secondSize })
        : translate("decks:analysis.ygo.oddsSingleTitle", { count: openingSize }),
      cells: copyTiers.map((copies) => ({
        label: translate("decks:analysis.ygo.copiesLabel", { copies }),
        value: hasGoingSecondDraw
          ? translate("decks:analysis.ygo.pairChance", {
              first: hypergeometric(mainTotal, copies, openingSize, 1),
              second: hypergeometric(mainTotal, copies, secondSize, 1),
            })
          : formatPercent(hypergeometric(mainTotal, copies, openingSize, 1)),
      })),
      testID: "deck-analysis-ygo-odds",
    })
  }

  const minMainSize = formatMinSize("ygo", format) ?? 40
  return {
    game: "ygo",
    detailed,
    missing,
    ...(mainTotal < minMainSize ? { incomplete: { count: mainTotal, size: minMainSize } } : {}),
    needsCommander: false,
    strip: {
      visual: {
        kind: "ratio",
        segments: [
          { count: monsters, tone: "amber" },
          { count: spells, tone: "green" },
          { count: traps, tone: "rose" },
        ],
      },
      stats: [
        { label: translate("decks:analysis.ygo.main"), value: mainTotal },
        {
          label: translate("decks:analysis.ygo.threeOfShort", { copies: 3 }),
          value: formatPercent(threeOfOpening),
        },
        { label: translate("decks:analysis.ygo.extra"), value: extraTotal },
      ],
    },
    blocks,
  }
}

const LORCANA_CURVE_MAX = 7

function analyzeLorcanaReport({
  cards,
  format,
  details,
}: {
  cards: readonly DeckCard[]
  format: string
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const mainCards = cards.filter((card) => cardSection(card) === "main")
  const totalCards = mainCards.reduce((sum, card) => sum + card.quantity, 0)
  let detailed = 0
  let missing = 0
  let inkable = 0
  let uninkable = 0
  let inkUnknown = 0
  let totalCost = 0
  let costed = 0
  let characters = 0
  let actions = 0
  let items = 0
  let locations = 0
  let highLore = 0
  let songs = 0
  let earlyPlays = 0
  const inkableCurve = Array.from({ length: LORCANA_CURVE_MAX }, () => 0)
  const uninkableCurve = Array.from({ length: LORCANA_CURVE_MAX }, () => 0)
  const unknownInkCurve = Array.from({ length: LORCANA_CURVE_MAX }, () => 0)
  const inks = new Map<string, number>()

  for (const card of mainCards) {
    const info = details(card)
    if (!info?.typeLine && !info?.facets) {
      missing += card.quantity
      continue
    }
    detailed += card.quantity
    const facets = parseCardFacets(info.facets)
    const rawInkwell = facets.get("inkwell")
    const inkStatus =
      rawInkwell === "true" ? "inkable" : rawInkwell === "false" ? "uninkable" : "unknown"
    if (inkStatus === "inkable") inkable += card.quantity
    else if (inkStatus === "uninkable") uninkable += card.quantity
    else inkUnknown += card.quantity

    const cost = numericFacet(facets, "cost")
    if (cost !== undefined) {
      totalCost += cost * card.quantity
      costed += card.quantity
      if (cost <= 2) earlyPlays += card.quantity
      const bucket = Math.max(0, Math.min(Math.floor(cost) - 1, LORCANA_CURVE_MAX - 1))
      if (inkStatus === "inkable") inkableCurve[bucket] += card.quantity
      else if (inkStatus === "uninkable") uninkableCurve[bucket] += card.quantity
      else unknownInkCurve[bucket] += card.quantity
    }

    const type = (info.typeLine ?? "").toLowerCase()
    if (type.includes("character")) characters += card.quantity
    else if (type.includes("location")) locations += card.quantity
    else if (type.includes("item")) items += card.quantity
    else actions += card.quantity

    if (/\bsong\b/i.test(facets.get("subtypes") ?? "") || /\bsong\b/i.test(info.typeLine ?? "")) {
      songs += card.quantity
    }
    const lore = numericFacet(facets, "lore")
    if (lore !== undefined && lore >= 2) highLore += card.quantity

    const color = facets.get("color")
    if (color) {
      for (const ink of color
        .split(/[,\-/]/)
        .map((part) => part.trim())
        .filter(Boolean)) {
        inks.set(ink, (inks.get(ink) ?? 0) + card.quantity)
      }
    }
  }

  const avgCost = costed > 0 ? totalCost / costed : 0
  const inkKnown = inkable + uninkable
  const inkComplete = inkUnknown === 0 && inkKnown > 0
  const uninkShare = inkKnown > 0 ? uninkable / inkKnown : 0
  const inkMeta = joinParts(
    [...inks.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([ink, count]) => `${ink} ${formatNumber(count)}`),
  )

  const blocks: DeckAnalysisBlock[] = [
    {
      kind: "curve",
      title: translate("decks:analysis.lorcana.curve"),
      meta: translate("decks:analysis.average", { value: decimal(avgCost, 2) }),
      legend: [
        {
          label: translate("decks:analysis.lorcana.inkableLegend", { count: inkable }),
          tone: "green",
        },
        {
          label: translate("decks:analysis.lorcana.uninkableLegend", { count: uninkable }),
          tone: "accent",
        },
      ],
      buckets: Array.from({ length: LORCANA_CURVE_MAX }, (_, index) => {
        const cost = index + 1
        return {
          label: cost === LORCANA_CURVE_MAX ? formatOrMore(cost) : formatNumber(cost),
          segments: [
            { count: inkableCurve[index] ?? 0, tone: "green" },
            { count: uninkableCurve[index] ?? 0, tone: "accent" },
            ...(unknownInkCurve[index]
              ? [{ count: unknownInkCurve[index], tone: "neutral" as const }]
              : []),
          ],
        }
      }),
      testID: "deck-analysis-lorcana-curve",
    },
    {
      kind: "composition",
      title: translate("decks:analysis.lorcana.typesTitle"),
      meta: inkMeta || undefined,
      items: [
        { label: translate("decks:analysis.lorcana.character"), count: characters, tone: "purple" },
        { label: translate("decks:analysis.lorcana.action"), count: actions, tone: "blue" },
        { label: translate("decks:analysis.lorcana.item"), count: items, tone: "amber" },
        ...(locations > 0
          ? [
              {
                label: translate("decks:analysis.lorcana.location"),
                count: locations,
                tone: "green" as const,
              },
            ]
          : []),
      ],
    },
    {
      kind: "lines",
      title: translate("decks:analysis.lorcana.profile"),
      lines: [
        ...(inkKnown > 0
          ? [
              {
                label: translate("decks:analysis.lorcana.inkableRatio"),
                value: translate("decks:analysis.lorcana.inkableRatioValue", {
                  inkable,
                  uninkable,
                  share: uninkShare,
                }),
                tone: (uninkShare > 0.25 ? "warn" : "good") as "warn" | "good",
              },
            ]
          : []),
        ...(inkUnknown > 0
          ? [
              {
                label: translate("decks:analysis.lorcana.inkwellUnknown", { count: inkUnknown }),
                value: "",
              },
            ]
          : []),
        {
          label: translate("decks:analysis.lorcana.highLore", { lore: 2 }),
          value: formatNumber(highLore),
        },
        ...(songs > 0
          ? [{ label: translate("decks:analysis.lorcana.songs"), value: formatNumber(songs) }]
          : []),
      ],
    },
  ]

  if (totalCards >= 7) {
    blocks.push({
      kind: "odds",
      title: translate("decks:analysis.lorcana.oddsTitle"),
      cells: [
        {
          label: translate("decks:analysis.lorcana.earlyPlay", { cost: 2 }),
          value: formatPercent(hypergeometric(totalCards, earlyPlays, 7, 1)),
        },
        ...(inkComplete
          ? [
              {
                label: translate("decks:analysis.lorcana.minInkables", { count: 4 }),
                value: formatPercent(hypergeometric(totalCards, inkable, 7, 4)),
              },
              {
                label: translate("decks:analysis.lorcana.turnInk", { turn: 3 }),
                value: formatPercent(hypergeometric(totalCards, inkable, 9, 3)),
              },
              {
                label: translate("decks:analysis.lorcana.turnInk", { turn: 5 }),
                value: formatPercent(hypergeometric(totalCards, inkable, 11, 5)),
              },
              {
                label: translate("decks:analysis.lorcana.lowUninkable", { count: 1 }),
                value: formatPercent(hypergeometric(totalCards, uninkable, 7, 0, 1)),
              },
            ]
          : []),
      ],
      testID: "deck-analysis-lorcana-odds",
    })
  }

  const minSize = formatMinSize("lorcana", format) ?? 60
  return {
    game: "lorcana",
    detailed,
    missing,
    ...(totalCards < minSize ? { incomplete: { count: totalCards, size: minSize } } : {}),
    needsCommander: false,
    strip: {
      visual: {
        kind: "bars",
        bars: Array.from({ length: LORCANA_CURVE_MAX }, (_, index) => ({
          segments: [
            { count: inkableCurve[index] ?? 0, tone: "green" },
            { count: uninkableCurve[index] ?? 0, tone: "accent" },
            ...(unknownInkCurve[index]
              ? [{ count: unknownInkCurve[index], tone: "neutral" as const }]
              : []),
          ],
        })),
      },
      stats: [
        { label: translate("decks:build.average"), value: decimal(avgCost, 1) },
        {
          label: translate("decks:analysis.lorcana.uninkable"),
          value: inkComplete ? uninkable : undefined,
        },
        { label: translate("decks:analysis.lorcana.characters"), value: characters },
      ],
    },
    blocks,
  }
}

const FAB_COST_BUCKETS = 4

export function fabHeroIntellect(
  cards: readonly DeckCard[],
  details: (card: DeckCard) => FocusedCardDetails | undefined,
) {
  const hero = cards.find((card) => cardSection(card) === "hero")
  const info = hero && details(hero)
  const intellect = info ? numericFacet(parseCardFacets(info.facets), "intelligence") : undefined
  return intellect !== undefined && intellect >= 1 && intellect <= 8 ? intellect : 4
}

function analyzeFabReport({
  cards,
  format,
  details,
}: {
  cards: readonly DeckCard[]
  format: string
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const mainCards = cards.filter((card) => cardSection(card) === "main")
  const totalCards = mainCards.reduce((sum, card) => sum + card.quantity, 0)
  const intellect = fabHeroIntellect(cards, details)

  let detailed = 0
  let missing = 0
  let red = 0
  let yellow = 0
  let blue = 0
  let totalPitch = 0
  let pitched = 0
  let totalCost = 0
  let costed = 0
  let totalBlock = 0
  let block3Plus = 0
  let block2 = 0
  let blockLow = 0

  const redCurve = Array.from({ length: FAB_COST_BUCKETS }, () => 0)
  const yellowCurve = Array.from({ length: FAB_COST_BUCKETS }, () => 0)
  const blueCurve = Array.from({ length: FAB_COST_BUCKETS }, () => 0)

  for (const card of mainCards) {
    const info = details(card)
    if (!info?.typeLine && !info?.facets) {
      missing += card.quantity
      continue
    }
    detailed += card.quantity
    const facets = parseCardFacets(info.facets)
    const pitch = numericFacet(facets, "pitch")
    const cost = numericFacet(facets, "cost")
    const defense = numericFacet(facets, "defense")

    if (pitch === 1) red += card.quantity
    else if (pitch === 2) yellow += card.quantity
    else if (pitch === 3) blue += card.quantity
    if (pitch !== undefined) {
      totalPitch += pitch * card.quantity
      pitched += card.quantity
    }

    if (cost !== undefined) {
      totalCost += cost * card.quantity
      costed += card.quantity
      const bucket = Math.max(0, Math.min(Math.floor(cost), FAB_COST_BUCKETS - 1))
      if (pitch === 3) blueCurve[bucket] += card.quantity
      else if (pitch === 2) yellowCurve[bucket] += card.quantity
      else redCurve[bucket] += card.quantity
    }

    if (defense !== undefined && defense >= 3) {
      block3Plus += card.quantity
      totalBlock += defense * card.quantity
    } else if (defense === 2) {
      block2 += card.quantity
      totalBlock += defense * card.quantity
    } else {
      blockLow += card.quantity
      if (defense !== undefined && defense > 0) totalBlock += defense * card.quantity
    }
  }

  const avgPitch = pitched > 0 ? totalPitch / pitched : 0
  const avgCost = costed > 0 ? totalCost / costed : 0
  const avgBlock = detailed > 0 ? totalBlock / detailed : 0

  const blocks: DeckAnalysisBlock[] = [
    {
      kind: "curve",
      title: translate("decks:analysis.fab.curve"),
      meta: translate("decks:analysis.average", { value: decimal(avgCost, 2) }),
      legend: [
        { label: translate("decks:analysis.fab.pitchRed", { count: red }), tone: "red" },
        { label: translate("decks:analysis.fab.pitchYellow", { count: yellow }), tone: "amber" },
        { label: translate("decks:analysis.fab.pitchBlue", { count: blue }), tone: "blue" },
      ],
      buckets: Array.from({ length: FAB_COST_BUCKETS }, (_, index) => ({
        label: index === FAB_COST_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments: [
          { count: redCurve[index] ?? 0, tone: "red" },
          { count: yellowCurve[index] ?? 0, tone: "amber" },
          { count: blueCurve[index] ?? 0, tone: "blue" },
        ],
      })),
      testID: "deck-analysis-fab-curve",
    },
    {
      kind: "composition",
      title: translate("decks:analysis.fab.defenseTitle"),
      meta: translate("decks:analysis.fab.avgBlock", { value: decimal(avgBlock, 2) }),
      items: [
        {
          label: translate("decks:analysis.fab.blockThreePlus", { value: 3 }),
          count: block3Plus,
          tone: "green",
        },
        {
          label: translate("decks:analysis.fab.blockTwo", { value: 2 }),
          count: block2,
          tone: "amber",
        },
        {
          label: translate("decks:analysis.fab.blockLow", { value: 1 }),
          count: blockLow,
          tone: "red",
        },
      ],
    },
    {
      kind: "lines",
      title: translate("decks:analysis.fab.balanceTitle"),
      lines: [
        {
          label: translate("decks:analysis.fab.pitchSplit"),
          value: `${formatNumber(red)} / ${formatNumber(yellow)} / ${formatNumber(blue)}`,
        },
        {
          label: translate("decks:analysis.fab.avgPitchCost"),
          value: `${decimal(avgPitch, 2)} / ${decimal(avgCost, 2)}`,
          tone: avgPitch >= avgCost ? "good" : "warn",
        },
      ],
    },
  ]

  if (totalCards >= intellect) {
    blocks.push({
      kind: "odds",
      title: translate("decks:analysis.fab.oddsTitle", { cards: intellect }),
      cells: [
        {
          label: translate("decks:analysis.fab.minBlue", { count: 1 }),
          value: formatPercent(hypergeometric(totalCards, blue, intellect, 1)),
        },
        {
          label: translate("decks:analysis.fab.minBlue", { count: 2 }),
          value: formatPercent(hypergeometric(totalCards, blue, intellect, 2)),
        },
        {
          label: translate("decks:analysis.fab.allRed"),
          value: formatPercent(hypergeometric(totalCards, red, intellect, intellect, intellect)),
        },
        {
          label: translate("decks:analysis.fab.minBlockThree", { count: 2, value: 3 }),
          value: formatPercent(hypergeometric(totalCards, block3Plus, intellect, 2)),
        },
      ],
      testID: "deck-analysis-fab-odds",
    })
  }

  const minSize = formatMinSize("fab", format) ?? 60
  return {
    game: "fab",
    detailed,
    missing,
    ...(totalCards < minSize ? { incomplete: { count: totalCards, size: minSize } } : {}),
    needsCommander: false,
    strip: {
      visual: {
        kind: "ratio",
        segments: [
          { count: red, tone: "red" },
          { count: yellow, tone: "amber" },
          { count: blue, tone: "blue" },
        ],
      },
      stats: [
        { label: translate("decks:analysis.fab.pitch"), value: decimal(avgPitch, 2) },
        { label: translate("decks:analysis.fab.cost"), value: decimal(avgCost, 2) },
        { label: translate("decks:analysis.fab.block"), value: decimal(avgBlock, 2) },
      ],
    },
    blocks,
  }
}

const ONEPIECE_CURVE_BUCKETS = 9

export function onePieceLeaderLife(
  cards: readonly DeckCard[],
  details: (card: DeckCard) => FocusedCardDetails | undefined,
) {
  const leader = cards.find((card) => cardSection(card) === "leader")
  const info = leader && details(leader)
  const life = info ? numericFacet(parseCardFacets(info.facets), "life") : undefined
  return life !== undefined && life >= 1 && life <= 10 ? life : 5
}

function analyzeOnePieceReport({
  cards,
  format,
  details,
}: {
  cards: readonly DeckCard[]
  format: string
  details: (card: DeckCard) => FocusedCardDetails | undefined
}): DeckAnalysisReport {
  const mainCards = cards.filter((card) => cardSection(card) === "main")
  const totalCards = mainCards.reduce((sum, card) => sum + card.quantity, 0)
  let detailed = 0
  let missing = 0
  let totalCost = 0
  let costed = 0
  let twoK = 0
  let oneK = 0
  let noCounter = 0
  let characters = 0
  let events = 0
  let stages = 0
  let blockers = 0
  let triggers = 0
  let earlyPlays = 0

  const counterCurve = Array.from({ length: ONEPIECE_CURVE_BUCKETS }, () => 0)
  const noCounterCurve = Array.from({ length: ONEPIECE_CURVE_BUCKETS }, () => 0)

  for (const card of mainCards) {
    const info = details(card)
    if (!info?.typeLine && !info?.facets) {
      missing += card.quantity
      continue
    }
    detailed += card.quantity
    const facets = parseCardFacets(info.facets)
    const counter = numericFacet(facets, "counter") ?? 0
    if (counter >= 2000) twoK += card.quantity
    else if (counter >= 1000) oneK += card.quantity
    else noCounter += card.quantity

    const cost = numericFacet(facets, "cost")
    if (cost !== undefined) {
      totalCost += cost * card.quantity
      costed += card.quantity
      if (cost <= 2) earlyPlays += card.quantity
      const bucket = Math.max(0, Math.min(Math.floor(cost), ONEPIECE_CURVE_BUCKETS - 1))
      if (counter > 0) counterCurve[bucket] += card.quantity
      else noCounterCurve[bucket] += card.quantity
    }

    const type = (info.typeLine ?? "").toLowerCase()
    if (type.startsWith("event")) events += card.quantity
    else if (type.startsWith("stage")) stages += card.quantity
    else characters += card.quantity

    const keywords = (facets.get("keywords") ?? info.keywords ?? "").toLowerCase()
    if (keywords.includes("blocker")) blockers += card.quantity
    if (keywords.includes("trigger")) triggers += card.quantity
  }

  const avgCost = costed > 0 ? totalCost / costed : 0
  const withCounter = twoK + oneK

  const blocks: DeckAnalysisBlock[] = [
    {
      kind: "curve",
      title: translate("decks:analysis.onepiece.curve"),
      meta: translate("decks:analysis.average", { value: decimal(avgCost, 2) }),
      legend: [
        {
          label: translate("decks:analysis.onepiece.withCounterLegend", { count: withCounter }),
          tone: "green",
        },
        {
          label: translate("decks:analysis.onepiece.noCounterLegend", { count: noCounter }),
          tone: "accent",
        },
      ],
      buckets: Array.from({ length: ONEPIECE_CURVE_BUCKETS }, (_, index) => ({
        label: index === ONEPIECE_CURVE_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments: [
          { count: counterCurve[index] ?? 0, tone: "green" },
          { count: noCounterCurve[index] ?? 0, tone: "accent" },
        ],
      })),
      testID: "deck-analysis-onepiece-curve",
    },
    {
      kind: "composition",
      title: translate("decks:analysis.onepiece.counterTitle"),
      meta: translate("decks:analysis.mainCount", { count: totalCards }),
      items: [
        {
          label: translate("decks:analysis.onepiece.counterPlus", { value: 2000 }),
          count: twoK,
          tone: "green",
        },
        {
          label: translate("decks:analysis.onepiece.counterPlus", { value: 1000 }),
          count: oneK,
          tone: "blue",
        },
        {
          label: translate("decks:analysis.onepiece.noCounter"),
          count: noCounter,
          tone: "accent",
        },
      ],
    },
    {
      kind: "lines",
      title: translate("decks:analysis.onepiece.profileTitle"),
      lines: [
        {
          label: translate("decks:analysis.onepiece.typeSplit"),
          value: `${formatNumber(characters)} / ${formatNumber(events)} / ${formatNumber(stages)}`,
        },
        {
          label: translate("decks:analysis.onepiece.blockers"),
          value: formatNumber(blockers),
        },
        {
          label: translate("decks:analysis.onepiece.triggers"),
          value: formatNumber(triggers),
        },
      ],
    },
  ]

  if (totalCards >= 5) {
    blocks.push({
      kind: "odds",
      title: translate("decks:analysis.onepiece.oddsTitle", { cards: 5 }),
      cells: [
        {
          label: translate("decks:analysis.onepiece.minTwoK", { count: 1, value: 2000 }),
          value: formatPercent(hypergeometric(totalCards, twoK, 5, 1)),
        },
        {
          label: translate("decks:analysis.onepiece.lowNoCounter", { count: 1 }),
          value: formatPercent(hypergeometric(totalCards, noCounter, 5, 0, 1)),
        },
        {
          label: translate("decks:analysis.onepiece.earlyPlay", { cost: 2 }),
          value: formatPercent(hypergeometric(totalCards, earlyPlays, 5, 1)),
        },
        {
          label: translate("decks:analysis.onepiece.copiesInHand", { copies: 4, cards: 5 }),
          value: formatPercent(hypergeometric(totalCards, 4, 5, 1)),
        },
      ],
      testID: "deck-analysis-onepiece-odds",
    })
  }

  const minSize = formatMinSize("onepiece", format) ?? 50
  return {
    game: "onepiece",
    detailed,
    missing,
    ...(totalCards < minSize ? { incomplete: { count: totalCards, size: minSize } } : {}),
    needsCommander: false,
    strip: {
      visual: {
        kind: "bars",
        bars: Array.from({ length: ONEPIECE_CURVE_BUCKETS }, (_, index) => ({
          segments: [
            { count: counterCurve[index] ?? 0, tone: "green" },
            { count: noCounterCurve[index] ?? 0, tone: "accent" },
          ],
        })),
      },
      stats: [
        { label: translate("decks:build.average"), value: decimal(avgCost, 1) },
        {
          label: translate("decks:analysis.onepiece.twoKCounter", { value: 2000 }),
          value: twoK,
        },
        { label: translate("decks:analysis.onepiece.noCounter"), value: noCounter },
      ],
    },
    blocks,
  }
}

type AnalyzerInput = {
  format: string
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
}

const SYSTEM_ANALYZERS = {
  mtg: analyzeMagicReport,
  pokemon: analyzePokemonReport,
  ygo: analyzeYgoReport,
  lorcana: analyzeLorcanaReport,
  fab: analyzeFabReport,
  onepiece: analyzeOnePieceReport,
} satisfies Record<DeckAnalysisModel, (input: AnalyzerInput) => DeckAnalysisReport>

export function analyzeSystemDeck({
  game,
  format,
  cards,
  details,
}: AnalyzerInput & { game: string }): DeckAnalysisReport | undefined {
  const config = systemDefinition(game)?.deckAnalysis
  if (!config) return undefined
  return { ...SYSTEM_ANALYZERS[config.model]({ format, cards, details }), format }
}
