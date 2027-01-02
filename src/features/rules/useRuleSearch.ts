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
import { rulesSearchFiles } from "./rulesSearchFiles"
import { ruleTokens } from "./ruleTokens"
import { runInSlices } from "./slices"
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
  source: TextRules
  query: string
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
  const installed = rulesSearchFiles.useInstalled()
  useEffect(() => {
    if (game && source) rulesSearchFiles.opened(game)
  }, [game, source])
  useEffect(() => {
    const files = installed && game && rulesSearchFiles.uris(installed, game)
    if (!ruleEncoder || !files || !source || !rules || !searchesByMeaning(query, byWords)) {
      setRanked(undefined)
      return
    }
    const encoder = ruleEncoder
    const preparing = prepareRules(rules)
    let active = true
    const timer = setTimeout(async () => {
      try {
        const [byHash, nearest] = await Promise.all([
          preparing,
          encoder.nearest(ruleTokens(query), files.model, files.file, NEAREST_STATEMENTS),
        ])
        if (!active) return
        const results = rankByMeaning(byHash, nearest, byWords, (result) =>
          openedBy(source, result),
        )
        setRanked({ source, query, results })
      } catch {
        if (active) setRanked(undefined)
      }
    }, TYPING_PAUSE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [byWords, game, installed, query, rules, source])
  // why: reopening the app can reload the same rules or files, and word matches would flash until they're ranked again.
  return ranked && ranked.source === source && ranked.query === query ? ranked.results : byWords
}
