import { systemCommerceCapabilities } from "./systemCapabilities"

it("enables Gundam scanning and prices at printing level", () => {
  expect(systemCommerceCapabilities("gundam")).toMatchObject({
    printingsAndPrices: true,
    scanning: true,
    scanProfile: "gundam",
    printingLevelIdentity: true,
    finishes: ["nonfoil", "foil"],
    stores: ["tcgplayer"],
    tcgplayer: { categoryId: 86, searchSlug: "gundam-card-game" },
  })
})
