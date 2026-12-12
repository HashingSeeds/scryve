import { hasUncommonPrinting } from "@/features/collection/cardPricing"

import type { CommanderSelectionDetails } from "./commanderSelection"
import type { MagicCards } from "./localMagicSearch"
import { loadedMagicCards } from "./useMagicCards"

/** why: picker, dialog, editor, and deck checks share one uncommon-printing signal so common reprints work even when the collection catalog is cold. */
export function cardHasUncommonPrinting(
  game: string,
  card: { name: string; oracleId?: string; cardId?: string },
  details?: Pick<
    CommanderSelectionDetails,
    "rarity" | "pauperCommanderLegality" | "hasUncommonPrinting"
  >,
  magicCards?: MagicCards,
): boolean {
  const cards = magicCards ?? loadedMagicCards?.()
  return (
    details?.rarity === "uncommon" ||
    details?.pauperCommanderLegality === "restricted" ||
    details?.hasUncommonPrinting === true ||
    details?.hasUncommonPrinting === "true" ||
    cards?.byName.get(card.name)?.rarity === "uncommon" ||
    hasUncommonPrinting(game, card)
  )
}
