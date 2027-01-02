import { GUNDAM_CARD_DATASET } from "./gundamCards"

afterEach(() => jest.restoreAllMocks())

const listing = (productId: number, name: string, extended: Record<string, string>) => ({
  productId,
  name,
  imageUrl: `https://images.example/${productId}.jpg`,
  extendedData: Object.entries(extended).map(([key, value]) => ({ name: key, value })),
})

it("builds one Gundam card from its listings, with the plain printing's name and every stat they hold", async () => {
  const products = [
    listing(2, "Gundam (LR++)", { "Number": "GD01-001", "Hit Points": "4" }),
    listing(1, "Gundam", {
      "Number": "GD01-001",
      "CardType": "Unit",
      "Color": "Blue",
      "Attack Points": "5",
      "Trait": "(Earth Federation) (White Base Team)",
      "Zone": "Space;Earth",
      "Description": "[Repair 2] (At the end of your turn.)<br>\r\nIt gains [High Manuever].",
    }),
    listing(3, "Booster Box", {}),
  ]
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    Response.json({
      results: String(input).endsWith("/groups")
        ? [{ groupId: 7, name: "Newtype Rising" }]
        : products,
    }),
  )

  const cards = (await GUNDAM_CARD_DATASET.fetch()).load()

  expect(cards).toHaveLength(1)
  expect(cards[0]).toMatchObject({ cardId: "GD01-001", name: "Gundam", category: "Unit" })
  expect(cards[0].printings[0]).toMatchObject({ printingId: "tcg:1", setCode: "gd01" })
  expect(Object.fromEntries(cards[0].facets.map(({ key, value }) => [key, value]))).toEqual({
    color: "Blue",
    ap: "5",
    hp: "4",
    zone: "Space, Earth",
    traits: "Earth Federation, White Base Team",
    keywords: "Repair, High-Maneuver",
  })
})
