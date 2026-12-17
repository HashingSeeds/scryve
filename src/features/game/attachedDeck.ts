import { formatDeckSize } from "@/features/decks/deckAnalysis"
import { recordText } from "@/features/decks/deckCopy"
import { deckCoverFromCards, type DeckCover } from "@/features/decks/DeckCoverThumb"
import { DeckSyncRepository } from "@/features/decks/decksSync"
import { allRecord, type DeckStatsRecord } from "@/features/decks/deckStatLines"
import {
  guestDeckBringing,
  guestDeckPlayCards,
  guestDeckRouteId,
  guestDeckVersions,
  loadGuestDecks,
} from "@/features/decks/guestDeck"
import { formatRatio, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import type { LocalGameAccount } from "./types"
import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"
import { tracksResults } from "../../../convex/lib/systems"

export type AttachedDeck = {
  routeId: string
  name: string
  game: string
  cover?: DeckCover
  meta: string
}

function deckMeta({
  game,
  format,
  version,
  cards,
  record,
}: {
  game: string
  format: string
  version?: number
  cards?: number
  record?: DeckStatsRecord
}) {
  const size = game === DEFAULT_DECK_GAME ? formatDeckSize(format) : undefined
  const results = record && tracksResults(game) ? allRecord(record) : undefined
  return joinParts([
    version === undefined ? null : translate("decks:numberedVersion", { number: version }),
    cards === undefined
      ? null
      : size
        ? formatRatio(cards, size)
        : translate("decks:cardCount", { count: cards }),
    results?.games ? recordText(results) : null,
  ])
}

/** why: the board reads only what this device already holds, the cached shelf or a device deck, so opening a seat never waits on the network. A deck neither holds (shared, or not cached yet) has no summary. */
export function attachedDeck(
  account: LocalGameAccount | undefined,
  deploymentUrl = process.env.EXPO_PUBLIC_CONVEX_URL?.trim(),
): AttachedDeck | undefined {
  if (!account) return undefined
  const { deckVersionId, deckKey, ownerId } = account
  if (deckVersionId) {
    const deck = new DeckSyncRepository(ownerId, undefined, deploymentUrl)
      .loadShelf()
      .find(({ versions }) => versions.some(({ _id }) => _id === deckVersionId))
    if (!deck) return undefined
    const game = deck.game ?? DEFAULT_DECK_GAME
    const version = deck.versions.find(({ _id }) => _id === deckVersionId)
    return {
      routeId: deck._id,
      name: deck.name,
      game,
      cover: { source: deck.coverImageUrl },
      meta: deckMeta({
        game,
        format: deck.format,
        version: deck.versions.length > 1 ? version?.versionNumber : undefined,
        // why: the shelf counts only the latest version's cards.
        cards: deckVersionId === deck.latestVersionId ? deck.cardQuantity : undefined,
        record: deck.keyRecord ?? deck.record,
      }),
    }
  }
  if (!deckKey) return undefined
  const local = loadGuestDecks().find((guest) => (guest.deckKey ?? guest.localId) === deckKey)
  if (!local) return undefined
  const game = local.deck.game ?? DEFAULT_DECK_GAME
  const cards = guestDeckPlayCards(local)
  return {
    routeId: guestDeckRouteId(local.localId),
    name: local.deck.name,
    game,
    cover: deckCoverFromCards(game, local.deck.format, cards),
    meta: deckMeta({
      game,
      format: local.deck.format,
      version: guestDeckVersions(local).length > 1 ? guestDeckBringing(local) : undefined,
      cards: cards.reduce((total, card) => total + card.quantity, 0),
    }),
  }
}
