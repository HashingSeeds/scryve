import { analyzeFabReport, fabHeroIntellect } from "./fab"
import { analyzeLorcanaReport } from "./lorcana"
import { analyzeMagicReport } from "./mtg"
import { analyzeOnePieceReport, onePieceLeaderLife } from "./onepiece"
import { analyzePokemonReport, classifyPokemonCard } from "./pokemon"
import type { AnalyzerInput, DeckAnalysisReport } from "./types"
import { analyzeYgoReport, classifyYgoCard } from "./ygo"
import { systemDefinition, type DeckAnalysisModel } from "../../../../convex/lib/systems"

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

export {
  analysisToneColor,
  parseCardFacets,
  resolveOpeningRule,
  type AnalysisCompositionBlock,
  type AnalysisCurveBlock,
  type AnalysisLine,
  type AnalysisLinesBlock,
  type AnalysisOddsBlock,
  type AnalysisTableBlock,
  type AnalysisTone,
  type BarSegment,
  type DeckAnalysisBlock,
  type DeckAnalysisReport,
  type StripVisual,
} from "./types"
export { classifyPokemonCard, classifyYgoCard, fabHeroIntellect, onePieceLeaderLife }
