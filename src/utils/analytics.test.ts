import { analyticsProperties } from "./analytics"

describe("search analytics", () => {
  it("keeps top results when a card ruling is among them", () => {
    expect(
      analyticsProperties("rules_search", { system: "mtg", top_results: "ruling,702.2a,glossary" }),
    ).toMatchObject({ top_results: "ruling,702.2a,glossary" })
  })

  it("keeps the cards a card search ranked first", () => {
    expect(
      analyticsProperties("card_search", { system: "mtg", top_cards: "Jace, Vryn's Prodigy|Opt" }),
    ).toMatchObject({ top_cards: "Jace, Vryn's Prodigy|Opt" })
  })
})
