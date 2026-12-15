import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { analyzeSystemDeck } from "./analysis"
import { DeckAnalysisPanel } from "./DeckAnalysisPanel"

const facets = (entries: Record<string, string>) =>
  JSON.stringify(Object.entries(entries).map(([key, value]) => ({ key, value })))

describe("DeckAnalysisPanel", () => {
  it("renders Magic curve, card types, colors, and odds blocks", () => {
    const analysis = analyzeSystemDeck({
      game: "mtg",
      format: "pauper",
      cards: [
        { name: "Island", quantity: 16, board: "main" },
        { name: "Tolarian Terror", quantity: 4, board: "main" },
        { name: "Brainstorm", quantity: 40, board: "main" },
      ],
      details: (card) =>
        card.name === "Island"
          ? { typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)" }
          : card.name === "Tolarian Terror"
            ? { manaCost: "{6}{U}", typeLine: "Creature — Serpent" }
            : { manaCost: "{U}", typeLine: "Instant", oracleText: "Draw three cards." },
    })
    expect(analysis).toBeDefined()
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisPanel analysis={analysis!} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("deck-analysis-curve")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-types")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-colors")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-mulligans")).toBeTruthy()
  })

  it("renders Pokémon deck split, subtype counts, and prize odds", () => {
    const analysis = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards: [
        { name: "Dreepy", quantity: 10, section: "main" },
        { name: "Iono", quantity: 12, section: "main" },
        { name: "Ultra Ball", quantity: 30, section: "main" },
        { name: "Fire Energy", quantity: 8, section: "main" },
      ],
      details: (card) =>
        card.name === "Dreepy"
          ? { typeLine: "Pokemon · Basic · Dragon", facets: facets({ stage: "Basic" }) }
          : card.name === "Iono"
            ? { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) }
            : card.name === "Ultra Ball"
              ? { typeLine: "Trainer · Item", facets: facets({ trainerType: "Item" }) }
              : { typeLine: "Energy · Normal", facets: facets({ energyType: "Normal" }) },
    })
    expect(analysis).toBeDefined()
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisPanel analysis={analysis!} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("deck-analysis-pokemon-split")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-pokemon-odds")).toBeTruthy()
    expect(view.getByText("Basic Pokémon")).toBeTruthy()
  })

  it("renders Yu-Gi-Oh! monster levels, Extra Deck split, and opening odds", () => {
    const analysis = analyzeSystemDeck({
      game: "ygo",
      format: "advanced",
      cards: [
        { name: "Sage", quantity: 20, section: "main" },
        { name: "Wishes", quantity: 20, section: "main" },
        { name: "Spirit Dragon", quantity: 5, section: "extra" },
      ],
      details: (card) =>
        card.name === "Sage"
          ? {
              typeLine: "Tuner Effect Monster",
              facets: facets({ frameType: "effect", level: "1", archetype: "Blue-Eyes" }),
            }
          : card.name === "Wishes"
            ? { typeLine: "Normal Spell", facets: facets({ frameType: "spell" }) }
            : { typeLine: "Synchro Effect Monster", facets: facets({ frameType: "synchro" }) },
    })
    expect(analysis).toBeDefined()
    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisPanel analysis={analysis!} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("deck-analysis-ygo-levels")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-ygo-types")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-ygo-odds")).toBeTruthy()
  })
})
