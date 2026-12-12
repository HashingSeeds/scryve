import { renderHook, waitFor } from "@testing-library/react-native"

import { saveCardDetails } from "./cardDetailsCache"
import { cardDetailsKey, type DeckCard } from "./deckCards"
import { useDeckCardDetails } from "./useDeckCardDetails"

const mockQuery = jest.fn()
const mockClient = { query: mockQuery }
jest.mock("convex/react", () => ({ useConvex: () => mockClient }))
jest.mock("@/features/connected/useConvexOnline", () => ({ useConvexOnline: () => true }))

test("exposes details saved while a fetch was failing once the failure settles", async () => {
  const saved: DeckCard = { name: "Card B", quantity: 1, scryfallId: "saved-id" }
  const cards: DeckCard[] = [{ name: "Card A", quantity: 1, scryfallId: "missing-id" }, saved]
  mockQuery.mockImplementation(async () => {
    saveCardDetails({ [cardDetailsKey(saved, "mtg")]: { typeLine: "Creature" } })
    throw new Error("batch failed")
  })
  const { result } = renderHook(() => useDeckCardDetails("mtg", cards, true))
  expect(result.current.detailsFor(saved)).toBeUndefined()

  await waitFor(() => expect(result.current.detailsPending).toBe(false))
  expect(mockQuery).toHaveBeenCalled()
  expect(result.current.detailsFor(saved)).toMatchObject({ typeLine: "Creature" })
  expect(result.current.detailsFor(cards[0])).toBeUndefined()
})
