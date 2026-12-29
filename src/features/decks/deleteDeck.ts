import type { ConvexReactClient } from "convex/react"

import { deleteBinderKeepingCards } from "@/features/collection/collectionStore"
import { translate } from "@/i18n/translate"

import { isDeckSyncEnabled } from "./decksSync"
import { getDeckMetadataWriteController } from "./decksSyncWrites"
import { deleteGuestDeck, loadGuestDeck } from "./guestDeck"
import { isLocalDeckSyncing } from "./localDeckSync"
import { forgetLocalDraft } from "./savedDeckDrafts"
import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"

export function deleteLocalDeck({ localId, deckKey }: { localId: string; deckKey?: string }) {
  if (isLocalDeckSyncing(localId)) throw new Error(translate("decks:actions.editsSyncing"))
  // why: a deck that finished syncing after it was picked now belongs to the account, and its box must stay with it.
  if (!loadGuestDeck(localId)) throw new Error(translate("decks:guestStorage.deleteFailed"))
  deleteGuestDeck(localId)
  deleteBinderKeepingCards(deckKey ?? localId)
  forgetLocalDraft(localId)
}

export async function deleteAccountDeck(
  client: ConvexReactClient,
  ownerId: string,
  { deckId, deckKey }: { deckId: Id<"decks">; deckKey?: string },
) {
  const writes = isDeckSyncEnabled() ? getDeckMetadataWriteController(client, ownerId) : undefined
  if (writes?.getSnapshot().metadata.some((deck) => deck.deckId === deckId)) writes.remove(deckId)
  else {
    // why: a mutation sent offline never settles, which would leave the delete dialog busy until the network returns.
    if (!client.connectionState().isWebSocketConnected)
      throw new Error(translate("account:cloud.reconnect"))
    await client.mutation(api.decks.archive, { deckId })
  }
  if (deckKey) deleteBinderKeepingCards(deckKey)
}
