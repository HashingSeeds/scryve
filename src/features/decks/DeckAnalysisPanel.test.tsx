import { fireEvent, render } from "@testing-library/react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { ThemeProvider } from "@/theme/context"

import { DeckAnalysisSheet } from "./DeckAnalysisPanel"
import type { DeckCard } from "./deckCards"
import { analyzeSystemDeck } from "./systemDeckAnalysis"

const facets = (entries: Record<string, string>) =>
  JSON.stringify(Object.entries(entries).map(([key, value]) => ({ key, value })))

describe("DeckAnalysisSheet", () => {
  it("switches between Overview and Sample hand, dealing and drawing cards", () => {
    const cards: DeckCard[] = [
      { name: "Island", quantity: 16, board: "main" },
      { name: "Tolarian Terror", quantity: 4, board: "main" },
      { name: "Brainstorm", quantity: 20, board: "main" },
    ]
    const details: Record<string, FocusedCardDetails> = {
      "Island": { typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)" },
      "Tolarian Terror": { manaCost: "{6}{U}", typeLine: "Creature — Serpent" },
      "Brainstorm": { manaCost: "{U}", typeLine: "Instant", oracleText: "Draw three cards." },
    }
    const detailsFor = (card: DeckCard) => details[card.name]
    const analysis = analyzeSystemDeck({
      game: "mtg",
      format: "pauper",
      cards,
      details: detailsFor,
    })
    if (!analysis) throw new Error("expected Magic analysis")

    const view = render(
      <ThemeProvider initialContext="light">
        <DeckAnalysisSheet
          visible
          analysis={analysis}
          cards={cards}
          detailsFor={detailsFor}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("deck-analysis")).toBeTruthy()
    expect(view.getByTestId("deck-analysis-types")).toBeTruthy()
    expect(view.queryByTestId("sample-hand")).toBeNull()

    fireEvent.press(view.getByText("Sample hand"))
    expect(view.getByTestId("sample-hand")).toBeTruthy()
    expect(view.getAllByTestId(/^sample-hand-card-/)).toHaveLength(7)

    fireEvent.press(view.getByTestId("sample-hand-draw"))
    expect(view.getAllByTestId(/^sample-hand-card-/)).toHaveLength(8)

    fireEvent.press(view.getByTestId("sample-hand-mulligan"))
    expect(view.getAllByTestId(/^sample-hand-card-/)).toHaveLength(7)
  })

  it("shows Pokémon prize toggle in Sample hand", () => {
    const cards: DeckCard[] = [
      { name: "Dreepy", quantity: 10, section: "main" },
      { name: "Iono", quantity: 10, section: "main" },
    ]
    const detailsFor = (card: DeckCard): FocusedCardDetails =>
      card.name === "Dreepy"
        ? { typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) }
        : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) }
    const analysis = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards,
      details: detailsFor,
    })
    if (!analysis) throw new Error("expected Pokémon analysis")

    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={analysis}
          cards={cards}
          detailsFor={detailsFor}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("deck-analysis-pokemon-split")).toBeTruthy()
    fireEvent.press(view.getByText("Sample hand"))
    expect(view.queryByTestId("sample-hand-side-pile")).toBeNull()
    fireEvent.press(view.getByTestId("sample-hand-side-pile-toggle"))
    expect(view.getByTestId("sample-hand-side-pile")).toBeTruthy()
    expect(view.getAllByTestId(/^sample-hand-side-\d+$/)).toHaveLength(6)
  })

  it("preserves the active sample hand across tab switches and detailsFor identity changes", () => {
    const cards: DeckCard[] = [
      { name: "Island", quantity: 10, section: "main" },
      { name: "Delver", quantity: 10, section: "main" },
    ]
    const makeDetails =
      () =>
      (card: DeckCard): FocusedCardDetails =>
        card.name === "Island"
          ? { typeLine: "Basic Land — Island", manaCost: "" }
          : { typeLine: "Creature — Human Wizard", manaCost: "{U}" }
    const detailsFor = makeDetails()
    const analysis = analyzeSystemDeck({
      game: "mtg",
      format: "pauper",
      cards,
      details: detailsFor,
    })
    if (!analysis) throw new Error("expected MTG analysis")

    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={analysis}
          cards={cards}
          detailsFor={detailsFor}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByText("Sample hand"))
    fireEvent.press(view.getByTestId("sample-hand-draw"))
    expect(view.getAllByTestId(/^sample-hand-card-\d+$/)).toHaveLength(8)

    fireEvent.press(view.getByText("Overview"))
    fireEvent.press(view.getByText("Sample hand"))
    expect(view.getAllByTestId(/^sample-hand-card-\d+$/)).toHaveLength(8)

    view.rerender(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={analysis}
          cards={cards}
          detailsFor={makeDetails()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.getAllByTestId(/^sample-hand-card-\d+$/)).toHaveLength(8)
  })

  it("re-deals a Pokémon sample hand once delayed card details arrive", () => {
    const cards: DeckCard[] = [
      { name: "Dreepy", quantity: 10, section: "main" },
      { name: "Iono", quantity: 10, section: "main" },
    ]
    const emptyDetails = (): FocusedCardDetails | undefined => undefined
    const loadedDetails = (card: DeckCard): FocusedCardDetails =>
      card.name === "Dreepy"
        ? { typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) }
        : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) }
    const initialAnalysis = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards,
      details: emptyDetails,
    })
    const loadedAnalysis = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards,
      details: loadedDetails,
    })
    if (!initialAnalysis || !loadedAnalysis) throw new Error("expected Pokémon analysis")

    const view = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={initialAnalysis}
          cards={cards}
          detailsFor={emptyDetails}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByText("Sample hand"))
    expect(view.getByTestId("sample-hand-setup-issue")).toBeTruthy()
    expect(view.queryByTestId("sample-hand-side-pile-toggle")).toBeNull()

    view.rerender(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={loadedAnalysis}
          cards={cards}
          detailsFor={loadedDetails}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.queryByTestId("sample-hand-setup-issue")).toBeNull()
    expect(view.getByTestId("sample-hand-side-pile-toggle")).toBeTruthy()
  })
})
