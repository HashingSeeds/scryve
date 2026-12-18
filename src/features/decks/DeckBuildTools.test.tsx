import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { analyzeSystemDeck } from "./analysis"
import { DeckBuildTools } from "./DeckBuildTools"

const cards = [
  { name: "Grizzly Bears", quantity: 3, board: "main" as const },
  { name: "Forest", quantity: 1, board: "main" as const },
]

function renderTools(typeLines: Record<string, string>) {
  const analysis = analyzeSystemDeck({
    game: "mtg",
    format: "commander",
    cards,
    details: (card) =>
      typeLines[card.name] ? { typeLine: typeLines[card.name], manaCost: "{1}{G}" } : undefined,
  })
  return render(
    <ThemeProvider initialContext="dark">
      <DeckBuildTools analysis={analysis} onFind={jest.fn()} onAnalysis={jest.fn()} />
    </ThemeProvider>,
  )
}

describe("DeckBuildTools", () => {
  it("shows dashes instead of counts when most cards have no details", () => {
    const view = renderTools({ Forest: "Basic Land — Forest" })
    expect(view.getByLabelText("Lands, –")).toBeTruthy()
    expect(view.getByLabelText("Avg, –")).toBeTruthy()
  })

  it("shows counts once most cards have details", () => {
    const view = renderTools({
      "Grizzly Bears": "Creature — Bear",
      "Forest": "Basic Land — Forest",
    })
    expect(view.getByLabelText("Lands, 1")).toBeTruthy()
    expect(view.getByTestId("open-deck-analysis").props.accessibilityLabel).toContain("Lands, 1")
  })

  it("renders non-Magic ratio summaries for Pokémon decks", () => {
    const analysis = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards: [
        { name: "Dreepy", quantity: 4, section: "main" },
        { name: "Iono", quantity: 4, section: "main" },
        { name: "Fire Energy", quantity: 2, section: "main" },
      ],
      details: (card) =>
        card.name === "Dreepy"
          ? { typeLine: "Pokemon · Basic · Dragon" }
          : card.name === "Iono"
            ? { typeLine: "Trainer · Supporter" }
            : { typeLine: "Energy · Normal" },
    })
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckBuildTools analysis={analysis} onFind={jest.fn()} onAnalysis={jest.fn()} />
      </ThemeProvider>,
    )
    expect(view.getByLabelText("Basics, 4")).toBeTruthy()
    expect(view.getByLabelText("Supporters, 4")).toBeTruthy()
  })
})
