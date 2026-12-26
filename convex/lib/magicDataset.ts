import type { KeywordReminderMap, LocalCard } from "./localCards"
import { type CardReference, normalizeScryfallCard, objectRecord } from "./scryfall"
import { LEGALITY_FORMATS } from "./systems"

export const MAGIC_DATASET_URL = "https://ygo-images.scryve.sow.care/datasets/mtg/cards.json"
export const MAGIC_RULINGS_PATH = "/datasets/mtg/rulings.jsonl"
export const MAGIC_RULINGS_URL = `https://ygo-images.scryve.sow.care${MAGIC_RULINGS_PATH}`

export type MagicCardRuling = { publishedAt: string; comment: string }
export type MagicCardRulingsEntry = { oracleId: string; rulings: MagicCardRuling[] }

const MAX_RULINGS_PER_CARD = 100

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

export function addOfficialBulkRuling(
  byOracle: Map<string, MagicCardRuling[]>,
  value: unknown,
): boolean {
  const ruling = objectRecord(value)
  if (!ruling || ruling.source !== "wotc") return false
  const oracleId = nonEmptyString(ruling.oracle_id)
  const publishedAt = nonEmptyString(ruling.published_at)
  const comment = nonEmptyString(ruling.comment)
  if (!oracleId || !publishedAt || !comment) return false
  const list = byOracle.get(oracleId) ?? []
  list.push({ publishedAt, comment })
  byOracle.set(oracleId, list)
  return true
}

export function finalizeMagicRulings(
  byOracle: ReadonlyMap<string, readonly MagicCardRuling[]>,
): MagicCardRulingsEntry[] {
  const oracleIds = [...byOracle.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const entries: MagicCardRulingsEntry[] = []
  for (const oracleId of oracleIds) {
    const sorted = [...(byOracle.get(oracleId) ?? [])].sort((a, b) =>
      a.publishedAt < b.publishedAt ? -1 : a.publishedAt > b.publishedAt ? 1 : 0,
    )
    const seen = new Set<string>()
    const unique: MagicCardRuling[] = []
    for (const ruling of sorted) {
      const key = `${ruling.publishedAt}\u0000${ruling.comment}`
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(ruling)
      if (unique.length >= MAX_RULINGS_PER_CARD) break
    }
    if (unique.length > 0) entries.push({ oracleId, rulings: unique })
  }
  return entries
}

export function encodeMagicRulings(version: string, entries: readonly MagicCardRulingsEntry[]) {
  return [JSON.stringify({ version }), ...entries.map((entry) => JSON.stringify(entry))].join("\n")
}

export function magicRulingsVersion(header: string): string {
  const version = objectRecord(JSON.parse(header))?.version
  if (typeof version !== "string") throw new Error("Magic rulings file is missing its version")
  return version
}

export function decodeMagicRulingsEntry(line: string): MagicCardRulingsEntry | undefined {
  const entry = objectRecord(JSON.parse(line))
  if (
    !entry ||
    typeof entry.oracleId !== "string" ||
    !entry.oracleId ||
    !Array.isArray(entry.rulings)
  )
    return undefined
  const rulings: MagicCardRuling[] = []
  for (const item of entry.rulings) {
    const ruling = objectRecord(item)
    if (typeof ruling?.publishedAt === "string" && typeof ruling.comment === "string") {
      rulings.push({ publishedAt: ruling.publishedAt, comment: ruling.comment })
    }
  }
  return rulings.length > 0 ? { oracleId: entry.oracleId, rulings } : undefined
}

/** why: the filter fields live only in the dataset, so Convex's stored card shape is unchanged. */
export type MagicDatasetCard = Omit<
  CardReference,
  "oracleText" | "commanderRulesUpdatedAt" | "pauperCommanderLegality"
> & {
  manaValue?: number
  toughness?: string
  /** why: absent means a file built before legality shipped, so search asks Scryfall instead of finding no legal cards. */
  legalFormats?: string[]
  edhrecRank?: number
  textKey?: string
}

export type MagicDataset = {
  version: string
  cards: MagicDatasetCard[]
  textIndex?: Record<string, string>
  effectIndex?: Record<string, string>
}

/**
 * why: the dataset ships in this order, so the app only checks it on load instead of sorting
 * 30k cards on the JS thread.
 */
export function compareCardNames(a: { name: string }, b: { name: string }) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

const NON_DECK_LAYOUTS = new Set([
  "token",
  "double_faced_token",
  "emblem",
  "art_series",
  "vanguard",
  "scheme",
  "planar",
])

const PAPER_FORMATS = [
  "standard",
  "pioneer",
  "modern",
  "legacy",
  "vintage",
  "commander",
  "pauper",
  "oldschool",
  "premodern",
  "predh",
  "paupercommander",
  "oathbreaker",
  "duel",
  "future",
]

/**
 * why: a joke, playtest or digital card is dropped only when no paper format allows it, since
 * Unfinity's black-bordered cards are legal. Legality alone can't decide: a new release is legal
 * nowhere until its legal date.
 */
function outsidePaperDecks(raw: Record<string, unknown>, keepMeldResults: boolean) {
  const legalities = objectRecord(raw.legalities)
  const parts = Array.isArray(raw.all_parts) ? raw.all_parts.map(objectRecord) : []
  const promoTypes = Array.isArray(raw.promo_types) ? raw.promo_types : []
  const meldResult = parts.some(
    (part) => part?.component === "meld_result" && part.name === raw.name,
  )
  const unusual =
    raw.set_type === "funny" ||
    raw.border_color === "silver" ||
    raw.security_stamp === "acorn" ||
    promoTypes.includes("playtest") ||
    raw.digital === true
  const paperLegal = PAPER_FORMATS.some(
    (format) => legalities?.[format] !== undefined && legalities[format] !== "not_legal",
  )
  return (meldResult && !keepMeldResults) || (unusual && !paperLegal)
}

export function textSearchKey(text: string) {
  // why: Unicode normalization costs about a millisecond a call on Hermes, and typed searches are ASCII.
  const folded = /[^\x00-\x7f]/.test(text) ? text.normalize("NFD").replace(/\p{M}/gu, "") : text
  return folded
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

const COMMON_WORD_CARDS = 4000

/** why: building this from 600k words of card text takes seconds on a phone, so the weekly file ships each word's cards as base-36 gaps between indexes, or "" for a common word. */
export function magicTextIndex(cards: readonly MagicDatasetCard[]): Record<string, string> {
  const holders = new Map<string, number[]>()
  cards.forEach((card, index) => {
    for (const word of new Set(card.textKey?.split(" "))) {
      const list = holders.get(word) ?? []
      list.push(index)
      holders.set(word, list)
    }
  })
  return Object.fromEntries(
    [...holders].map(([word, list]) => [
      word,
      list.length > COMMON_WORD_CARDS ? "" : encodeCardList(list),
    ]),
  )
}

export function encodeCardList(indexes: readonly number[]) {
  return indexes.map((index, at) => (index - (indexes[at - 1] ?? 0)).toString(36)).join(",")
}

export function textIndexCards(list: string) {
  let index = 0
  return list.split(",").map((gap) => (index += parseInt(gap, 36)))
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export function extractKeywordReminder(oracleText: string, keyword: string): string | undefined {
  const clean = keyword.trim()
  if (!clean || !oracleText) return undefined
  const escaped = escapeRegExp(clean)
  const actionMatch = oracleText.match(new RegExp(`\\((To ${escaped}\\b[^()]{15,400})\\)`, "i"))
  if (actionMatch) return actionMatch[1].trim()
  // why: only accept free-text parameters when the keyword itself ends in a preposition (e.g. "Partner with", "Hexproof from"), so plain "Partner" cannot grab "Partner with <name>" reminder text.
  const parameterPattern = /\b(?:from|with)$/i.test(clean)
    ? `(?:\\s+[^\\n.():]{1,35})?`
    : `(?:\\u2014[^\\n.()]{1,35}|\\s+(?:(?:\\{[^}]+\\})+|\\d+|X)(?:\\s*,\\s*[^\\n.()]{1,30})?)?`
  const abilityMatch = oracleText.match(
    new RegExp(`(?:^|[\\n,;]\\s*)${escaped}${parameterPattern}\\s*\\(([^()]{15,400})\\)`, "i"),
  )
  return abilityMatch?.[1].trim()
}

export function buildMagicKeywordReminders(
  cards: readonly Pick<LocalCard, "name" | "keywords" | "oracleText">[],
): KeywordReminderMap {
  const canonicalNames = new Map<string, string>()
  const counts = new Map<string, Map<string, { count: number; cardName: string }>>()
  for (const card of cards) {
    if (!card.keywords || !card.oracleText) continue
    const cardKeywords = card.keywords
      .split("\n")
      .map((entry) => entry.trim())
      .filter(Boolean)
    const lowerKeywords = cardKeywords.map((entry) => entry.toLowerCase())
    for (const keyword of cardKeywords) {
      const key = keyword.toLowerCase()
      if (/\b(?:from|with)$/i.test(key)) continue
      if (lowerKeywords.some((other) => other !== key && other.startsWith(`${key} `))) continue
      const reminder = extractKeywordReminder(card.oracleText, keyword)
      if (!reminder) continue
      if (!canonicalNames.has(key)) canonicalNames.set(key, keyword)
      let variants = counts.get(key)
      if (!variants) {
        variants = new Map()
        counts.set(key, variants)
      }
      const existing = variants.get(reminder)
      if (existing) existing.count += 1
      else variants.set(reminder, { count: 1, cardName: card.name })
    }
  }
  const result: KeywordReminderMap = {}
  for (const [key, variants] of [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [text, meta] = [...variants.entries()].sort(
      (a, b) => b[1].count - a[1].count || a[0].length - b[0].length,
    )[0]
    result[canonicalNames.get(key) ?? key] = { text, cardName: meta.cardName }
  }
  return result
}

function faceDetailsWithoutOracleText(faceDetails: string): string {
  const faces: unknown = JSON.parse(faceDetails)
  if (!Array.isArray(faces)) return faceDetails
  return JSON.stringify(
    faces.map((face) => {
      const { oracleText: _oracleText, ...rest } = objectRecord(face) ?? {}
      return rest
    }),
  )
}

function deckCard(value: unknown, keepMeldResults = false) {
  const raw = objectRecord(value)
  if (!raw) return null
  if (typeof raw.layout === "string" && NON_DECK_LAYOUTS.has(raw.layout)) return null
  if (raw.set_type === "memorabilia" || outsidePaperDecks(raw, keepMeldResults)) return null
  const card = normalizeScryfallCard(raw)
  return card && { raw, card }
}

export function magicLocalCard(value: unknown): LocalCard | null {
  const found = deckCard(value, true)
  if (!found) return null
  const { raw, card } = found
  return {
    cardId: card.scryfallId,
    oracleId: card.oracleId,
    name: card.name,
    ...(typeof raw.edhrec_rank === "number" ? { rank: raw.edhrec_rank } : {}),
    imageUrl: card.imageUrl,
    smallImageUrl: card.smallImageUrl,
    manaCost: card.manaCost,
    typeLine: card.typeLine,
    oracleText: card.oracleText,
    faceDetails: card.faceDetails,
    keywords: card.keywords,
    colorIdentity: card.colorIdentity,
  }
}

export function magicDatasetCard(value: unknown): MagicDatasetCard | null {
  const found = deckCard(value)
  if (!found) return null
  const { raw, card } = found
  const {
    oracleText,
    commanderRulesUpdatedAt: _commanderRulesUpdatedAt,
    pauperCommanderLegality: _pauperCommanderLegality,
    faceDetails,
    ...rest
  } = card
  const firstFace = Array.isArray(raw.card_faces) ? objectRecord(raw.card_faces[0]) : null
  const toughness = [firstFace?.toughness, raw.toughness].find(
    (value): value is string => typeof value === "string" && value.length > 0,
  )
  const textKey = oracleText && textSearchKey(oracleText.replace(/ ?\([^()]*\)/g, ""))
  const legalities = objectRecord(raw.legalities)
  const legalFormats = LEGALITY_FORMATS.filter(
    (format) => legalities?.[format] === "legal" || legalities?.[format] === "restricted",
  )
  return {
    ...rest,
    ...(faceDetails === undefined
      ? {}
      : { faceDetails: faceDetailsWithoutOracleText(faceDetails) }),
    ...(typeof raw.cmc === "number" ? { manaValue: raw.cmc } : {}),
    ...(toughness ? { toughness } : {}),
    ...(typeof raw.edhrec_rank === "number" ? { edhrecRank: raw.edhrec_rank } : {}),
    ...(textKey ? { textKey } : {}),
    legalFormats,
  }
}
