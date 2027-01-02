import {
  filterGroups,
  filterTerms,
  readFilterTerm,
  termSuggestions,
  type CardFilterState,
  type CardSource,
} from "./cardFilters"
import { SCRYFALL_SOURCE } from "./cardSources"
import { COMMANDER_COLORS, type ColorMatch } from "./colorMatch"
import type { CardFilterDefinition } from "../../../convex/lib/systems"

/**
 * why: the search bar holds the whole query. These are the parts the filter sheet shows; `rest`
 * is the card name and any syntax the sheet has no control for, which goes to the catalog as typed.
 */
export type CardQuery = {
  rest: string
  filters: CardFilterState
  colors: readonly string[]
  colorMatch?: ColorMatch
}

type FilterRead = NonNullable<ReturnType<typeof readFilterTerm>>

const COLOR_MATCH_OPERATOR = {
  exact: "=",
  additional: ">=",
  within: "<=",
} as const satisfies Record<ColorMatch, string>
const IDENTITY_KEYS = ["id", "identity", "ci"]
const IDENTITY_MATCH: Partial<Record<string, ColorMatch>> = {
  "=": "exact",
  ">=": "additional",
  "<=": "within",
  ":": "within",
}
const TERM = /^([a-z]+)(>=|<=|!=|:|=|>|<)(.+)$/i

export function identityTerm(colors: readonly string[], colorMatch: ColorMatch) {
  if (colors.includes("C")) return "id:c"
  return colors.length
    ? `id${COLOR_MATCH_OPERATOR[colorMatch]}${colors.join("").toLowerCase()}`
    : ""
}

/**
 * why: splits on spaces outside quotes and parentheses, so `kw:"first strike"` and `(a or b)` stay
 * whole. The runs of spaces are kept between the words, so the parts join back into the text.
 */
function segments(text: string) {
  const found: string[] = []
  let current = ""
  let depth = 0
  let quoted = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && char === "(") depth++
    else if (!quoted && char === ")") depth = Math.max(0, depth - 1)
    const space = !quoted && depth === 0 && /\s/.test(char)
    if (current && space !== /\s/.test(current[0] ?? "")) {
      found.push(current)
      current = ""
    }
    current += char
  }
  if (current) found.push(current)
  return found
}

function tokens(text: string) {
  return segments(text).filter((part) => !/^\s/.test(part))
}

function term(token: string) {
  const [, key = "", operator = "", typed = ""] = TERM.exec(token) ?? []
  const value = /^".+"$/.test(typed) ? typed.slice(1, -1) : typed
  // why: a `/regex/` value means a pattern, not a subtype or keyword named that.
  return key && !value.includes('"') && !value.startsWith("/")
    ? { key, operator, value }
    : undefined
}

function readIdentity({ key, operator, value }: NonNullable<ReturnType<typeof term>>) {
  if (!IDENTITY_KEYS.includes(key.toLowerCase())) return undefined
  const letters = value.toUpperCase()
  if (letters === "C" || letters === "COLORLESS")
    return operator === ":" || operator === "=" ? { colors: ["C"] } : undefined
  const colorMatch = IDENTITY_MATCH[operator]
  if (!colorMatch || !/^[WUBRG]+$/.test(letters)) return undefined
  return { colors: COMMANDER_COLORS.filter((color) => letters.includes(color)), colorMatch }
}

/** why: a term the filter can't add without changing what the search means stays as typed syntax. */
function fitsPicked({ filter, options }: FilterRead, current: readonly string[]) {
  if (filter.options === "range")
    return options.every(
      (option) => !current.some((bound) => bound.slice(0, 2) === option.slice(0, 2)),
    )
  return (filter.match !== "count" && filter.match !== "any") || current.length === 0
}

function readAnyGroup(
  source: CardSource,
  part: string,
  filters: readonly CardFilterDefinition[],
  cardOptionsFor: (filterId: string) => readonly string[],
): FilterRead | undefined {
  const inner = /^\((.+)\)$/.exec(part)?.[1]
  if (!inner) return undefined
  const items = tokens(inner)
  if (items.length < 3 || items.length % 2 === 0) return undefined
  let filter: CardFilterDefinition | undefined
  const options: string[] = []
  for (let index = 0; index < items.length; index++) {
    if (index % 2 === 1) {
      if (!/^or$/i.test(items[index])) return undefined
      continue
    }
    const typed = term(items[index])
    const read = typed ? readFilterTerm(source, filters, typed, cardOptionsFor) : undefined
    if (!read || read.filter.match !== "any") return undefined
    if (filter && filter.id !== read.filter.id) return undefined
    filter = read.filter
    options.push(...read.options)
  }
  return filter ? { filter, options } : undefined
}

function joinsWithOr(text: string) {
  return tokens(text).some((part) => /^or$/i.test(part))
}

export function parseCardQuery(
  source: CardSource,
  text: string,
  filters: readonly CardFilterDefinition[],
  cardOptionsFor: (filterId: string) => readonly string[],
): CardQuery {
  // why: a top-level `or` joins everything around it, so no term can move into the sheet without changing the search.
  if (joinsWithOr(text)) return { rest: text.trim(), filters: {}, colors: [] }
  const parts = tokens(text)
  const picked: Record<string, readonly string[]> = {}
  const rest: string[] = []
  let identity: ReturnType<typeof readIdentity>
  for (const part of parts) {
    const typed = term(part)
    const colors =
      source === SCRYFALL_SOURCE && typed && !identity ? readIdentity(typed) : undefined
    if (colors) {
      identity = colors
      continue
    }
    const read = typed
      ? readFilterTerm(source, filters, typed, cardOptionsFor)
      : readAnyGroup(source, part, filters, cardOptionsFor)
    const current = read ? (picked[read.filter.id] ?? []) : []
    if (read && fitsPicked(read, current)) {
      // why: a count filter keeps each copy, so `m>=rr` stays two red.
      picked[read.filter.id] =
        read.filter.match === "count" ? read.options : [...new Set([...current, ...read.options])]
      continue
    }
    rest.push(part)
  }
  return {
    rest: rest.join(" "),
    filters: picked,
    colors: identity?.colors ?? [],
    colorMatch: identity?.colorMatch,
  }
}

/** why: filter terms lead and the name follows, so the player types a name straight after them. */
export function formatCardQuery(
  source: CardSource,
  { rest, filters, colors }: CardQuery,
  colorMatch: ColorMatch,
  definitions: readonly CardFilterDefinition[],
) {
  const terms = [...filterTerms(source, definitions, filters), identityTerm(colors, colorMatch)]
    .filter(Boolean)
    .join(" ")
  // why: a top-level `or` would split the filters from the rest of the query, so the typed part keeps its own group.
  const grouped = terms && joinsWithOr(rest) ? `(${rest})` : rest
  return terms ? `${terms} ${grouped}` : rest
}

/**
 * why: while the bar's last word is a term the sheet reads, such as `t:liz`, the bar offers the
 * options it could finish as. Each suggestion carries the bar's text with that word completed.
 */
export function querySuggestions(
  source: CardSource,
  text: string,
  filters: readonly CardFilterDefinition[],
  cardOptionsFor: (filterId: string) => readonly string[],
  limit = 6,
) {
  const last = /\s$/.test(text) ? undefined : tokens(text).at(-1)
  const [, key = "", typed = ""] = (last && /^([a-z]+):"?([^"]*)$/i.exec(last)) || []
  if (!last || !key) return []
  return termSuggestions(source, filters, key.toLowerCase(), typed, cardOptionsFor, limit).map(
    (suggestion) => ({
      ...suggestion,
      text: `${text.slice(0, text.length - last.length)}${suggestion.term} `,
    }),
  )
}

/**
 * why: a part of the bar's text. `section` names the filter sheet section a term belongs to, `syntax`
 * a term the sheet has no section for; `joiner` marks a group's brackets and `or`.
 */
export type QuerySpan = { text: string; section?: string; joiner?: boolean }

const SPAN_TERM = /^-?[a-z]+(?:>=|<=|!=|:|=|>|<)./i

/** why: the bar and the filter sheet color a section the same, so these are the sheet's sections in order. */
export function querySections(filters: readonly CardFilterDefinition[]) {
  return ["colors", ...filterGroups(filters).map(({ heading }) => heading.id)]
}

function termSection(
  source: CardSource,
  token: string,
  filters: readonly CardFilterDefinition[],
  cardOptionsFor: (filterId: string) => readonly string[],
) {
  const typed = term(token.replace(/^-/, ""))
  if (!typed) return "syntax"
  if (source === SCRYFALL_SOURCE && readIdentity(typed)) return "colors"
  const key = typed.key.toLocaleLowerCase()
  const filter =
    readFilterTerm(source, filters, typed, cardOptionsFor)?.filter ??
    filters.find(({ id }) => source.get(id)?.keys.includes(key))
  return filter ? (filter.group?.id ?? filter.id) : "syntax"
}

/**
 * why: the bar colors each term by the sheet section it filters, so the syntax teaches itself.
 * A `pending` last word is still being finished, so it stays plain until it is a term.
 */
export function querySpans(
  source: CardSource,
  text: string,
  filters: readonly CardFilterDefinition[],
  cardOptionsFor: (filterId: string) => readonly string[],
  pending = false,
): QuerySpan[] {
  const parts = segments(text)
  return parts.flatMap((part, index): QuerySpan[] => {
    if (pending && index === parts.length - 1) return [{ text: part }]
    const group = /^(-?\()(.*?)(\)?)$/s.exec(part)
    if (group) {
      const [, open = "", inner = "", close = ""] = group
      return [
        { text: open, joiner: true },
        ...querySpans(source, inner, filters, cardOptionsFor).map((span) =>
          /^or$/i.test(span.text) ? { text: span.text, joiner: true } : span,
        ),
        ...(close ? [{ text: close, joiner: true }] : []),
      ]
    }
    return SPAN_TERM.test(part)
      ? [{ text: part, section: termSection(source, part, filters, cardOptionsFor) }]
      : [{ text: part }]
  })
}
