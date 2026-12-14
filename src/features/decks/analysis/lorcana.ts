import { formatNumber, formatOrMore, formatPercent, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { hypergeometric } from "../deckAnalysis"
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

const LORCANA_CURVE_MAX = 7

export function analyzeLorcanaReport({
  cards,
  format,
  details,
}: AnalyzerInput): DeckAnalysisReport {
  const mainCards = mainSectionCards(cards)
  const totalCards = sumQuantities(mainCards)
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
  const inkableCurve = makeBuckets(LORCANA_CURVE_MAX)
  const uninkableCurve = makeBuckets(LORCANA_CURVE_MAX)
  const unknownInkCurve = makeBuckets(LORCANA_CURVE_MAX)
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
    const isCharacter = type.includes("character")
    if (isCharacter) characters += card.quantity
    else if (type.includes("location")) locations += card.quantity
    else if (type.includes("item")) items += card.quantity
    else actions += card.quantity

    if (/\bsong\b/i.test(facets.get("subtypes") ?? "") || /\bsong\b/i.test(info.typeLine ?? "")) {
      songs += card.quantity
    }
    const lore = numericFacet(facets, "lore")
    if (isCharacter && lore !== undefined && lore >= 2) highLore += card.quantity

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
  const inkComplete = missing === 0 && inkUnknown === 0 && inkKnown > 0
  const uninkShare = inkKnown > 0 ? uninkable / inkKnown : 0
  const inkMeta = joinParts(
    [...inks.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([ink, count]) => `${ink} ${formatNumber(count)}`),
  )
  const curveBars = stackedBars(LORCANA_CURVE_MAX, [
    { counts: inkableCurve, tone: "green" },
    { counts: uninkableCurve, tone: "accent" },
    { counts: unknownInkCurve, tone: "neutral", omitZero: true },
  ])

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
      buckets: curveBars.map(({ segments }, index) => {
        const cost = index + 1
        return {
          label: cost === LORCANA_CURVE_MAX ? formatOrMore(cost) : formatNumber(cost),
          segments,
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

  return {
    game: "lorcana",
    detailed,
    missing,
    ...incompleteDeck(totalCards, formatMinSize("lorcana", format) ?? 60),
    needsCommander: false,
    strip: {
      visual: { kind: "bars", bars: curveBars },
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
