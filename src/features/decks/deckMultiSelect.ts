import { bestRetailCentsForIds, resolveCardPrintings } from "@/features/collection/cardPricing"
import { resolveDeckCardRowMeta } from "@/features/collection/cardRowMeta"
import { computeDeckOwnership } from "@/features/collection/deckOwnership"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { addMissingToToBuy } from "@/features/collection/toBuyStore"
import { localizedDeckSections } from "@/features/game/playSystems"
import { translate } from "@/i18n/translate"

import {
  cardSection,
  deckCardFields,
  MAX_CARD_COPIES,
  printingKey,
  totalQuantity,
  type DeckCard,
} from "./deckCards"
import type { DeckSection } from "../../../convex/lib/deckGames"
import { MAX_DECK_CARDS } from "../../../convex/lib/policy"
import { formatDefinition } from "../../../convex/lib/systems"

function singleCardSections(game: string, format: string): ReadonlySet<string> {
  const rules = formatDefinition(game, format)?.rules ?? []
  const ids = new Set<string>()
  for (const rule of rules) {
    if (rule.kind === "size" && rule.sections.length === 1 && rule.max === 1) {
      ids.add(rule.sections[0])
    }
  }
  return ids
}

export function validMoveSections(
  game: string,
  format: string,
  selectedCards: readonly DeckCard[],
): DeckSection[] {
  if (selectedCards.length === 0) return []
  const sections = localizedDeckSections(game, format)
  const singleOnly = totalQuantity(selectedCards) > 1 ? singleCardSections(game, format) : undefined
  return sections.filter((section) => {
    if (section.identity) return false
    if (singleOnly?.has(section.id)) return false
    return !selectedCards.every((card) => cardSection(card) === section.id)
  })
}

function normalizedCardForTarget(
  card: DeckCard,
  validIds: ReadonlySet<string>,
  fallbackSection: string,
): DeckCard {
  const current = cardSection(card)
  const section = validIds.has(current) ? current : fallbackSection
  const cleaned = deckCardFields(card)
  const board = section === "main" || section === "sideboard" ? section : undefined
  return {
    ...cleaned,
    section,
    board,
    commanderColor: undefined,
  }
}

export function mergeCardsIntoTargetDeck(
  targetCards: readonly DeckCard[],
  movingCards: readonly DeckCard[],
  targetDeck: { game: string; format: string },
): { cards: DeckCard[] } | { error: string } {
  const sections = localizedDeckSections(targetDeck.game, targetDeck.format)
  const singleOnly =
    totalQuantity(movingCards) > 1
      ? singleCardSections(targetDeck.game, targetDeck.format)
      : undefined
  const allowedSections = sections.filter(
    (section) => !section.identity && !singleOnly?.has(section.id),
  )
  const validIds = new Set(allowedSections.map((section) => section.id))
  const fallbackSection = validIds.has("main") ? "main" : (allowedSections[0]?.id ?? "main")

  const merged = new Map<string, DeckCard>()
  const order: string[] = []

  for (const card of targetCards) {
    const cleaned = deckCardFields(card)
    const key = printingKey(cleaned)
    const existing = merged.get(key)
    if (existing) {
      merged.set(key, { ...existing, quantity: existing.quantity + cleaned.quantity })
    } else {
      merged.set(key, cleaned)
      order.push(key)
    }
  }

  for (const card of movingCards) {
    if (card.quantity <= 0) continue
    const next = normalizedCardForTarget(card, validIds, fallbackSection)
    const key = printingKey(next)
    const existing = merged.get(key)
    if (existing) {
      if (existing.quantity + next.quantity > MAX_CARD_COPIES) {
        return { error: translate("decks:draft.copyLimit", { limit: MAX_CARD_COPIES }) }
      }
      merged.set(key, { ...existing, quantity: existing.quantity + next.quantity })
    } else {
      merged.set(key, next)
      order.push(key)
    }
  }

  if (order.length > MAX_DECK_CARDS) {
    return { error: translate("decks:draft.entryLimit", { limit: MAX_DECK_CARDS }) }
  }

  return { cards: order.map((key) => merged.get(key)!) }
}

export function addSelectedCardsToToBuy(game: CollectionGame, cards: readonly DeckCard[]): number {
  if (cards.length === 0) return 0
  const ownership = computeDeckOwnership(game, cards)
  if (ownership.items.length === 0) return 0
  const metaByCard = resolveDeckCardRowMeta(game, cards, ownership)
  const resolvedPrintings = resolveCardPrintings(
    game,
    ownership.items.map((item) => item.card),
  )
  const fallbackIds = ownership.items.map((item, index) => {
    const metaPrice = metaByCard.get(item.card)?.priceCents
    return metaPrice === undefined ? resolvedPrintings[index]?.printing?.printingId : undefined
  })
  const fallbackPrices = fallbackIds.some(Boolean)
    ? bestRetailCentsForIds(game, fallbackIds)
    : undefined

  return addMissingToToBuy(
    game,
    ownership.items.map((item, index) => {
      const resolved = resolvedPrintings[index]?.printing
      const printingId = resolved?.printingId ?? item.printingId
      const cardId = resolved?.cardId ?? (item.cardId.startsWith("name:") ? undefined : item.cardId)
      const priceCents = metaByCard.get(item.card)?.priceCents ?? fallbackPrices?.[index]
      return {
        name: item.name,
        printingId,
        cardId,
        setCode: resolved?.setCode,
        collectorNumber: resolved?.collectorNumber,
        quantity: item.missing > 0 ? item.missing : item.needed,
        priceCents,
      }
    }),
  )
}
