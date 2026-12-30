import { withPrinting } from "./useChangePrinting"

it("moves a Pokémon deck card to the printing's own card, so its details load", () => {
  const moved = withPrinting<Parameters<typeof withPrinting>[0]>(
    { name: "Snorlax", cardId: "df-10", printingId: "df-10", providerCardId: "df-10" },
    {
      game: "pokemon",
      printingId: "b2-30",
      cardId: "b2-30",
      name: "Snorlax",
      nameNormalized: "snorlax",
      setCode: "b2",
      collectorNumber: "30",
      finishes: ["nonfoil"],
    },
  )
  expect(moved).toMatchObject({ cardId: "b2-30", printingId: "b2-30", providerCardId: "b2-30" })
  expect(moved.scryfallId).toBeUndefined()
})
