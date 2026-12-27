import { useEffect, useMemo, useState } from "react"
import { Asset } from "expo-asset"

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
import { ruleTokens } from "./ruleTokens"
import { runInSlices } from "./slices"
import { ruleEncoder } from "../../../modules/rule-encoder"

// why: reordering on every keystroke would move rows under a thumb, so meaning waits for a pause in typing.
const TYPING_PAUSE_MS = 200

const VECTOR_FILES: Readonly<Record<string, () => number>> = {
  "scryve.rules": () => require("../../../assets/rules/mtg.vectors") as number,
  "scryve.rules.fab": () => require("../../../assets/rules/fab.vectors") as number,
}

const hashed = new WeakMap<ComprehensiveRules, Promise<RulesByHash>>()

function prepareRules(rules: ComprehensiveRules) {
  const existing = hashed.get(rules)
  if (existing) return existing
  const created = runInSlices(rulesByHash(rules))
  hashed.set(rules, created)
  return created
}

async function nearestTo(encoder: NonNullable<typeof ruleEncoder>, query: string, file: number) {
  const { localUri } = await Asset.fromModule(file).downloadAsync()
  return localUri ? encoder.nearest(ruleTokens(query), localUri, NEAREST_STATEMENTS) : []
}

function openedBy(source: TextRules, result: RuleSearchResult) {
  if (result.kind === "rule") return openedScreen(result.rule.id)
  const cited =
    result.entry.ruleId ??
    ruleReferences(result.entry.text, source.references).find((part) => typeof part !== "string")
      ?.id
  return cited && openedScreen(cited)
}

type Ranked = { rules: ComprehensiveRules; query: string; results: RuleSearchResult[] }

export function useRuleSearch(
  source: TextRules | undefined,
  rules: ComprehensiveRules | undefined,
  query: string,
) {
  const byWords = useMemo(
    () => (rules && query.trim() ? searchRules(rules, query) : []),
    [query, rules],
  )
  const [ranked, setRanked] = useState<Ranked>()
  useEffect(() => {
    const file = source && VECTOR_FILES[source.cacheKey]
    if (!ruleEncoder || !file || !rules || !searchesByMeaning(query, byWords)) return
    const encoder = ruleEncoder
    const preparing = prepareRules(rules)
    let active = true
    const timer = setTimeout(async () => {
      try {
        const [byHash, nearest] = await Promise.all([preparing, nearestTo(encoder, query, file())])
        if (!active) return
        const results = rankByMeaning(byHash, nearest, byWords, (result) =>
          openedBy(source, result),
        )
        setRanked({ rules, query, results })
      } catch {
        // why: without the model or its files, the word matches already on screen stand.
      }
    }, TYPING_PAUSE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [byWords, query, rules, source])
  return ranked?.rules === rules && ranked?.query === query ? ranked.results : byWords
}
