import { cardOptions, matchesCardFilters, pickedCount, type CardFilterState } from "./cardFilters"
import { type CardNameIndex, matchKey, searchCardNames } from "./cardNameMatch"
import { SCRYFALL_SOURCE } from "./cardSources"
import { matchesColors, type ColorMatch } from "./colorMatch"
import {
  compareCardNames,
  type MagicDataset,
  type MagicDatasetCard,
  textIndexCards,
  textSearchKey,
} from "../../../convex/lib/magicDataset"
import { MAGIC_CARD_FILTERS, type CardFilterDefinition } from "../../../convex/lib/systems"

export const SCRYFALL_SYNTAX = /[:=<>!"()]|(^|\s)-|(^|\s)(and|or)(\s|$)/i
export const NAME_MATCHES = 20
/** why: a search on every keystroke drops frames on a phone unless it stops early. */
export const TYPING_RESULTS = 60
const MIN_TEXT_SEARCH = 3
const EXCERPT_BEFORE = 24
const EXCERPT_AFTER = 40
const RARITIES = ["mythic", "rare", "uncommon", "common"]
const UNRANKED = 1e9
const BANNED_IN_COMMANDER_RANK = 0

const TEXT_CONCEPTS: Record<string, string[]> = {
  "commander tax": ["from the command zone"],
  "board wipe": ["destroy all", "exile all creatures", "exile all nonland", "all creatures get"],
}

function popularityRank(card: MagicDatasetCard | undefined, knowsPopularity: boolean) {
  const edhrecRank =
    card?.edhrecRank ??
    (knowsPopularity && card?.commanderLegality === "banned" ? BANNED_IN_COMMANDER_RANK : UNRANKED)
  const rarity = RARITIES.indexOf(card?.rarity ?? "")
  return edhrecRank * (RARITIES.length + 1) + (rarity < 0 ? RARITIES.length : rarity)
}

export type MagicCards = {
  versionMs: number
  cards: MagicDatasetCard[]
  keys: string[]
  keyText: string
  keyStarts: Int32Array
  byName: Map<string, MagicDatasetCard>
  knowsLegality: boolean
  knownFormats: ReadonlySet<string>
  knowsPopularity: boolean
  byPopularity: Int32Array
  textCards: Int32Array
  textRank: Int32Array
  textIndex: ReadonlyMap<string, string>
  textWords: string[]
}

const NO_OPTIONS: readonly string[] = []

/** why: a `cards` filter lists what the card file holds, and its fallback until the file loads. */
export function filterOptions(
  magicCards: MagicCards | undefined,
  filters: readonly CardFilterDefinition[],
  id: string,
  formats: readonly string[] = [],
): readonly string[] {
  if (magicCards) {
    const known = formats.filter((format) => magicCards.knownFormats.has(format))
    return cardOptions(SCRYFALL_SOURCE, magicCards.cards, id, known)
  }
  const filter = filters.find((candidate) => candidate.id === id)
  return (filter && "fallback" in filter && filter.fallback) || NO_OPTIONS
}

export type TextMatch = {
  card: MagicDatasetCard
  excerpt: string
  phrase: string
  printed: boolean
}

export type MagicSearch = {
  text: string
  commander: boolean
  commanderFormat?: string
  colors: readonly string[]
  colorMatch: ColorMatch
  filters: CardFilterState
  /** why: `s:`/`e:` set terms answered from the printing catalog arrive as a name allowlist, so the dataset narrows candidates and the catalog decides set membership. */
  names?: Pick<ReadonlySet<string>, "has" | "size">
}

export function splitSetTerm(text: string) {
  const match = /(?:^|\s)[se]:([a-z0-9]+)(?=\s|$)/i.exec(text)
  if (!match) return { text }
  const rest = text.replace(match[0], "").trim()
  // why: Scryfall applies all terms to one printing. Two sets sharing a name cannot satisfy both.
  if (SCRYFALL_SYNTAX.test(rest)) return { text }
  return { text: rest, setCode: match[1].toLowerCase() }
}

function isCard(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "scryfallId" in value &&
    typeof value.scryfallId === "string"
  )
}

function isMagicDataset(value: unknown): value is MagicDataset {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    typeof value.version === "string" &&
    "cards" in value &&
    Array.isArray(value.cards) &&
    value.cards.every(isCard)
  )
}

export function parseMagicCards(text: string): MagicCards {
  const dataset: unknown = JSON.parse(text)
  if (!isMagicDataset(dataset)) throw new Error("Magic card file is malformed")
  const sorted = dataset.cards.every(
    (card, index, all) => index === 0 || compareCardNames(all[index - 1], card) <= 0,
  )
  const cards = sorted ? dataset.cards : dataset.cards.sort(compareCardNames)
  const keys = cards.map((card) => matchKey(card.name))
  const keyStarts = new Int32Array(keys.length + 1)
  keys.forEach((key, index) => (keyStarts[index + 1] = keyStarts[index] + key.length + 1))
  const knowsPopularity = cards.some((card) => card.edhrecRank !== undefined)
  const ranks = cards.map((card) => popularityRank(card, false))
  const byPopularity = Int32Array.from(cards.keys()).sort((a, b) => ranks[a] - ranks[b])
  const textCards = byPopularity.filter((index) => cards[index].textKey !== undefined)
  const textRank = new Int32Array(cards.length)
  textCards.forEach((index, position) => (textRank[index] = position))
  // why: the index counts cards in the file's order, so it is dropped if the cards had to be sorted.
  const textIndex = new Map(sorted ? Object.entries(dataset.textIndex ?? {}) : [])
  const knownFormats = new Set<string>()
  for (const card of cards) for (const format of card.legalFormats ?? []) knownFormats.add(format)
  return {
    versionMs: /^\d{4}-\d{2}-\d{2}/.test(dataset.version)
      ? Date.parse(dataset.version)
      : Number.NaN,
    cards,
    keys,
    keyText: keys.join("\n"),
    keyStarts,
    byName: new Map(cards.map((card) => [card.name, card])),
    knowsLegality: cards.some((card) => card.legalFormats !== undefined),
    knownFormats,
    knowsPopularity,
    byPopularity,
    textCards,
    textRank,
    textIndex,
    textWords: [...textIndex.keys()].sort(),
  }
}

function matchesSearch(card: MagicDatasetCard, search: MagicSearch) {
  if (search.names && !search.names.has(card.name)) return false
  const choosesColor = search.commander && card.commanderEligibility === "color-choice"
  return (
    (!search.commander ||
      ((card.commanderEligibility === "eligible" || choosesColor) &&
        card.commanderLegality === "legal")) &&
    // why: the color check is the cheapest, so it turns most cards away before the filters read them.
    matchesColors(card.colorIdentity, search.colors, search.colorMatch, choosesColor) &&
    matchesCardFilters(SCRYFALL_SOURCE, card, MAGIC_CARD_FILTERS, search.filters)
  )
}

/** why: card files built before a format shipped lack its legality, hold only one printing's rarity (missing upshifted/downshifted Pauper commanders), and hold no prices, so those searches go to Scryfall. */
export function readsOnDevice(
  magicCards: MagicCards | undefined,
  search: Pick<MagicSearch, "text" | "filters"> &
    Partial<Pick<MagicSearch, "commander" | "commanderFormat">>,
): magicCards is MagicCards {
  return Boolean(
    magicCards &&
    !(search.commander && search.commanderFormat === "paupercommander") &&
    (!search.filters.format?.length ||
      (magicCards.knowsLegality &&
        search.filters.format.every((format) => magicCards.knownFormats.has(format)))) &&
    // why: the file holds one printing's rarity, so a rarity filter would hide cards whose other printings match; Scryfall knows every printing.
    !search.filters.rarity?.length &&
    !search.filters.price?.length &&
    !SCRYFALL_SYNTAX.test(search.text) &&
    // why: iPhone keyboards type a curly apostrophe, and "dovin’s veto" should not leave the device.
    !/[^\p{ASCII}’]/u.test(search.text),
  )
}

function cardsHoldingWords(
  magicCards: MagicCards,
  words: string[],
  search: MagicSearch,
  limit: number,
) {
  const { cards, keys, keyText, keyStarts, byPopularity } = magicCards
  const found: MagicDatasetCard[] = []
  const keep = (index: number) => {
    if (words.every((word) => keys[index].includes(word)) && matchesSearch(cards[index], search))
      found.push(cards[index])
  }
  const longest = words.reduce((best, word) => (word.length > best.length ? word : best), "")
  if (!longest) {
    for (let at = 0; at < cards.length && found.length < limit; at++) keep(byPopularity[at])
    return found
  }
  let index = 0
  for (
    let at = keyText.indexOf(longest);
    at >= 0 && found.length < limit;
    at = keyText.indexOf(longest, keyStarts[index])
  ) {
    while (keyStarts[index + 1] <= at) index++
    keep(index++)
  }
  return found
}

function wordsStarting(words: readonly string[], start: string) {
  let low = 0
  let high = words.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (words[middle] < start) low = middle + 1
    else high = middle
  }
  const found: string[] = []
  for (let at = low; at < words.length && words[at].startsWith(start); at++) found.push(words[at])
  return found
}

function listsStarting(magicCards: MagicCards, word: string) {
  const lists = wordsStarting(magicCards.textWords, word).map(
    (each) => magicCards.textIndex.get(each) ?? "",
  )
  return lists.includes("") ? undefined : lists
}

function textPositions(
  magicCards: MagicCards,
  phrase: string,
  keep: (position: number) => boolean,
  loose: boolean,
  limit: number,
) {
  const { cards, textCards, textRank } = magicCards
  const words = phrase.split(" ")
  const size = (lists: string[]) => lists.reduce((total, list) => total + list.length, 0)
  // why: a list's length in characters tracks its card count, so only the rarest word's list is read.
  const rarest = words
    .map((word) => listsStarting(magicCards, word))
    .reduce<string[] | undefined>(
      (best, lists) => (lists && (!best || size(lists) < size(best)) ? lists : best),
      undefined,
    )
    ?.flatMap(textIndexCards)
  const positions = rarest && Int32Array.from(rarest, (index) => textRank[index]).sort()
  const starts = [phrase, ...words].map((start) => ({ start, inside: ` ${start}` }))
  const holds = (text: string, { start, inside }: (typeof starts)[number]) =>
    text.startsWith(start) || text.includes(inside)
  const [whole, ...each] = starts
  const exact: number[] = []
  const others: number[] = []
  const count = positions ? positions.length : textCards.length
  for (let at = 0; at < count && exact.length < limit; at++) {
    const position = positions ? positions[at] : at
    if (positions && at > 0 && position === positions[at - 1]) continue
    const text = cards[textCards[position]].textKey ?? ""
    if (holds(text, whole)) {
      if (keep(position)) exact.push(position)
    } else if (
      loose &&
      others.length < limit &&
      each.every((word) => holds(text, word)) &&
      keep(position)
    )
      others.push(position)
  }
  return { exact, others }
}

function excerpt(text: string, phrase: string) {
  const at = ` ${text}`.indexOf(` ${phrase}`)
  const start = at <= EXCERPT_BEFORE ? 0 : text.indexOf(" ", at - EXCERPT_BEFORE) + 1
  const end = text.indexOf(" ", at + phrase.length + EXCERPT_AFTER)
  return `${start ? "…" : ""}${text.slice(start, end < 0 ? undefined : end)}${end < 0 ? "" : "…"}`
}

export function oracleExcerpt(oracleText: string, phrase: string): string | undefined {
  const clean = oracleText.replace(/\s+/g, " ").trim()
  if (!clean) return undefined
  const words = phrase.split(" ").filter(Boolean)
  if (!words.length) return undefined
  const pattern = new RegExp(
    words
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .reduce((acc, word) => `${acc}[^a-z0-9]+${word}`),
    "i",
  )
  const match = pattern.exec(clean)
  if (!match) return undefined
  const at = match.index
  const start = at <= EXCERPT_BEFORE ? 0 : clean.indexOf(" ", at - EXCERPT_BEFORE) + 1
  const end = clean.indexOf(" ", at + match[0].length + EXCERPT_AFTER)
  return `${start ? "…" : ""}${clean.slice(start, end < 0 ? undefined : end)}${end < 0 ? "" : "…"}`
}

export function cardsWithText(
  magicCards: MagicCards,
  search: MagicSearch,
  shown: ReadonlySet<string>,
  limit = TYPING_RESULTS,
): TextMatch[] {
  const key = textSearchKey(search.text)
  if (key.length < MIN_TEXT_SEARCH) return []
  const { cards, textCards } = magicCards
  const cardAt = (position: number) => cards[textCards[position]]
  const keep = (position: number) =>
    !shown.has(cardAt(position).name) && matchesSearch(cardAt(position), search)
  const typed = textPositions(magicCards, key, keep, true, limit)
  const doubled = /\bdouble\b/.test(key) ? key.replace(/\bdouble\b/g, "twice") : undefined
  const quantityPhrases = new Map<number, string>()
  const requested = key.split(" ").filter((word) => word !== "double")
  const equivalent = doubled
    ? textPositions(
        magicCards,
        doubled,
        (position) => {
          if (!keep(position)) return false
          const text = cardAt(position).textKey ?? ""
          for (const match of text.matchAll(
            /\btwice (?:that many|as (?:much|many))(?: of (?:those|that))?(?: \d+)* [a-z]+/g,
          )) {
            const noun = match[0].split(" ").at(-1)!
            if (requested.every((word) => noun.startsWith(word))) {
              quantityPhrases.set(position, match[0])
              return true
            }
          }
          return false
        },
        true,
        limit,
      )
    : undefined
  const concepts = Object.entries(TEXT_CONCEPTS).flatMap(([concept, wordings]) =>
    ` ${key} `.includes(` ${concept} `)
      ? wordings.map((wording) => key.replace(concept, wording))
      : [],
  )
  const exact = [
    ...typed.exact.map((position) => ({ position, phrase: key })),
    ...(equivalent?.exact ?? []).map((position) => ({
      position,
      phrase: quantityPhrases.get(position)!,
    })),
    ...concepts.flatMap((phrase) =>
      textPositions(magicCards, phrase, keep, false, limit).exact.map((position) => ({
        position,
        phrase,
      })),
    ),
  ].sort((a, b) => a.position - b.position)
  const longest = key.split(" ").reduce((best, word) => (word.length > best.length ? word : best))
  const listed = new Map<number, { phrase: string; printed: boolean }>()
  for (const { position, phrase } of exact)
    if (!listed.has(position)) listed.set(position, { phrase, printed: true })
  for (const position of equivalent?.others ?? [])
    if (!listed.has(position))
      listed.set(position, { phrase: quantityPhrases.get(position)!, printed: true })
  for (const position of typed.others)
    if (!listed.has(position)) listed.set(position, { phrase: longest, printed: false })
  return [...listed].slice(0, limit).map(([position, { phrase, printed }]) => {
    const card = cardAt(position)
    return { card, excerpt: excerpt(card.textKey ?? "", phrase), phrase, printed }
  })
}

export function localMagicSearch(
  magicCards: MagicCards | undefined,
  nameIndex: CardNameIndex | undefined,
  search: MagicSearch,
  limit = Infinity,
) {
  if (!readsOnDevice(magicCards, search)) return undefined
  const filtered =
    search.commander ||
    search.colors.length > 0 ||
    (search.names?.size ?? 0) > 0 ||
    pickedCount(MAGIC_CARD_FILTERS, search.filters) > 0
  const key = matchKey(search.text)
  const words = key.length >= 2 || search.names || !filtered ? key.split(" ").filter(Boolean) : []
  if (!words.length && !filtered) return { named: [], found: [], text: [] }

  const named = (
    nameIndex && words.length
      ? searchCardNames(nameIndex, search.text, NAME_MATCHES, (name) =>
          popularityRank(magicCards.byName.get(name), magicCards.knowsPopularity),
        )
      : []
  )
    .flatMap((name) => magicCards.byName.get(name) ?? [])
    .filter((card) => matchesSearch(card, search))
  const found = cardsHoldingWords(magicCards, words, search, limit)
  const guessed = found.length === 0
  const text = cardsWithText(
    magicCards,
    search,
    new Set([...(guessed ? [] : named), ...found].map((card) => card.name)),
    limit,
  )
  const printed = guessed ? text.filter((match) => match.printed).map(({ card }) => card) : []
  const lead = new Set(printed.map((card) => card.name))
  return { named: [...printed, ...named.filter((card) => !lead.has(card.name))], found, text }
}
