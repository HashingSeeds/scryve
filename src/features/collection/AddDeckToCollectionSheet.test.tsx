import { act, fireEvent, render } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { AddDeckToCollectionSheet } from "./AddDeckToCollectionSheet"
import { BuiltDeckSwitch } from "./BuiltDeck"
import {
  addCollectionCard,
  createBinder,
  deckPlace,
  listCollectionEntries,
} from "./collectionStore"
import { computeDeckOwnership } from "./deckOwnership"

const solRing = {
  name: "Sol Ring",
  quantity: 1,
  oracleId: "ora-sol",
  scryfallId: "cmm-410",
}
const forest = {
  name: "Forest",
  quantity: 3,
  oracleId: "ora-forest",
  scryfallId: "fdn-281",
}

beforeEach(() => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "cmm-410",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "fdn-281",
        cardId: "ora-forest",
        name: "Forest",
        nameNormalized: "forest",
        setCode: "fdn",
        collectorNumber: "281",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
})

describe("AddDeckToCollectionSheet", () => {
  it("adds all cards of a precon into the deck box and marks the deck built", () => {
    const onAdded = jest.fn()
    const onClose = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-1", name: "Sultai Arisen", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    expect(view.queryByTestId("deck-add-collection-mode-missing")).toBeNull()
    expect(view.getByText("Add all 4 cards from this deck.")).toBeTruthy()
    expect(view.getByTestId("deck-add-collection-place-deck")).toBeSelected()

    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))

    expect(onAdded).toHaveBeenCalledWith(4)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(deckPlace("precon-1")).toMatchObject({ kind: "deck", name: "Sultai Arisen" })
    expect(listCollectionEntries({ binderId: "precon-1" })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ printingId: "cmm-410", quantity: 1 }),
        expect.objectContaining({ printingId: "fdn-281", quantity: 3 }),
      ]),
    )
    expect(computeDeckOwnership("mtg", [solRing, forest]).missingCards).toBe(0)
  })

  it("lets a partially owned deck add missing copies to a binder or switch to all cards in the deck box", () => {
    const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
      binderId: binder.id,
    })

    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-2", name: "Upgrade Deck", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("deck-add-collection-mode-missing")).toBeSelected()
    expect(view.getByTestId("deck-add-collection-place-unsorted")).toBeSelected()
    expect(view.getByText("Add 3 cards")).toBeTruthy()

    fireEvent.press(view.getByTestId("deck-add-collection-mode-all"))
    expect(view.getByText("Add 4 cards")).toBeTruthy()
    expect(view.getByTestId("deck-add-collection-place-deck")).toBeSelected()

    fireEvent.press(view.getByTestId("deck-add-collection-mode-missing"))
    fireEvent.press(view.getByTestId(`deck-add-collection-place-${binder.id}`))
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))

    expect(onAdded).toHaveBeenCalledWith(3)
    expect(deckPlace("precon-2")).toBeUndefined()
    expect(listCollectionEntries({ binderId: binder.id })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ printingId: "cmm-410", quantity: 1 }),
        expect.objectContaining({ printingId: "fdn-281", quantity: 3 }),
      ]),
    )
  })

  it("explains when every card is already owned and still lets the player add new copies", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-forest",
      printingId: "fdn-281",
      name: "Forest",
      setCode: "fdn",
      collectorNumber: "281",
      quantity: 3,
    })

    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-3", name: "Second Precon", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(
      view.getByText("You already own every card in this deck. Adding creates new copies."),
    ).toBeTruthy()
    expect(view.queryByTestId("deck-add-collection-mode-missing")).toBeNull()

    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))

    expect(onAdded).toHaveBeenCalledWith(4)
    expect(deckPlace("precon-3")).toMatchObject({ kind: "deck", name: "Second Precon" })
    expect(listCollectionEntries({ binderId: "precon-3" })).toHaveLength(2)
    expect(listCollectionEntries({ binderId: null })).toHaveLength(2)
  })
})

describe("BuiltDeckSwitch pull sheet handoff", () => {
  const { holdSheetDismissals, finishSheetDismissals, releaseSheetDismissals } = jest.requireMock<{
    holdSheetDismissals: () => void
    finishSheetDismissals: () => void
    releaseSheetDismissals: () => void
  }>("@expo/ui/swift-ui")
  beforeEach(holdSheetDismissals)
  afterEach(releaseSheetDismissals)

  it("closes the pull sheet before opening Add to collection from Missing", () => {
    const onAddToCollection = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <BuiltDeckSwitch
          deck={{ deckKey: "precon-4", name: "Precon", game: "mtg" }}
          cards={[solRing]}
          onAddToCollection={onAddToCollection}
        />
      </ThemeProvider>,
    )

    fireEvent(view.getByTestId("deck-built-switch"), "valueChange", true)
    fireEvent.press(view.getByTestId("deck-pull-add-missing"))
    expect(onAddToCollection).not.toHaveBeenCalled()
    act(finishSheetDismissals)
    expect(onAddToCollection).toHaveBeenCalledTimes(1)
  })
})
