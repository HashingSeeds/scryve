import type { ConvexReactClient } from "convex/react"

import {
  createBinder,
  deleteBinderKeepingCards,
  listBinders,
} from "@/features/collection/collectionStore"

import { deleteAccountDeck, deleteLocalDeck } from "./deleteDeck"
import type { Id } from "../../../convex/_generated/dataModel"

const deckId = "deck1" as Id<"decks">

function client(online: boolean) {
  return {
    url: "https://test.convex.cloud",
    mutation: jest.fn().mockResolvedValue(null),
    connectionState: () => ({ isWebSocketConnected: online }),
  } as unknown as ConvexReactClient & { mutation: jest.Mock }
}

it("keeps a deck's box when the deck left this device after it was picked", () => {
  const box = createBinder({ kind: "deck", name: "Goblins" })
  expect(() => deleteLocalDeck({ localId: "synced", deckKey: box.id })).toThrow()
  expect(listBinders("deck")).toHaveLength(1)
  deleteBinderKeepingCards(box.id)
})

it("keeps a deck's box when the deck can't be deleted offline", async () => {
  const box = createBinder({ kind: "deck", name: "Elves" })
  const offline = client(false)
  await expect(deleteAccountDeck(offline, "owner", { deckId, deckKey: box.id })).rejects.toThrow()
  expect(offline.mutation).not.toHaveBeenCalled()
  expect(listBinders("deck")).toHaveLength(1)

  const online = client(true)
  await deleteAccountDeck(online, "owner", { deckId, deckKey: box.id })
  expect(online.mutation).toHaveBeenCalledTimes(1)
  expect(listBinders("deck")).toEqual([])
})
