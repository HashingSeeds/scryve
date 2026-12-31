import { normalizeCardName } from "./games/cards"
import { LEGALITY_FORMATS } from "./systems"

export type DeckFitCard = {
  name: string
  manaValue?: number
  typeLine?: string
  colorIdentity?: string
  legalFormats?: readonly string[]
}

export type DeckFitContext = {
  format: string
  identityColors?: readonly string[]
  excludedNames: ReadonlySet<string>
}

export type DeckFitFilters = {
  minManaValue?: number
  maxManaValue?: number
  types?: readonly string[]
  onlyDeckColors?: boolean
}

const TRACKED_FORMATS = new Set<string>(LEGALITY_FORMATS)

/** why: builds the deck-side constraints once so a list of owned cards checks against the same set. */
export function deckFitContext(deck: {
  format: string
  identityColors?: readonly string[]
  cards: readonly { name: string }[]
}): DeckFitContext {
  return {
    format: deck.format.trim().toLowerCase(),
    ...(deck.identityColors === undefined ? {} : { identityColors: deck.identityColors }),
    excludedNames: new Set(deck.cards.map((card) => normalizeCardName(card.name))),
  }
}

function typeWordMatches(typeLine: string, word: string) {
  const escaped = word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return escaped.length > 0 && new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i").test(typeLine)
}

function identityWithinDeck(colorIdentity: string, deckColors: readonly string[]) {
  const allowed = new Set(deckColors)
  return [...colorIdentity].every((color) => allowed.has(color))
}

/**
 * why: shared with the MCP tool now and app UI later, so a card fits when it is not already
 * in the deck, is legal in a tracked format, fits color identity, and matches filters.
 */
export function cardFitsDeck(
  card: DeckFitCard,
  context: DeckFitContext,
  filters: DeckFitFilters = {},
): boolean {
  if (context.excludedNames.has(normalizeCardName(card.name))) return false
  if (filters.onlyDeckColors !== false && context.identityColors !== undefined) {
    if (card.colorIdentity === undefined) return false
    if (!identityWithinDeck(card.colorIdentity, context.identityColors)) return false
  }
  if (filters.minManaValue !== undefined) {
    if (card.manaValue === undefined || card.manaValue < filters.minManaValue) return false
  }
  if (filters.maxManaValue !== undefined) {
    if (card.manaValue === undefined || card.manaValue > filters.maxManaValue) return false
  }
  for (const type of filters.types ?? []) {
    if (card.typeLine === undefined || !typeWordMatches(card.typeLine, type)) return false
  }
  if (TRACKED_FORMATS.has(context.format)) {
    if (card.legalFormats !== undefined && !card.legalFormats.includes(context.format)) return false
  }
  return true
}

/** why: cheaper first, then by name, so upgrade lists are deterministic across runtimes. */
export function compareDeckFitCards(left: DeckFitCard, right: DeckFitCard) {
  const leftMana = left.manaValue ?? Number.POSITIVE_INFINITY
  const rightMana = right.manaValue ?? Number.POSITIVE_INFINITY
  if (leftMana !== rightMana) return leftMana - rightMana
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
}
