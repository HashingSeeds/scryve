import {
  findRules,
  type ComprehensiveRules,
  type GlossaryEntry,
  type Rule,
} from "./comprehensiveRules"

export type KeywordRule = {
  id?: string
  source?: "rules" | "glossary" | "reminder"
  sourceCard?: string
  definition?: string
  rules: Rule[]
}

export const normalizeApostrophes = (text: string) => text.replace(/\u2019/g, "'")

export function glossaryTerms(term: string): string[] {
  return normalizeApostrophes(term)
    .replace(/[\u201c\u201d"]/g, "")
    .split(/,\s*/)
    .map((part) =>
      part
        .replace(/\s*\[[^\]]*\]/g, "")
        .replace(/[\u2014\u2013-]+$/, "")
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean)
}

function findGlossaryEntry(rules: ComprehensiveRules, name: string): GlossaryEntry | undefined {
  return rules.glossary.find((entry) => glossaryTerms(entry.term).includes(name))
}

const MAGIC_GLOSSARY_ALIAS = /^See ([^.]+)\.$/i
const MAGIC_GLOSSARY_RULE = /\brule (\d{3}(?:\.\d+[a-z]{0,2})?)\b/i

function resolveMagicGlossaryKeyword(
  rules: ComprehensiveRules,
  name: string,
  glossaryReference: RegExp,
): KeywordRule | undefined {
  let entry = findGlossaryEntry(rules, name)
  if (!entry) return undefined
  const alias = MAGIC_GLOSSARY_ALIAS.exec(entry.text.trim())?.[1]?.trim()
  if (alias) {
    entry = findGlossaryEntry(rules, normalizeApostrophes(alias).toLowerCase())
    if (!entry) return undefined
  }
  const cited = MAGIC_GLOSSARY_RULE.exec(entry.text)?.[1]
  const definition = entry.text.replace(glossaryReference, "").trim() || undefined
  const found = cited ? findRules(rules, cited) : undefined
  if (found && cited) {
    return {
      id: cited,
      source: "rules",
      definition,
      rules: found.rules.filter((sub) => sub.id !== cited),
    }
  }
  if (!definition) return undefined
  return {
    source: "glossary",
    definition,
    rules: [],
  }
}

function sectionKeyword(
  sections: ReadonlySet<string>,
  glossaryReference: RegExp,
  names: (keyword: string) => string[] = (keyword) => [keyword],
  options: {
    headingId?: RegExp
    normalizeTitle?: (title: string) => string
    glossaryFallback?: (
      rules: ComprehensiveRules,
      name: string,
      glossaryReference: RegExp,
    ) => KeywordRule | undefined
  } = {},
) {
  const headingId = options.headingId ?? /\.\d+$/
  const normalizeTitle =
    options.normalizeTitle ??
    ((title: string) =>
      title
        .split("\n", 1)[0]
        .replace(/\s*\[.*\]$/, "")
        .toLowerCase())
  return (rules: ComprehensiveRules, keyword: string): KeywordRule | undefined => {
    const titled = new Map(
      rules.chapters
        .flatMap((chapter) => chapter.sections)
        .filter((section) => sections.has(section.id))
        .flatMap((section) => section.rules)
        .filter((rule) => headingId.test(rule.id))
        .map((rule) => [normalizeTitle(rule.text), rule] as const)
        .reverse(),
    )
    const printed = normalizeApostrophes(keyword)
      .trim()
      .toLowerCase()
      .replace(/\s+(?:\d+|x)$/, "")
    const candidates = names(printed)
    const name = candidates.find((candidate) => titled.has(candidate))
    const rule = name && titled.get(name)
    if (!rule) {
      if (!options.glossaryFallback) return undefined
      for (const candidate of candidates) {
        const resolved = options.glossaryFallback(rules, candidate, glossaryReference)
        if (resolved) return resolved
      }
      return undefined
    }
    return {
      id: rule.id,
      definition:
        findGlossaryEntry(rules, name)?.text.replace(glossaryReference, "") ??
        (rule.text.split("\n").slice(1).join("\n") || undefined),
      rules: findRules(rules, rule.id)?.rules.filter((sub) => sub.id !== rule.id) ?? [],
    }
  }
}

export const magicKeyword = sectionKeyword(
  new Set(["701", "702"]),
  /\s*See rules? [\s\S]*$/,
  (keyword) => {
    const stripped = keyword.replace(/\s+(?:from|with)$/, "")
    return stripped !== keyword ? [keyword, stripped] : [keyword]
  },
  { glossaryFallback: resolveMagicGlossaryKeyword },
)

export const fabKeyword = sectionKeyword(
  new Set(["8.3", "8.4", "8.5"]),
  /(?:\[[^\]]+\])+$/,
  (keyword) => {
    const words = keyword.split(" ")
    return [keyword, words[0], words[words.length - 1]]
  },
)

export const onePieceKeyword = sectionKeyword(
  new Set(["10-1", "10-2"]),
  /\s*\(See rule [\s\S]*\)$/,
  (keyword) => {
    const clean = keyword.replace(/^\[|\]$/g, "").trim()
    return [clean, clean.split(":")[0].trim()]
  },
  {
    headingId: /^\d{1,2}-\d{1,2}-\d{1,2}$/,
    normalizeTitle: (title) =>
      title
        .split("\n", 1)[0]
        .trim()
        .replace(/^\[|\]\.?$/g, "")
        .replace(/\.\.$/, ".")
        .replace(/\u2019/g, "'")
        .toLowerCase(),
  },
)
