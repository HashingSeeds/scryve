import { cardOptions, matchesCardFilters, pickedCount, type CardFilterState } from "./cardFilters"
import {
  type CardNameIndex,
  firstUnambiguousCardName,
  matchKey,
  searchCardNames,
} from "./cardNameMatch"
import { SCRYFALL_SOURCE } from "./cardSources"
import { matchesColors, type ColorMatch } from "./colorMatch"
import { cardEffectPhrase, namedEffects } from "../../../convex/lib/cardEffects"
import {
  compareCardNames,
  type MagicDataset,
  type MagicDatasetCard,
  textIndexCards,
  textSearchKey,
} from "../../../convex/lib/magicDataset"
import { MAGIC_CARD_FILTERS, type CardFilterDefinition } from "../../../convex/lib/systems"
import { stemRuleWord } from "../rules/comprehensiveRules"

/** why: a typed "AND" is a Scryfall operator, while "and" is just a word in a player's question. */
export const SCRYFALL_SYNTAX = /[:=<>!"()]|(^|\s)-|(^|\s)([oO][rR]|AND)(\s|$)/
export const NAME_MATCHES = 20
/** why: a search on every keystroke drops frames on a phone unless it stops early. */
export const TYPING_RESULTS = 60
const MIN_TEXT_SEARCH = 3
const EXCERPT_BEFORE = 24
const EXCERPT_AFTER = 40
const RARITIES = ["mythic", "rare", "uncommon", "common"]
const UNRANKED = 1e9
const BANNED_IN_COMMANDER_RANK = 0

/** why: words a player adds around what they want, which say nothing about the card. */
const FILLER = new Set(
  "a an the for of that which who to from into in on at by with and or can could would do does my your me i want find card cards some any is are it its you have has give gives get gets when".split(
    " ",
  ),
)
const COLORS: Record<string, string> = { white: "W", blue: "U", black: "B", red: "R", green: "G" }
const CHEAP_MANA_VALUE = 3
const MOST_NAME_GUESS_WORDS = 2
const RANKED_DEPTH = 200
const RANK_SMOOTHING = 60
const COMMON_WORD_WEIGHT = 1.5
const MIN_SHARED_WEIGHT = 0.5
// why: shared words alone favor short, obscure cards, so they reorder and extend what the effect or phrase found rather than lead it.
const RELATED_WEIGHT = 0.3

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
  effectIndex: ReadonlyMap<string, string>
  averageTextLength: number
}

const NO_OPTIONS: readonly string[] = []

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
  const effectIndex = new Map(sorted ? Object.entries(dataset.effectIndex ?? {}) : [])
  const textLength = textCards.reduce((sum, at) => sum + (cards[at].textKey ?? "").length, 0)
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
    effectIndex,
    averageTextLength: textLength / Math.max(1, textCards.length),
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

const readLists = new WeakMap<ReadonlyMap<string, string>, Map<string, number[]>>()

function readList(magicCards: MagicCards, index: ReadonlyMap<string, string>, name: string) {
  const read = readLists.get(index) ?? new Map<string, number[]>()
  readLists.set(index, read)
  let cards = read.get(name)
  if (!cards) {
    const list = index.get(name)
    cards = list ? textIndexCards(list).map((card) => magicCards.textRank[card]) : []
    read.set(name, cards)
  }
  return cards
}

/** why: a common word has no list to read, so a start that covers one is checked against each card's text instead. */
function listedWords({ textIndex, textWords }: MagicCards, start: string) {
  const words = wordsStarting(textWords, start)
  return words.some((word) => textIndex.get(word) === "") ? undefined : words
}

function textPositions(
  magicCards: MagicCards,
  phrase: string,
  keep: (position: number) => boolean,
  limit: number,
) {
  const { cards, textCards, textIndex } = magicCards
  const words = phrase.split(" ")
  const size = (listed: string[]) =>
    listed.reduce((total, word) => total + (textIndex.get(word)?.length ?? 0), 0)
  // why: a list's length in characters tracks its card count, so only the rarest word's list is read.
  const rarest = words
    .map((word) => listedWords(magicCards, word))
    .reduce<string[] | undefined>(
      (best, listed) => (listed && (!best || size(listed) < size(best)) ? listed : best),
      undefined,
    )
    ?.flatMap((word) => readList(magicCards, textIndex, word))
  const positions = rarest && Int32Array.from(rarest).sort()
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
    } else if (others.length < limit && each.every((word) => holds(text, word)) && keep(position))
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

function holdsWord(text: string, start: string) {
  return text.startsWith(start) || text.includes(` ${start}`)
}

function limitOf(word: string): ((card: MagicDatasetCard) => boolean) | undefined {
  if (COLORS[word]) return (card) => Boolean(card.colorIdentity?.includes(COLORS[word]))
  if (word === "colorless") return (card) => card.colorIdentity === ""
  if (word === "cheap") return (card) => (card.manaValue ?? Infinity) <= CHEAP_MANA_VALUE
  return undefined
}

function effectPositions(
  magicCards: MagicCards,
  effects: readonly string[],
  details: readonly string[],
  keep: (position: number) => boolean,
) {
  const { cards, textCards, effectIndex } = magicCards
  const [first = [], ...others] = effects.map((id) => readList(magicCards, effectIndex, id))
  const shared = others.map((list) => new Set(list))
  const starts = details.map(stemRuleWord)
  const fits = (card: MagicDatasetCard) =>
    starts.every(
      (start) =>
        holdsWord(card.textKey ?? "", start) ||
        holdsWord(textSearchKey(`${card.typeLine ?? ""} ${card.name}`), start),
    )
  return first
    .filter(
      (position) =>
        shared.every((list) => list.has(position)) &&
        fits(cards[textCards[position]]) &&
        keep(position),
    )
    .sort((a, b) => a - b)
}

function relatedPositions(
  magicCards: MagicCards,
  words: readonly string[],
  keep: (position: number) => boolean,
) {
  const { cards, textCards, textIndex, averageTextLength } = magicCards
  const scores = new Float32Array(textCards.length)
  const lastWord = new Uint8Array(textCards.length)
  const touched: number[] = []
  const common: string[] = []
  const starts = [...new Set(words.filter((word) => !FILLER.has(word)))].map((word, at, all) =>
    at === all.length - 1 ? word : stemRuleWord(word),
  )
  let best = 0
  for (const [at, start] of starts.entries()) {
    if (start.length < MIN_TEXT_SEARCH) continue
    const listed = listedWords(magicCards, start)
    if (!listed) {
      common.push(start)
      continue
    }
    const holding: number[] = []
    for (const word of listed)
      for (const position of readList(magicCards, textIndex, word)) {
        if (lastWord[position] === at + 1) continue
        lastWord[position] = at + 1
        holding.push(position)
      }
    const weight = Math.log(1 + (textCards.length - holding.length + 0.5) / (holding.length + 0.5))
    for (const position of holding) {
      if (scores[position] === 0) touched.push(position)
      scores[position] += weight
      if (scores[position] > best) best = scores[position]
    }
  }
  const found: { position: number; score: number }[] = []
  for (const position of touched) {
    if (scores[position] < best * MIN_SHARED_WEIGHT) continue
    const text = cards[textCards[position]].textKey ?? ""
    let score = scores[position]
    for (const word of common) if (holdsWord(text, word)) score += COMMON_WORD_WEIGHT
    found.push({
      position,
      score: score / (1 + 1.2 * (0.25 + (0.75 * text.length) / averageTextLength)),
    })
  }
  found.sort((a, b) => b.score - a.score || a.position - b.position)
  const related: number[] = []
  for (const { position } of found) {
    if (related.length === RANKED_DEPTH) break
    if (keep(position)) related.push(position)
  }
  return related
}

/** why: an effect's name, the printed phrase and shared words each find cards the others miss, so a card ranked high by several leads. */
function combined(rankings: readonly { positions: readonly number[]; weight: number }[]) {
  const scores = new Map<number, number>()
  for (const { positions, weight } of rankings)
    positions.slice(0, RANKED_DEPTH).forEach((position, at) => {
      scores.set(position, (scores.get(position) ?? 0) + weight / (RANK_SMOOTHING + at + 1))
    })
  return [...scores].sort(([a, x], [b, y]) => y - x || a - b).map(([position]) => position)
}

export function cardsWithText(
  magicCards: MagicCards,
  search: MagicSearch,
  shown: ReadonlySet<string>,
  limit = TYPING_RESULTS,
): TextMatch[] {
  const key = textSearchKey(search.text)
  if (key.length < MIN_TEXT_SEARCH || magicCards.textIndex.size === 0) return []
  const { cards, textCards } = magicCards
  const cardAt = (position: number) => cards[textCards[position]]
  const words = key.split(" ")
  const { effects, rest } =
    magicCards.effectIndex.size > 0 ? namedEffects(words) : { effects: [], rest: [] }
  const limits = effects.length > 0 ? rest.flatMap((word) => limitOf(word) ?? []) : []
  const details = rest.filter((word) => !FILLER.has(word) && !limitOf(word))
  const keep = (position: number) => {
    const card = cardAt(position)
    return (
      !shown.has(card.name) && limits.every((fits) => fits(card)) && matchesSearch(card, search)
    )
  }
  const doing = effectPositions(magicCards, effects, details, keep)
  const { exact, others } = textPositions(magicCards, key, keep, Math.max(limit, RANKED_DEPTH))
  const ranked = combined([
    { positions: doing, weight: 1 },
    { positions: exact, weight: 1 },
    { positions: relatedPositions(magicCards, words, keep), weight: RELATED_WEIGHT },
  ])
  const answers = new Set([...doing, ...exact])
  const longestFirst = [...words].sort((a, b) => b.length - a.length)
  return [...new Set([...ranked, ...[...doing, ...exact].sort((a, b) => a - b), ...others])]
    .slice(0, limit)
    .map((position) => {
      const card = cardAt(position)
      const text = card.textKey ?? ""
      const phrase = holdsWord(text, key)
        ? key
        : (effects.map((id) => cardEffectPhrase(card, id)).find(Boolean) ??
          longestFirst.find((word) => holdsWord(text, word)) ??
          "")
      return { card, excerpt: excerpt(text, phrase), phrase, printed: answers.has(position) }
    })
}

/** why: a guess at a misspelled name is noise above cards that do what a correctly spelled search describes. */
function describesCards(
  magicCards: MagicCards,
  nameIndex: CardNameIndex | undefined,
  text: string,
) {
  const words = textSearchKey(text).split(" ")
  return (
    words.length > MOST_NAME_GUESS_WORDS &&
    words.every((word) => wordsStarting(magicCards.textWords, stemRuleWord(word)).length > 0) &&
    !(nameIndex && firstUnambiguousCardName(nameIndex, [text]))
  )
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

  const found = cardsHoldingWords(magicCards, words, search, limit)
  const guessed = found.length === 0
  if (guessed && describesCards(magicCards, nameIndex, search.text)) {
    const text = cardsWithText(magicCards, search, new Set(), limit)
    if (text.length > 0) return { named: [], found, text }
  }
  const named = (
    nameIndex && words.length
      ? searchCardNames(nameIndex, search.text, NAME_MATCHES, (name) =>
          popularityRank(magicCards.byName.get(name), magicCards.knowsPopularity),
        )
      : []
  )
    .flatMap((name) => magicCards.byName.get(name) ?? [])
    .filter((card) => matchesSearch(card, search))
  const text = cardsWithText(
    magicCards,
    search,
    new Set([...(guessed ? [] : named), ...found].map((card) => card.name)),
    limit,
  )
  const namesCard = named.length > 0 && textSearchKey(named[0].name) === textSearchKey(search.text)
  const printed =
    guessed && !namesCard ? text.filter((match) => match.printed).map(({ card }) => card) : []
  const lead = new Set(printed.map((card) => card.name))
  return { named: [...printed, ...named.filter((card) => !lead.has(card.name))], found, text }
}
