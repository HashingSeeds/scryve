import { useEffect, useState } from "react"

import { normalizePrintingName } from "@/features/collection/cardPricing"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { searchCardNames } from "./cardNameMatch"
import { useCardNameIndex } from "./useCardNameIndex"

// why: without `ready`, a name index still loading reads as "nothing in the catalog matches".
export function useCatalogSuggestions(game: string, query: string, enabled: boolean) {
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const index = useCardNameIndex(game, deviceId, enabled && query.trim().length >= 3)
  const [state, setState] = useState<{ ready: boolean; suggestions: CatalogPrinting[] }>({
    ready: false,
    suggestions: [],
  })
  useEffect(() => {
    if (!enabled || !index) {
      setState({ ready: false, suggestions: [] })
      return
    }
    // why: one suggestion per card — the catalog stores every printing, and a deck wants a card, not a set.
    const cards = new Map<string, CatalogPrinting>()
    for (const name of searchCardNames(index, query, 8)) {
      for (const printing of catalogDb.findPrintingsByName(game, normalizePrintingName(name))) {
        if (!cards.has(printing.cardId)) cards.set(printing.cardId, printing)
      }
    }
    setState({ ready: true, suggestions: [...cards.values()] })
  }, [enabled, game, index, query])
  return state
}
