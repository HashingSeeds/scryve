import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { formatNumber } from "@/i18n/format"
import type { Theme } from "@/theme/types"

import {
  formatDefinition,
  systemDefinition,
  type DeckAnalysisModel,
  type OpeningHandRule,
} from "../../../../convex/lib/systems"
import { cardSection, type DeckCard } from "../deckCards"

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

const LIGHT_TONES: Record<AnalysisTone, string> = {
  accent: "#C76542",
  blue: "#5AA7E0",
  purple: "#7B68B8",
  green: "#39755C",
  amber: "#D69A32",
  red: "#C84B31",
  rose: "#B55D8A",
  neutral: "#978F8A",
  W: "#D9C98C",
  U: "#5AA7E0",
  B: "#9C8C99",
  R: "#E2624B",
  G: "#4FB477",
}

const DARK_TONES: Record<AnalysisTone, string> = {
  accent: "#E8C1B4",
  blue: "#72B8EB",
  purple: "#A592E0",
  green: "#55C894",
  amber: "#E8B95B",
  red: "#E5736F",
  rose: "#D98CB9",
  neutral: "#78706C",
  W: "#D9C98C",
  U: "#5AA7E0",
  B: "#9C8C99",
  R: "#E2624B",
  G: "#4FB477",
}

export function analysisToneColor(theme: Theme, tone: AnalysisTone) {
  return theme.isDark ? DARK_TONES[tone] : LIGHT_TONES[tone]
}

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

export type AnalyzerInput = {
  format: string
  cards: readonly DeckCard[]
  details: (card: DeckCard) => FocusedCardDetails | undefined
}

export type FacetMap = ReadonlyMap<string, string>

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

export function numericFacet(facets: FacetMap, key: string): number | undefined {
  const raw = facets.get(key)
  if (raw === undefined || raw.trim() === "") return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

export function decimal(value: number, digits = 2) {
  return formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function mainSectionCards(cards: readonly DeckCard[]) {
  return cards.filter((card) => cardSection(card) === "main")
}

export function sumQuantities(cards: readonly DeckCard[]) {
  return cards.reduce((sum, card) => sum + card.quantity, 0)
}

export function makeBuckets(length: number) {
  return Array.from({ length }, () => 0)
}

export function stackedBars(
  length: number,
  series: readonly { counts: readonly number[]; tone: AnalysisTone; omitZero?: boolean }[],
) {
  return Array.from({ length }, (_, index) => ({
    segments: series.flatMap(({ counts, tone, omitZero }) => {
      const count = counts[index] ?? 0
      return omitZero && count === 0 ? [] : [{ count, tone }]
    }),
  }))
}

export function resolveOpeningRule(
  game: string,
  format?: string,
): { model: DeckAnalysisModel; opening: OpeningHandRule } | undefined {
  const config = systemDefinition(game)?.deckAnalysis
  if (!config) return undefined
  const override = format ? config.formatOpening?.[format] : undefined
  return {
    model: config.model,
    opening: override ? { ...config.opening, ...override } : config.opening,
  }
}

export function formatMinSize(game: string, format: string): number | undefined {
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

export function incompleteDeck(count: number, size: number) {
  return count < size ? { incomplete: { count, size } } : {}
}
