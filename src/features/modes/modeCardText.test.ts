import modeCardText from "./modeCardText.json"
import { PLANAR_DECKS, SCHEME_DECKS } from "../../../convex/lib/modeDecks"

it("has rules text for every plane and scheme, so a game can go on offline", () => {
  const cards = [...PLANAR_DECKS, ...SCHEME_DECKS].flatMap((deck) => deck.cards)
  expect(cards.filter((card) => !(card.id in modeCardText)).map((card) => card.name)).toEqual([])
})
