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

export function analyzeOnePieceReport({
  cards,
  format,
  details,
}: AnalyzerInput): DeckAnalysisReport {
  const mainCards = mainSectionCards(cards)
  const totalCards = sumQuantities(mainCards)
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

  const counterCurve = makeBuckets(ONEPIECE_CURVE_BUCKETS)
  const noCounterCurve = makeBuckets(ONEPIECE_CURVE_BUCKETS)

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
  const curveBars = stackedBars(ONEPIECE_CURVE_BUCKETS, [
    { counts: counterCurve, tone: "green" },
    { counts: noCounterCurve, tone: "accent" },
  ])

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
      buckets: curveBars.map(({ segments }, index) => ({
        label: index === ONEPIECE_CURVE_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments,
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

  return {
    game: "onepiece",
    detailed,
    missing,
    ...incompleteDeck(totalCards, formatMinSize("onepiece", format) ?? 50),
    needsCommander: false,
    strip: {
      visual: { kind: "bars", bars: curveBars },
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
