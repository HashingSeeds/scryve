import { normalizePrintingName } from "@/features/collection/catalogSync"

import { cardSection, type DeckCard } from "./deckCards"

export type DeckScanSlot =
  | { kind: "slot"; section: string; nth: number; of: number }
  | { kind: "extra"; section: string | undefined }

/** why: open slots are derived, not stored, so a copy moved out of the deck reopens its slot with no bookkeeping. */
export function deckScanSlot({
  cards,
  sections,
  name,
  inPlace,
  extra,
}: {
  cards: readonly DeckCard[]
  sections: readonly string[]
  name: string
  inPlace: number
  extra: string | undefined
}): DeckScanSlot {
  const key = normalizePrintingName(name)
  let before = inPlace
  for (const section of sections) {
    const of = cards
      .filter((card) => cardSection(card) === section && normalizePrintingName(card.name) === key)
      .reduce((total, card) => total + card.quantity, 0)
    if (before < of) return { kind: "slot", section, nth: before + 1, of }
    before -= of
  }
  return { kind: "extra", section: extra }
}
