import { StyleSheet } from "react-native"
import { render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { deckCoverFromCards, DeckCoverThumb } from "./DeckCoverThumb"

jest.mock("convex/react", () => ({
  useConvex: () => ({}),
}))

describe("deckCoverFromCards", () => {
  it("prefers the commander's artwork over main-deck cards", () => {
    const cover = deckCoverFromCards("mtg", "commander", [
      {
        name: "Sol Ring",
        quantity: 1,
        section: "main",
        smallImageUrl: "https://cards.scryfall.io/small/sol-ring.jpg",
      },
      {
        name: "Inquisitor Greyfax",
        quantity: 1,
        section: "commander",
        smallImageUrl: "https://cards.scryfall.io/small/greyfax.jpg",
        scryfallId: "greyfax-id",
      },
    ])
    expect(cover).toEqual({
      source: "https://cards.scryfall.io/small/greyfax.jpg",
      cardId: "greyfax-id",
    })
  })

  it("falls back to the first illustrated card or card id when no identity card exists", () => {
    expect(
      deckCoverFromCards("ygo", "advanced", [
        { name: "Ash Blossom", quantity: 3, section: "main", cardId: "14558127" },
      ]),
    ).toEqual({ cardId: "14558127" })

    expect(deckCoverFromCards("mtg", "commander", [])).toBeUndefined()
  })
})

describe("DeckCoverThumb", () => {
  it("renders a quiet dashed outline when a deck has no artwork yet", () => {
    const view = render(
      <ThemeProvider>
        <DeckCoverThumb game="mtg" label="New" testID="deck-cover-new" />
      </ThemeProvider>,
    )
    expect(StyleSheet.flatten(view.getByTestId("deck-cover-new").props.style)).toMatchObject({
      width: 32,
      height: 45,
      borderStyle: "dashed",
    })
  })

  it("renders artwork via CardImage when a cover URL is provided", () => {
    const view = render(
      <ThemeProvider>
        <DeckCoverThumb
          game="mtg"
          source="https://cards.scryfall.io/small/greyfax.jpg"
          label="Forces of the Imperium"
          testID="deck-cover-imperium"
          size="md"
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("deck-cover-imperium").props.source).toEqual([
      { uri: "https://cards.scryfall.io/small/greyfax.jpg" },
    ])
    expect(StyleSheet.flatten(view.getByTestId("deck-cover-imperium").props.style)).toMatchObject({
      width: 40,
      height: 56,
    })
  })
})
