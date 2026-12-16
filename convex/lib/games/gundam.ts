import type { BulkDataset } from "./cards"
import type { DeckListRules } from "./decks"

// why: a null version keeps Gundam's dataset sync cron a no-op until a real card catalog lands; a non-null version with no cards would fail the sync.
export const GUNDAM_DATASET = {
  version: async () => null,
  load: async () => [],
} satisfies BulkDataset

const CARD_CODE = /\b([A-Z]{1,4}\d{0,2}-\d{3})\b/i

export const GUNDAM_DECK_LIST = {
  sectionHeadings: {
    main: ["deck", "main", "main deck", "unit", "pilot", "command", "base"],
  },
  rejectAmbiguousName: true,
  reference: (reference) => {
    const match = CARD_CODE.exec(reference)
    if (match) {
      return {
        name: reference.trim(),
        providerCardId: match[1].toUpperCase(),
        key: match[1].toLowerCase(),
      }
    }
    return { name: reference.trim(), key: reference.trim().toLowerCase() }
  },
} satisfies DeckListRules
