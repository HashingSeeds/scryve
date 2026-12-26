import { textSearchKey } from "../../convex/lib/magicDataset"
import type { CardNameIndex } from "../../src/features/decks/cardNameMatch"
import { localMagicSearch, type MagicCards } from "../../src/features/decks/localMagicSearch"
import {
  type ComprehensiveRules,
  RULES_STOPWORDS,
  type RuleSearchResult,
  ruleWords,
  searchRules,
  stemRuleWord,
} from "../../src/features/rules/comprehensiveRules"

type Searcher<Result> = {
  search: (query: string, limit: number) => readonly Result[] | Promise<readonly Result[]>
  shippedBytes?: number
}
type Strategy<Corpus, Result> = {
  about: string
  build: (corpus: Corpus) => Searcher<Result> | Promise<Searcher<Result>>
}
export type RuleStrategy = Strategy<ComprehensiveRules, RuleSearchResult>
export type CardCorpus = { magicCards: MagicCards; nameIndex: CardNameIndex }
type CardName = string
export type CardStrategy = Strategy<CardCorpus, CardName>

const searchWords = (text: string) =>
  ruleWords(text)
    .filter((word) => !RULES_STOPWORDS.has(word))
    .map(stemRuleWord)

function textbookBm25(documents: readonly string[][]) {
  const postings = new Map<string, Map<number, number>>()
  documents.forEach((document, at) => {
    for (const word of document) {
      const list = postings.get(word) ?? new Map<number, number>()
      if (list.size === 0) postings.set(word, list)
      list.set(at, (list.get(at) ?? 0) + 1)
    }
  })
  const average = documents.reduce((sum, { length }) => sum + length, 0) / documents.length
  return (query: string, limit: number) => {
    const scores = new Map<number, number>()
    for (const word of new Set(searchWords(query))) {
      const list = postings.get(word)
      if (!list) continue
      const rarity = Math.log(1 + (documents.length - list.size + 0.5) / (list.size + 0.5))
      for (const [at, count] of list) {
        const length = 0.25 + (0.75 * documents[at].length) / average
        const score = (rarity * count * 2.2) / (count + 1.2 * length)
        scores.set(at, (scores.get(at) ?? 0) + score)
      }
    }
    return [...scores]
      .sort(([a, scoreA], [b, scoreB]) => scoreB - scoreA || a - b)
      .slice(0, limit)
      .map(([at]) => at)
  }
}

export const RULE_STRATEGIES: Record<string, RuleStrategy> = {
  "current": {
    about: "What ships today",
    build: (rules) => ({ search: (query, limit) => searchRules(rules, query, limit) }),
  },
  "current-no-phrasings": {
    about: "What ships today without phrasings.ts, which was written from the practice questions",
    build: (rules) => {
      const plain = { ...rules, phrasings: undefined }
      return { search: (query, limit) => searchRules(plain, query, limit) }
    },
  },
  "current-no-questions": {
    about: "What ships today without the AI-written player questions",
    build: (rules) => {
      const plain = { ...rules, questions: undefined }
      return { search: (query, limit) => searchRules(plain, query, limit) }
    },
  },
  "textbook-bm25": {
    about: "Unmodified BM25 over rule text",
    build: ({ chapters }) => {
      const rules = chapters.flatMap(({ sections }) => sections.flatMap((section) => section.rules))
      const rank = textbookBm25(rules.map((rule) => searchWords(rule.text)))
      return {
        search: (query, limit) =>
          rank(query, limit).map((at) => ({ kind: "rule", rule: rules[at] })),
      }
    },
  },
}

export const CARD_STRATEGIES: Record<string, CardStrategy> = {
  "current": {
    about: "What ships today",
    build: ({ magicCards, nameIndex }) => ({
      search: (text, limit) => {
        const result = localMagicSearch(magicCards, nameIndex, {
          text,
          commander: false,
          colors: [],
          colorMatch: "exact",
          filters: {},
        })
        const shown = [
          ...(result?.named ?? []),
          ...(result?.found ?? []),
          ...(result?.text ?? []).map(({ card }) => card),
        ]
        return [...new Set(shown.map((card) => card.name))].slice(0, limit)
      },
    }),
  },
  "textbook-bm25": {
    about: "Unmodified BM25 over card names and text, most played first on ties",
    build: ({ magicCards }) => {
      const cards = Array.from(magicCards.byPopularity, (at) => magicCards.cards[at])
      const rank = textbookBm25(
        cards.map((card) => searchWords(`${textSearchKey(card.name)} ${card.textKey ?? ""}`)),
      )
      return { search: (query, limit) => rank(query, limit).map((at) => cards[at].name) }
    },
  },
}
