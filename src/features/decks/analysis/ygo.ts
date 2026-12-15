import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatPercent, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { hypergeometric } from "../deckAnalysis"
import { cardSection } from "../deckCards"
import {
  formatMinSize,
  incompleteDeck,
  mainSectionCards,
  numericFacet,
  parseCardFacets,
  resolveOpeningRule,
  sumQuantities,
  type AnalyzerInput,
  type DeckAnalysisBlock,
  type DeckAnalysisReport,
  type FacetMap,
} from "./types"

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

export function analyzeYgoReport({ cards, format, details }: AnalyzerInput): DeckAnalysisReport {
  const mainCards = mainSectionCards(cards)
  const extraCards = cards.filter((card) => cardSection(card) === "extra")
  const mainTotal = sumQuantities(mainCards)
  const extraTotal = sumQuantities(extraCards)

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
      buckets: YGO_LEVEL_BUCKETS.map((level) => ({
        label:
          level === 8
            ? translate("decks:analysis.ygo.levelOrMore", { level })
            : translate("decks:analysis.ygo.levelLabel", { level }),
        segments: [
          { count: tunerLevels.get(level) ?? 0, tone: "blue" },
          { count: nonTunerLevels.get(level) ?? 0, tone: "amber" },
        ],
      })),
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
      { label: translate("decks:analysis.ygo.spells"), count: spells, tone: "green" },
      { label: translate("decks:analysis.ygo.traps"), count: traps, tone: "rose" },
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

  const opening = resolveOpeningRule("ygo", format)?.opening
  const openingSize = opening?.handSize ?? 5
  const hasGoingSecondDraw = Boolean(opening?.extraDraw)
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

  return {
    game: "ygo",
    detailed,
    missing,
    ...incompleteDeck(mainTotal, formatMinSize("ygo", format) ?? 40),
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
          value:
            mainTotal >= openingSize && mainTotal >= 3 ? formatPercent(threeOfOpening) : undefined,
        },
        { label: translate("decks:analysis.ygo.extra"), value: extraTotal },
      ],
    },
    blocks,
  }
}
