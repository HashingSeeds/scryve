import type { FunctionReturnType } from "convex/server"

import type { CollectionGame } from "@/features/collection/systemCapabilities"

import type { api } from "../../../convex/_generated/api"
import { cardTypeSection } from "../../../convex/lib/games/deckSections"

type RemoteCard = FunctionReturnType<typeof api.cards.search>[number]
export type PrintingCard = Omit<Extract<RemoteCard, { cardId: string }>, "game"> & {
  game: CollectionGame
}
export type SearchCard = RemoteCard | PrintingCard

// why: the deck screen's inline search adds through this too, so an Extra Deck card or Leader lands in its own section there as well.
export function searchCardEntry(game: string, card: SearchCard, to: string) {
  return {
    name: card.name,
    quantity: 1,
    section: "scryfallId" in card ? to : (to === "main" && cardTypeSection(game, card)) || to,
    imageUrl: card.imageUrl,
    smallImageUrl: card.smallImageUrl,
    ...("scryfallId" in card
      ? { scryfallId: card.scryfallId, oracleId: card.oracleId }
      : {
          game: card.game,
          cardId: card.cardId,
          printingId: card.printingId,
          providerCardId: card.providerCardId,
          identityNamespace: card.identityNamespace,
          category: card.category,
        }),
  }
}
