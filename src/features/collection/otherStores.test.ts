import { estimateDeckPrice } from "@/features/decks/deckVersionDiff"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { storage } from "@/utils/storage"

import {
  bestCardPrice,
  countedCents,
  summaryPrice,
  unitPrice,
  unitRetailCents,
} from "./cardPricing"
import { cardPriceText } from "./MissingPrice"
import { addToToBuy, listToBuy, setToBuyCondition, toBuyPrice } from "./toBuyStore"

const printing = (printingId: string, cardId: string, name: string): CatalogPrinting => ({
  game: "mtg",
  printingId,
  cardId,
  name,
  nameNormalized: name.toLowerCase(),
  setCode: "tst",
  collectorNumber: "1",
  finishes: ["nonfoil"],
})
const price = (
  printingId: string,
  source: CatalogPrice["source"],
  retailCents: number,
): CatalogPrice => ({
  game: "mtg",
  printingId,
  finish: "nonfoil",
  source,
  currency: "USD",
  retailCents,
  updatedAt: "2026-12-01T00:00:00Z",
})
const choose = (choice: string) => storage.set("collection.otherStorePrices", choice)
const copy = { printingId: "token", finish: "nonfoil", condition: "NM", language: "en" }

beforeEach(() => {
  storage.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("token", "c-token", "Goblin Token"),
      printing("ring-old", "c-ring", "Sol Ring"),
      printing("ring-new", "c-ring", "Sol Ring"),
    ],
    "1",
  )
  catalogDb.replacePrices("mtg", [
    price("token", "cardkingdom", 400),
    price("ring-old", "manapool", 50),
    price("ring-new", "tcgplayer", 150),
  ])
})

it.each([
  ["count", 400, "$4.00 at Card Kingdom"],
  ["show", 0, "$4.00 at Card Kingdom"],
  ["hide", 0, undefined],
])("applies %s to trades, scans, decks and the To buy list alike", (choice, cents, text) => {
  choose(choice)
  expect(unitRetailCents("mtg", copy)).toBe(cents)
  // why: the shown price is adjusted for condition whether or not it counts.
  expect(summaryPrice(unitPrice("mtg", { ...copy, condition: "LP" }))).toEqual({
    cents: 340,
    store: "cardkingdom",
  })
  expect(
    estimateDeckPrice("mtg", [
      { name: "Goblin Token", printingId: "token", quantity: 1, section: "main" },
    ]).totalCents,
  ).toBe(cents)

  const best = bestCardPrice(catalogDb.getPricesForPrinting("mtg", "token"))
  addToToBuy("mtg", {
    name: "Goblin Token",
    printingId: "token",
    quantity: 1,
    priceCents: best?.cents,
    priceStore: best?.store,
  })
  const saved = toBuyPrice(listToBuy("mtg")[0])
  expect(countedCents(saved) ?? 0).toBe(cents)
  expect(saved && cardPriceText(saved)).toBe(text)
})

it("prices a deck card from TCGplayer before another store's cheaper printing", () => {
  choose("count")
  expect(
    estimateDeckPrice("mtg", [{ name: "Sol Ring", quantity: 1, section: "main" }]).totalCents,
  ).toBe(150)
})

it("counts the chosen printing's own price, so a deck's total matches its row", () => {
  const deck = [{ name: "Sol Ring", printingId: "ring-old", quantity: 1, section: "main" }]
  choose("count")
  expect(estimateDeckPrice("mtg", deck).totalCents).toBe(50)
  choose("show")
  expect(estimateDeckPrice("mtg", deck).totalCents).toBe(150)
})

it("drops the store from a To buy card once TCGplayer prices it", () => {
  addToToBuy("mtg", { name: "Goblin Token", quantity: 1, priceCents: 400, priceStore: "manapool" })
  setToBuyCondition("mtg", listToBuy("mtg")[0].id, "LP", { cents: 300 })
  expect(toBuyPrice(listToBuy("mtg")[0])).toEqual({ cents: 300 })
})
