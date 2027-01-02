import {
  addCollectionCard,
  createBinder,
  currentCollectionScope,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { addToToBuy } from "@/features/collection/toBuyStore"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"

import {
  chosenPlaces,
  copyDetail,
  loadTradeDraft,
  offeredCards,
  offeredWants,
  saveTradeDraft,
  theirPicks,
  tradePlaces,
  UNSORTED,
  yourPicks,
} from "./tradeOffer"
import type { TradeWant } from "./tradeWants"
import { MAX_TRADE_OFFER_CARDS } from "../../../convex/lib/tradeOffers"

const own = (name: string, change: Partial<Parameters<typeof addCollectionCard>[0]> = {}) =>
  addCollectionCard({
    game: "mtg",
    cardId: name,
    printingId: `${name}-${change.setCode ?? "clb"}-${change.finish ?? "nonfoil"}`,
    name,
    setCode: "clb",
    collectorNumber: "1",
    ...change,
  })

const price = (printingId: string, finish: string, retailCents: number): CatalogPrice => ({
  game: "mtg",
  printingId,
  finish,
  source: "tcgplayer",
  currency: "USD",
  retailCents,
  updatedAt: "2027-01-01",
})

describe("trade offers on this device", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("starts with the binders a player named for trading", () => {
    const trade = createBinder({ kind: "binder", name: "My Trade Binder" })
    const keepers = createBinder({ kind: "binder", name: "Keepers" })
    own("Skullclamp", { binderId: trade.id })
    own("Counterspell", { binderId: keepers.id })
    const chosen = (places?: string[]) =>
      chosenPlaces(tradePlaces("mtg"), { text: "", places }).map(({ id }) => id)
    expect(chosen()).toEqual([trade.id])
    expect(chosen([keepers.id])).toEqual([keepers.id])
    expect(chosen([])).toEqual([])
  })

  it("keeps a draft typed before signing in", () => {
    const draft = { text: "Sol Ring", places: [UNSORTED] }
    saveTradeDraft("mtg", draft)
    const scope = currentCollectionScope()
    setCollectionScope("account")
    expect(loadTradeDraft("mtg")).toEqual(draft)
    setCollectionScope(scope)
  })

  it("offers cards left in a binder another device deleted as Unsorted, and never a deck's", () => {
    const deck = createBinder({ kind: "deck", name: "Angels" })
    own("Skullclamp", { binderId: "deleted-elsewhere" })
    own("Counterspell")
    own("Sol Ring", { binderId: deck.id })
    expect(tradePlaces("mtg")).toMatchObject([{ id: UNSORTED, cards: 2 }])
    expect(
      offeredCards("mtg", [UNSORTED])
        .map(({ name }) => name)
        .sort(),
    ).toEqual(["Counterspell", "Skullclamp"])
  })

  it("offers only the cards in the chosen places", () => {
    const trade = createBinder({ kind: "binder", name: "Trade" })
    own("Skullclamp", { binderId: trade.id })
    own("Counterspell")
    const names = (places: string[]) => offeredCards("mtg", places).map(({ name }) => name)
    expect(names([trade.id])).toEqual(["Skullclamp"])
    expect(names([UNSORTED])).toEqual(["Counterspell"])
  })

  it("offers identical copies from two binders as one card", () => {
    const trade = createBinder({ kind: "binder", name: "Trade" })
    own("Skullclamp", { binderId: trade.id })
    own("Skullclamp", { quantity: 3 })
    own("Skullclamp", { finish: "foil" })
    expect(
      offeredCards("mtg", [trade.id, UNSORTED]).map(({ finish, quantity }) => [finish, quantity]),
    ).toEqual(
      expect.arrayContaining([
        ["nonfoil", 4],
        ["foil", 1],
      ]),
    )
  })

  it("finds the copy that fits a want, and suggests loose copies but not ones in a built deck", () => {
    const deck = createBinder({ kind: "deck", name: "Angels" })
    own("Sol Ring", { finish: "foil" })
    own("Sol Ring", { binderId: deck.id, finish: "nonfoil" })
    own("Battle Angels of Tyr", { quantity: 3 })
    const want = (name: string, change = {}) => ({ name, cardId: name, quantity: 1, ...change })

    expect(
      yourPicks(
        "mtg",
        [
          want("Battle Angels of Tyr", { setCode: "clb", quantity: 2 }),
          want("Sol Ring", { finish: "nonfoil" }),
          want("Sol Ring", { setCode: "cmr" }),
        ],
        true,
      ).map(({ owned, suggested }) => [owned, suggested]),
    ).toEqual([
      [true, 2],
      [true, 0],
      [false, 0],
    ])
  })

  it("fills a want from several binders without offering the same copy twice", () => {
    const binder = createBinder({ kind: "binder", name: "Trade" })
    own("Sol Ring")
    own("Sol Ring", { binderId: binder.id, condition: "LP" })
    const want = (quantity: number) => ({ name: "Sol Ring", cardId: "Sol Ring", quantity })
    const picks = yourPicks("mtg", [want(2), want(1)], true)
    expect(picks.map(({ owned, suggested }) => [owned, suggested])).toEqual([
      [true, 1],
      [true, 1],
      [false, 0],
    ])
  })

  it("saves the only foil for the want that needs it", () => {
    own("Sol Ring", { finish: "foil" })
    own("Sol Ring")
    const want = (change = {}) => ({ name: "Sol Ring", cardId: "Sol Ring", quantity: 1, ...change })
    expect(
      yourPicks("mtg", [want(), want({ finish: "foil" })], true).map(({ finish }) => finish),
    ).toEqual(["nonfoil", "foil"])
  })

  it("fills two wants whose limits cross", () => {
    own("Sol Ring", { setCode: "cmr", finish: "foil" })
    own("Sol Ring", { setCode: "cmr", finish: "nonfoil" })
    const want = (change: object) => ({
      name: "Sol Ring",
      cardId: "Sol Ring",
      quantity: 1,
      ...change,
    })
    expect(
      yourPicks("mtg", [want({ setCode: "cmr" }), want({ finish: "foil" })], true).map(
        ({ owned, finish }) => [owned, finish],
      ),
    ).toEqual([
      [true, "nonfoil"],
      [true, "foil"],
    ])
  })

  it("matches a copy saved under its Japanese name", () => {
    own("太陽の指輪", { cardId: "sol-ring", language: "ja" })
    expect(
      yourPicks("mtg", [{ name: "Sol Ring", cardId: "sol-ring", quantity: 1 }], true),
    ).toMatchObject([{ owned: true, language: "ja" }])
  })

  it("never states a printing the player hasn't confirmed", () => {
    const copy = { printingId: "guess", imageUrl: "https://cards.scryfall.io/thumb/guess.webp" }
    own("Sol Ring", { ...copy, printingUnconfirmed: true })
    own("Sol Ring", copy)
    expect(
      offeredCards("mtg", [UNSORTED])
        .map(({ setCode, quantity, imageUrl }) => [setCode, quantity, imageUrl])
        .sort(),
    ).toEqual([
      ["", 1, undefined],
      ["clb", 1, copy.imageUrl],
    ])
    const want = { name: "Sol Ring", cardId: "Sol Ring", quantity: 2 }
    expect(yourPicks("mtg", [{ ...want, setCode: "clb" }], true)).toMatchObject([{ quantity: 1 }])
    const images = yourPicks("mtg", [want], true).map(({ imageUrl }) => imageUrl)
    expect(images).toHaveLength(2)
    expect(images).toContain(undefined)
    expect(images).toContain(copy.imageUrl)
  })

  it("matches games that give each printing its own card ID by name", () => {
    const printing = (printingId: string): CatalogPrinting => ({
      game: "pokemon",
      printingId,
      cardId: printingId,
      name: "Pikachu",
      nameNormalized: "pikachu",
      setCode: printingId,
      collectorNumber: "1",
      finishes: ["nonfoil"],
    })
    catalogDb.replacePrintings("pokemon", [printing("base"), printing("jungle")], "1")
    own("Pikachu", { game: "pokemon", cardId: "jungle", printingId: "jungle", setCode: "jungle" })
    expect(
      yourPicks("pokemon", [{ name: "Pikachu", cardId: "base", quantity: 1 }], true),
    ).toMatchObject([{ owned: true, printingId: "jungle" }])
  })

  it("keeps a pick's key when the owner's list changes around it, and changes it with the copy", () => {
    const card = (change = {}) => ({
      name: "Counterspell",
      cardId: "counterspell",
      printingId: "cmr-395",
      setCode: "cmr",
      collectorNumber: "395",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 1,
      ...change,
    })
    const [before] = theirPicks("mtg", [card()])
    const [other, same] = theirPicks("mtg", [card({ finish: "foil" }), card()])
    expect(same.key).toBe(before.key)
    expect(other.key).not.toBe(before.key)
  })

  it("lets a visitor without a collection offer any wanted card", () => {
    const [pick] = yourPicks("mtg", [{ name: "Sol Ring", cardId: "x", quantity: 1 }], false)
    expect(pick).toMatchObject({ owned: true, suggested: 0 })
  })

  it("puts cards on the visitor's To buy list first and suggests only as many as they need", () => {
    addToToBuy("mtg", { name: "Counterspell", quantity: 1 })
    const card = (name: string, printingId: string) => ({
      name,
      cardId: name,
      printingId,
      setCode: "cmr",
      collectorNumber: "1",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      quantity: 4,
    })
    expect(
      theirPicks("mtg", [
        card("Rift", "a"),
        card("Counterspell", "b"),
        card("Counterspell", "c"),
      ]).map(({ name, suggested }) => [name, suggested]),
    ).toEqual([
      ["Counterspell", 1],
      ["Counterspell", 0],
      ["Rift", 0],
    ])
  })

  it("keeps the most valuable cards when a binder holds too many", () => {
    const binder = createBinder({ kind: "binder", name: "Trade" })
    const names = Array.from({ length: MAX_TRADE_OFFER_CARDS + 1 }, (_, index) => `Card ${index}`)
    catalogDb.replacePrices(
      "mtg",
      names.map((name, index) => price(`${name}-clb-nonfoil`, "nonfoil", 100 + index)),
    )
    for (const name of names) own(name, { binderId: binder.id })
    const offered = offeredCards("mtg", [binder.id])
    expect(offered).toHaveLength(MAX_TRADE_OFFER_CARDS)
    expect(offered[0].name).toBe(names.at(-1))
    expect(offered.map(({ name }) => name)).not.toContain("Card 0")
  })

  it("prices a want at its cheapest printing that fits", () => {
    const printings = ["aaa", "bbb"].map((setCode): CatalogPrinting => ({
      game: "mtg",
      printingId: setCode,
      cardId: "sol-ring",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode,
      collectorNumber: "1",
      finishes: ["nonfoil", "foil"],
    }))
    catalogDb.replacePrices("mtg", [
      price("aaa", "nonfoil", 500),
      price("aaa", "foil", 900),
      price("bbb", "nonfoil", 200),
      price("bbb", "foil", 1500),
    ])
    const cents = (limits: Partial<TradeWant>) =>
      offeredWants("mtg", [
        { kind: "card", want: { name: "Sol Ring", quantity: 1, ...limits }, printings },
      ])[0].priceCents
    expect(cents({})).toBe(200)
    expect(cents({ setCode: "aaa" })).toBe(500)
    expect(cents({ finish: "foil" })).toBe(900)
  })

  it("labels only what sets a copy apart, and spells out nonfoil on a want", () => {
    const copy = { name: "Sol Ring", cardId: "x", quantity: 1, owned: true, suggested: 0 }
    const label = (change: object) => copyDetail({ ...copy, setCode: "clb", ...change })
    expect(label({ printingId: "p", finish: "nonfoil", condition: "NM", language: "en" })).toBe(
      "CLB",
    )
    expect(label({ printingId: "p", finish: "foil", condition: "LP", language: "ja" })).toBe(
      "CLB · Foil · LP · JA",
    )
    expect(label({ finish: "nonfoil" })).toBe("CLB · Nonfoil")
  })
})
