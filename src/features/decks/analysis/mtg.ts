import { formatNumber, formatOrMore, formatPercent } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import {
  analyzeDeck,
  CURVE_BUCKETS,
  KEEPABLE_LANDS,
  OPENING_HAND,
  type MagicCardType,
  type ManaColor,
} from "../deckAnalysis"
import { cardSection } from "../deckCards"
import { cardCountLabel } from "../deckCopy"
import {
  decimal,
  stackedBars,
  type AnalysisLine,
  type AnalysisTone,
  type AnalyzerInput,
  type DeckAnalysisBlock,
  type DeckAnalysisReport,
} from "./types"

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

export function analyzeMagicReport({ cards, format, details }: AnalyzerInput): DeckAnalysisReport {
  const analysis = analyzeDeck({ cards, format, details })
  const creaturesTotal = analysis.creatureCurve.reduce((sum, count) => sum + count, 0)
  const nonCreaturesTotal = analysis.nonCreatureCurve.reduce((sum, count) => sum + count, 0)
  const typeTotal = analysis.cardTypes.reduce((sum, item) => sum + item.count, 0)
  const hasCommander = cards.some((card) => cardSection(card) === "commander" && card.quantity > 0)
  const curveBars = stackedBars(CURVE_BUCKETS, [
    { counts: analysis.creatureCurve, tone: "accent" },
    { counts: analysis.nonCreatureCurve, tone: "blue" },
  ])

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
      buckets: curveBars.map(({ segments }, index) => ({
        label: index === CURVE_BUCKETS - 1 ? formatOrMore(index) : formatNumber(index),
        segments,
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
      visual: { kind: "bars", bars: curveBars },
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
