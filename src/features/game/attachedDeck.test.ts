import { DeckSyncRepository, type MineDeck } from "@/features/decks/decksSync"
import { clearGuestDecks, loadGuestDecks, saveGuestDeck } from "@/features/decks/guestDeck"

import { attachedDeck } from "./attachedDeck"
import type { Id } from "../../../convex/_generated/dataModel"

const deploymentUrl = "https://attached.test"
const version = (n: number) => ({ _id: `v${n}`, versionNumber: n })
const shelfDeck = {
  _id: "deck-1",
  name: "Atraxa",
  format: "commander",
  game: "mtg",
  latestVersionId: "v2",
  versions: [version(1), version(2)],
  coverImageUrl: "https://img.test/atraxa.jpg",
  cardQuantity: 100,
} as unknown as MineDeck

beforeEach(() => {
  new DeckSyncRepository("owner", undefined, deploymentUrl).saveShelf([shelfDeck])
  clearGuestDecks()
})

const synced = (deckVersionId: string) =>
  attachedDeck(
    { ownerId: "owner", deckVersionId: deckVersionId as Id<"deckVersions"> },
    [],
    deploymentUrl,
  )

it("summarizes the latest version of a cached deck from the shelf", () => {
  expect(synced("v2")).toEqual({
    routeId: "deck-1",
    name: "Atraxa",
    game: "mtg",
    cover: { source: "https://img.test/atraxa.jpg" },
    meta: "Version 2 · 100/100",
  })
})

it("keeps an older version whose list is not cached, without a count or cover", () => {
  expect(synced("v1")).toMatchObject({ routeId: "deck-1", meta: "Version 1", cover: undefined })
})

it("has no summary for a deck this device has not cached", () => {
  expect(synced("v9")).toBeUndefined()
})

it("summarizes a device deck by its key", () => {
  const local = saveGuestDeck(
    {
      name: "Elves",
      format: "commander",
      game: "mtg",
      cards: [{ name: "Llanowar Elves", quantity: 1 }],
    },
    { deckKey: "elves" },
  )
  expect(attachedDeck({ ownerId: "device_abc", deckKey: "elves" }, loadGuestDecks())).toMatchObject(
    { name: "Elves", meta: "1/100", routeId: expect.stringContaining(local.localId) },
  )
})
