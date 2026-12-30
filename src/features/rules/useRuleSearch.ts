import { useEffect, useMemo, useState } from "react"

import {
  openedScreen,
  ruleReferences,
  searchRules,
  type ComprehensiveRules,
  type RuleSearchResult,
} from "./comprehensiveRules"
import type { TextRules } from "./gameRules"
import {
  NEAREST_STATEMENTS,
  rankByMeaning,
  rulesByHash,
  searchesByMeaning,
  type RulesByHash,
} from "./ruleMeaning"
import { openedRules, rulesSearchUris, useInstalledRulesSearch } from "./rulesSearchDownload"
import { ruleTokens } from "./ruleTokens"
import { runInSlices } from "./slices"
import type { RulesSearchManifest } from "../../../convex/lib/rulesSearchFiles"
import { ruleEncoder } from "../../../modules/rule-encoder"

const TYPING_PAUSE_MS = 200

const hashed = new WeakMap<ComprehensiveRules, Promise<RulesByHash>>()

function prepareRules(rules: ComprehensiveRules) {
  const existing = hashed.get(rules)
  if (existing) return existing
  const created = runInSlices(rulesByHash(rules))
  hashed.set(rules, created)
  return created
}

function openedBy(source: TextRules, result: RuleSearchResult) {
  if (result.kind === "rule") return openedScreen(result.rule.id)
  const cited =
    result.entry.ruleId ??
    ruleReferences(result.entry.text, source.references).find((part) => typeof part !== "string")
      ?.id
  return cited && openedScreen(cited)
}

type Ranked = {
  rules: ComprehensiveRules
  query: string
  installed: RulesSearchManifest
  results: RuleSearchResult[]
}

export function useRuleSearch(
  game: string | undefined,
  source: TextRules | undefined,
  rules: ComprehensiveRules | undefined,
  query: string,
) {
  const byWords = useMemo(
    () => (rules && query.trim() ? searchRules(rules, query) : []),
    [query, rules],
  )
  const [ranked, setRanked] = useState<Ranked>()
  const installed = useInstalledRulesSearch()
  useEffect(() => {
    if (game && source) openedRules(game)
  }, [game, source])
  useEffect(() => {
    const files = installed && game && rulesSearchUris(installed, game)
    if (!ruleEncoder || !files || !source || !rules || !searchesByMeaning(query, byWords)) return
    const encoder = ruleEncoder
    const preparing = prepareRules(rules)
    let active = true
    const timer = setTimeout(async () => {
      try {
        const [byHash, nearest] = await Promise.all([
          preparing,
          encoder.nearest(ruleTokens(query), files.model, files.vectors, NEAREST_STATEMENTS),
        ])
        if (!active) return
        const results = rankByMeaning(byHash, nearest, byWords, (result) =>
          openedBy(source, result),
        )
        setRanked({ rules, query, installed, results })
      } catch {}
    }, TYPING_PAUSE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [byWords, game, installed, query, rules, source])
  const current =
    ranked?.rules === rules && ranked?.query === query && ranked?.installed === installed
  return current ? ranked.results : byWords
}
