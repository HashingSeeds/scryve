import { fireEvent, render } from "@testing-library/react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { ThemeProvider } from "@/theme/context"

import { analyzeSystemDeck } from "./analysis"
import { DeckAnalysisPanel, DeckAnalysisSheet } from "./DeckAnalysisPanel"
import type { DeckCard } from "./deckCards"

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

  it("previews a sample hand card's image from loaded details when the deck row has none", () => {
    const cards: DeckCard[] = [
      { name: "Island", quantity: 10, section: "main" },
      { name: "Delver", quantity: 10, section: "main" },
    ]
    const detailsFor = (card: DeckCard): FocusedCardDetails => ({
      typeLine: card.name === "Island" ? "Basic Land — Island" : "Creature — Human Wizard",
      imageUrl:
        card.name === "Island"
          ? "https://example.com/island.jpg"
          : "https://example.com/delver.jpg",
    })
    const analysis = analyzeSystemDeck({
      game: "mtg",
      format: "pauper",
      cards,
      details: detailsFor,
    })
    if (!analysis) throw new Error("expected Magic analysis")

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
    fireEvent.press(view.getByTestId("sample-hand-card-0"))
    expect(view.getByTestId("sample-hand-preview").props.source).toEqual([
      expect.objectContaining({ uri: expect.stringMatching(/^https:\/\/example\.com\//) }),
    ])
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

  it("refreshes metadata without replacing an interacted hand, preserving Lorcana selection and One Piece pile visibility", () => {
    const lorcanaCards: DeckCard[] = [
      { name: "Cinderella", quantity: 5, section: "main" },
      { name: "Grab Your Sword", quantity: 5, section: "main" },
    ]
    const partialLorcana = (card: DeckCard): FocusedCardDetails | undefined =>
      card.name === "Cinderella"
        ? { typeLine: "Character", facets: facets({ cost: "1", inkwell: "true" }) }
        : undefined
    const fullLorcana = (card: DeckCard): FocusedCardDetails =>
      card.name === "Cinderella"
        ? { typeLine: "Character", facets: facets({ cost: "1", inkwell: "true" }) }
        : { typeLine: "Action", facets: facets({ cost: "5", inkwell: "false" }) }
    const lorcanaAnalysis = analyzeSystemDeck({
      game: "lorcana",
      format: "core",
      cards: lorcanaCards,
      details: partialLorcana,
    })
    if (!lorcanaAnalysis) throw new Error("expected Lorcana analysis")

    const lorcanaView = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={lorcanaAnalysis}
          cards={lorcanaCards}
          detailsFor={partialLorcana}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(lorcanaView.getByText("Sample hand"))
    fireEvent.press(lorcanaView.getByTestId("sample-hand-card-0"))
    expect(lorcanaView.getByTestId("sample-hand-card-0").props.accessibilityState).toEqual({
      checked: true,
    })

    lorcanaView.rerender(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={lorcanaAnalysis}
          cards={lorcanaCards}
          detailsFor={fullLorcana}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(lorcanaView.getByTestId("sample-hand-card-0").props.accessibilityState).toEqual({
      checked: true,
    })

    const opCards: DeckCard[] = [
      { name: "Leader", quantity: 1, section: "leader" },
      { name: "Luffy", quantity: 6, section: "main" },
      { name: "Zoro", quantity: 6, section: "main" },
    ]
    const partialOp = (card: DeckCard): FocusedCardDetails | undefined =>
      card.name === "Leader"
        ? { typeLine: "Leader", facets: facets({ life: "4" }) }
        : card.name === "Luffy"
          ? { typeLine: "Character", facets: facets({ cost: "2", counter: "2000" }) }
          : undefined
    const fullOp = (card: DeckCard): FocusedCardDetails =>
      card.name === "Leader"
        ? { typeLine: "Leader", facets: facets({ life: "4" }) }
        : { typeLine: "Character", facets: facets({ cost: "2", counter: "2000" }) }
    const opAnalysis = analyzeSystemDeck({
      game: "onepiece",
      format: "standard",
      cards: opCards,
      details: partialOp,
    })
    if (!opAnalysis) throw new Error("expected One Piece analysis")

    const opView = render(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={opAnalysis}
          cards={opCards}
          detailsFor={partialOp}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(opView.getByText("Sample hand"))
    fireEvent.press(opView.getByTestId("sample-hand-side-pile-toggle"))
    expect(opView.getByTestId("sample-hand-side-pile")).toBeTruthy()

    opView.rerender(
      <ThemeProvider initialContext="dark">
        <DeckAnalysisSheet
          visible
          analysis={opAnalysis}
          cards={opCards}
          detailsFor={fullOp}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(opView.getByTestId("sample-hand-side-pile")).toBeTruthy()
  })
})
