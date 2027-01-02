import { addCollectionCard, createBinder } from "@/features/collection/collectionStore"
import { addToToBuy } from "@/features/collection/toBuyStore"
import { localCardDb } from "@/storage/localDb"

import {
  chosenPlaces,
  offeredCards,
  tradePlaces,
  theirPicks,
  UNSORTED,
  yourPicks,
} from "./tradeOffer"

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

describe("trade offers on this device", () => {
  beforeEach(() => localCardDb.clearAll())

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

  it("offers only the cards in the chosen places", () => {
    const trade = createBinder({ kind: "binder", name: "Trade" })
    own("Skullclamp", { binderId: trade.id })
    own("Counterspell")
    const names = (places: string[]) => offeredCards("mtg", places).map(({ name }) => name)
    expect(names([trade.id])).toEqual(["Skullclamp"])
    expect(names([UNSORTED])).toEqual(["Counterspell"])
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
})
