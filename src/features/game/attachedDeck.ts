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
  type GuestDeck,
} from "@/features/decks/guestDeck"
import { chosenDeckCards } from "@/features/stats/deckChoices"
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

/** why: the board reads only what this device already holds, the cached shelf and version lists or a device deck, so opening a seat never waits on the network. A deck neither holds (shared, or not cached yet) has no summary. */
export function attachedDeck(
  account: LocalGameAccount | undefined,
  guestDecks: readonly GuestDeck[],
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
    const latest = deckVersionId === deck.latestVersionId
    // why: the shelf counts and covers only the latest version, so an older attached version reads its cached list.
    const cards = latest
      ? undefined
      : chosenDeckCards({ versionId: deckVersionId, name: deck.name, system: game }, ownerId)
    return {
      routeId: deck._id,
      name: deck.name,
      game,
      cover: latest
        ? { source: deck.coverImageUrl }
        : cards && deckCoverFromCards(game, deck.format, cards),
      meta: deckMeta({
        game,
        format: deck.format,
        version: deck.versions.length > 1 ? version?.versionNumber : undefined,
        cards: latest
          ? deck.cardQuantity
          : cards?.reduce((total, card) => total + card.quantity, 0),
        record: deck.keyRecord ?? deck.record,
      }),
    }
  }
  if (!deckKey) return undefined
  const local = guestDecks.find((guest) => (guest.deckKey ?? guest.localId) === deckKey)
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
