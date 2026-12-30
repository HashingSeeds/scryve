import { localCardDb } from "@/storage/localDb"

import { binderGame } from "./collectionPlaces"
import { addCollectionCard, createBinder } from "./collectionStore"

const card = (game: string, binderId: string) =>
  addCollectionCard({
    game,
    binderId,
    cardId: `${game}-card`,
    printingId: `${game}-printing`,
    name: "Card",
    setCode: "set",
    collectorNumber: "1",
  })

describe("binderGame", () => {
  beforeEach(() => localCardDb.clearAll())

  it("goes by a binder's own game, or by its cards when it has none, until they mix", () => {
    const magic = createBinder({ kind: "binder", name: "Magic", game: "mtg" })
    expect(binderGame(magic.id)).toBe("mtg")

    const box = createBinder({ kind: "binder", name: "Box" })
    expect(binderGame(box.id)).toBeUndefined()
    card("pokemon", box.id)
    expect(binderGame(box.id)).toBe("pokemon")
    card("mtg", box.id)
    expect(binderGame(box.id)).toBeUndefined()
  })
})
