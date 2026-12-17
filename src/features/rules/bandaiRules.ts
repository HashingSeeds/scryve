import type { ComprehensiveRules, GlossaryEntry, Rule, RuleChapter } from "./comprehensiveRules"
import { trimmedLines, type Sliced } from "./slices"

const CHAPTER = /^(\d{1,2})[.)]\s+(.+)$/
const SECTION = /^(\d{1,2}-\d{1,2})\.?\s+(.+)$/
const RULE = /^(\d{1,2}-\d{1,2}(?:-\d{1,2})+)\.\s+(.+)$/
const TOC_TAIL = /\.{3,}\s*\d*\s*$/
const UPDATED = /^(?:last\s+updated|updated)\s*:\s*(.+)$/i
const KEYWORD_SECTION = /keyword/i

export const BANDAI_RULE_REFERENCE = /\b(\d{1,2}-\d{1,2}(?:-\d{1,2})*)\b/g

function cleanKeywordTitle(title: string) {
  return title
    .trim()
    .replace(/^[【[<]|[】\]>]\.?$/g, "")
    .replace(/\.\.$/, ".")
    .trim()
}

function closesOpenGroup(text: string, line: string) {
  const open = (text.match(/\(/g) ?? []).length
  const closed = (text.match(/\)/g) ?? []).length
  return open > closed && line.includes(")")
}

function appendRuleText(rule: Rule, line: string) {
  rule.text = rule.text.endsWith("-") ? `${rule.text}${line}` : `${rule.text} ${line}`
}

function isKeywordHeading(rule: Rule) {
  return (
    /^\d{1,2}-\d{1,2}-\d{1,2}$/.test(rule.id) && rule.text.length <= 48 && !rule.text.includes("\n")
  )
}

export function* parseBandaiRules(source: string): Sliced<ComprehensiveRules | undefined> {
  let chapters: RuleChapter[] = []
  let effectiveDate: string | undefined
  let rule: Rule | undefined
  let seenRules = false

  for (const line of yield* trimmedLines(source)) {
    yield
    if (!line || TOC_TAIL.test(line)) continue
    if (rule && closesOpenGroup(rule.text, line)) {
      appendRuleText(rule, line)
      continue
    }

    if (!effectiveDate) {
      const updated = UPDATED.exec(line)?.[1]?.trim()
      if (updated) {
        effectiveDate = updated
        continue
      }
    }

    const ruleMatch = RULE.exec(line)
    if (ruleMatch) {
      const sections = chapters.at(-1)?.sections
      const targetSection = sections?.at(-1)
      if (targetSection) {
        rule = { id: ruleMatch[1], text: ruleMatch[2], examples: [] }
        targetSection.rules.push(rule)
        seenRules = true
      }
      continue
    }

    const sectionMatch = SECTION.exec(line)
    if (sectionMatch) {
      const sections = chapters.at(-1)?.sections
      if (sections) {
        sections.push({ id: sectionMatch[1], title: sectionMatch[2], rules: [] })
        rule = undefined
        seenRules = true
      }
      continue
    }

    const chapterMatch = CHAPTER.exec(line)
    if (chapterMatch) {
      const id = chapterMatch[1]
      const title = chapterMatch[2].trim()
      // why: Bandai PDFs list chapters in an un-dotted TOC (e.g. Gundam) before body chapter 1.
      if (id === "1" && !seenRules && chapters.length > 0) chapters = []
      if (!seenRules || !chapters.some((existing) => existing.id === id)) {
        chapters.push({ id, title, sections: [] })
        rule = undefined
      }
      continue
    }

    if (rule) appendRuleText(rule, line)
  }

  chapters = chapters.filter((chapter) =>
    chapter.sections.some((section) => section.rules.length > 0),
  )
  if (chapters.length === 0) return undefined

  const glossary: GlossaryEntry[] = []
  const seenTerms = new Set<string>()
  for (const chapter of chapters) {
    if (!KEYWORD_SECTION.test(chapter.title)) continue
    for (const section of chapter.sections) {
      for (let i = 0; i < section.rules.length; i++) {
        const candidate = section.rules[i]
        if (!isKeywordHeading(candidate)) continue
        const term = cleanKeywordTitle(candidate.text)
        const key = term.toLowerCase()
        if (!term || seenTerms.has(key)) continue
        const child = section.rules[i + 1]
        if (!child || !child.id.startsWith(`${candidate.id}-`)) continue
        seenTerms.add(key)
        glossary.push({
          term,
          text: `${child.text} (See rule ${candidate.id}.)`,
          ruleId: candidate.id,
        })
      }
    }
  }

  return {
    ...(effectiveDate ? { effectiveDate } : {}),
    chapters,
    glossary,
    notice: [],
  }
}
