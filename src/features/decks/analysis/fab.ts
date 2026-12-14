import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatNumber, formatOrMore, formatPercent } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { hypergeometric } from "../deckAnalysis"
import { cardSection, type DeckCard } from "../deckCards"
import {
  decimal,
  formatMinSize,
  incompleteDeck,
  mainSectionCards,
  makeBuckets,
  numericFacet,
  parseCardFacets,
  stackedBars,
  sumQuantities,
  type AnalyzerInput,
  type DeckAnalysisBlock,
  type DeckAnalysisReport,
} from "./types"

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

export function analyzeFabReport({ cards, format, details }: AnalyzerInput): DeckAnalysisReport {
  const mainCards = mainSectionCards(cards)
  const totalCards = sumQuantities(mainCards)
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

  const redCurve = makeBuckets(FAB_COST_BUCKETS)
  const yellowCurve = makeBuckets(FAB_COST_BUCKETS)
  const blueCurve = makeBuckets(FAB_COST_BUCKETS)
  const noPitchCurve = makeBuckets(FAB_COST_BUCKETS)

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
      else if (pitch === 1) redCurve[bucket] += card.quantity
      else noPitchCurve[bucket] += card.quantity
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
  const curveBars = stackedBars(FAB_COST_BUCKETS, [
    { counts: redCurve, tone: "red" },
    { counts: yellowCurve, tone: "amber" },
    { counts: blueCurve, tone: "blue" },
    { counts: noPitchCurve, tone: "neutral", omitZero: true },
  ])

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
      buckets: curveBars.map(({ segments }, index) => ({
        label: index === FAB_COST_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments,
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

  return {
    game: "fab",
    detailed,
    missing,
    ...incompleteDeck(totalCards, formatMinSize("fab", format) ?? 60),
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
