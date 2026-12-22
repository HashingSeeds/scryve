import { normalizePrintingName } from "@/features/collection/cardPricing"

import { cardSection, type DeckCard } from "./deckCards"

export function matchesScan(
  card: Pick<DeckCard, "name" | "cardId">,
  name: string,
  cardId?: string,
) {
  return cardId && card.cardId
    ? card.cardId.toLowerCase() === cardId.toLowerCase()
    : normalizePrintingName(card.name) === normalizePrintingName(name)
}

export type DeckScanSlot =
  | { kind: "slot"; section: string; nth: number; of: number }
  | { kind: "extra"; section: string | undefined; replaced?: { name: string; section: string } }

/** why: open slots are derived, not stored, so a copy moved out of the deck reopens its slot with no bookkeeping. */
export function deckScanSlot({
  cards,
  sections,
  name,
  cardId,
  inPlace,
  extra,
}: {
  cards: readonly DeckCard[]
  sections: readonly string[]
  name: string
  cardId?: string
  inPlace: number
  extra: string | undefined
}): DeckScanSlot {
  let before = inPlace
  for (const section of sections) {
    const of = cards
      .filter((card) => cardSection(card) === section && matchesScan(card, name, cardId))
      .reduce((total, card) => total + card.quantity, 0)
    if (before < of) return { kind: "slot", section, nth: before + 1, of }
    before -= of
  }
  return { kind: "extra", section: extra }
}
