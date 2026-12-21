import { act, fireEvent, render } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { AddDeckToCollectionSheet } from "./AddDeckToCollectionSheet"
import * as catalogSync from "./catalogSync"
import {
  addCollectionCard,
  createBinder,
  deckPlace,
  listCollectionEntries,
  removeCollectionEntry,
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
  it("adds only the cards left ticked, and Select all ticks them again", () => {
    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-5", name: "Mixed", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("deck-add-collection-card-0")).toBeChecked()
    fireEvent.press(view.getByTestId("deck-add-collection-toggle-all"))
    expect(view.getByTestId("deck-add-collection-confirm")).toBeDisabled()
    fireEvent.press(view.getByTestId("deck-add-collection-toggle-all"))
    fireEvent.press(view.getByTestId("deck-add-collection-card-0"))
    expect(view.getByText("Add 3 cards")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))

    expect(onAdded).toHaveBeenCalledWith(3)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([
      expect.objectContaining({ printingId: "fdn-281", quantity: 3 }),
    ])
  })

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

  it("keeps Missing only selected and disables confirm when sync fills the last missing copies while open", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })

    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-sync", name: "Sync Deck", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("deck-add-collection-mode-missing"))
    expect(view.getByTestId("deck-add-collection-place-unsorted")).toBeSelected()

    act(() => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-forest",
        printingId: "fdn-281",
        name: "Forest",
        setCode: "fdn",
        collectorNumber: "281",
        quantity: 3,
      })
    })

    expect(view.getByTestId("deck-add-collection-mode-missing")).toBeSelected()
    expect(view.getByTestId("deck-add-collection-place-unsorted")).toBeSelected()
    expect(view.getByTestId("deck-add-collection-confirm")).toBeDisabled()
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))
    expect(onAdded).not.toHaveBeenCalled()
  })

  it("keeps mode choices visible when a fully owned deck loses a copy, switches to Missing only, then regains it", () => {
    const entry = addCollectionCard({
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
          deck={{ deckKey: "precon-s9", name: "Flip Deck", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.queryByTestId("deck-add-collection-mode-missing")).toBeNull()

    act(() => {
      removeCollectionEntry(entry.id)
    })
    fireEvent.press(view.getByTestId("deck-add-collection-mode-missing"))

    act(() => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "cmm-410",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 1,
      })
    })

    expect(view.getByTestId("deck-add-collection-mode-missing")).toBeSelected()
    expect(view.getByTestId("deck-add-collection-confirm")).toBeDisabled()

    fireEvent.press(view.getByTestId("deck-add-collection-mode-all"))
    expect(view.getByTestId("deck-add-collection-confirm")).toBeEnabled()
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))
    expect(onAdded).toHaveBeenCalledWith(4)
  })

  it("waits for in-flight printings without waiting on prices, and falls back if printings stall", () => {
    jest.useFakeTimers()
    const foilCommander = {
      name: "Kotis, Sibsig Champion",
      quantity: 1,
      oracleId: "ora-kotis",
      scryfallId: "tdc-5",
    }
    let syncState = {
      supported: true,
      syncing: true,
      printingsSyncing: true,
      version: 1,
      offline: false,
      failed: false,
      retry: jest.fn(),
    }
    const syncSpy = jest.spyOn(catalogSync, "useCatalogSync").mockImplementation(() => syncState)

    try {
      const onAdded = jest.fn()
      const view = render(
        <ThemeProvider initialContext="dark">
          <AddDeckToCollectionSheet
            visible
            deck={{ deckKey: "precon-fresh", name: "Sultai Arisen", game: "mtg" }}
            cards={[solRing, foilCommander]}
            onAdded={onAdded}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )

      expect(view.getByTestId("deck-add-collection-confirm")).toBeDisabled()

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
            printingId: "tdc-5",
            cardId: "ora-kotis",
            name: "Kotis, Sibsig Champion",
            nameNormalized: "kotis sibsig champion",
            setCode: "tdc",
            collectorNumber: "5",
            finishes: ["foil"],
          },
        ],
        "v2",
      )
      syncState = {
        ...syncState,
        supported: true,
        syncing: true,
        printingsSyncing: false,
        version: 2,
      }
      view.rerender(
        <ThemeProvider initialContext="dark">
          <AddDeckToCollectionSheet
            visible
            deck={{ deckKey: "precon-fresh", name: "Sultai Arisen", game: "mtg" }}
            cards={[solRing, foilCommander]}
            onAdded={onAdded}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )

      expect(view.getByTestId("deck-add-collection-confirm")).toBeEnabled()
      fireEvent.press(view.getByTestId("deck-add-collection-confirm"))
      expect(onAdded).toHaveBeenCalledWith(2)
      expect(listCollectionEntries({ binderId: "precon-fresh" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            printingId: "tdc-5",
            setCode: "tdc",
            collectorNumber: "5",
            finish: "foil",
          }),
        ]),
      )

      localCardDb.clearAll()
      catalogDb.clearAll()
      syncState = {
        ...syncState,
        supported: true,
        syncing: true,
        printingsSyncing: true,
        version: 2,
      }
      const onStalledAdded = jest.fn()
      const stalledView = render(
        <ThemeProvider initialContext="dark">
          <AddDeckToCollectionSheet
            visible
            deck={{ deckKey: "precon-stalled", name: "Stalled Deck", game: "mtg" }}
            cards={[foilCommander]}
            onAdded={onStalledAdded}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )

      expect(stalledView.getByTestId("deck-add-collection-confirm")).toBeDisabled()
      act(() => {
        jest.advanceTimersByTime(3_000)
      })
      expect(stalledView.getByTestId("deck-add-collection-confirm")).toBeEnabled()
      fireEvent.press(stalledView.getByTestId("deck-add-collection-confirm"))
      expect(onStalledAdded).toHaveBeenCalledWith(1)
      expect(listCollectionEntries({ binderId: "precon-stalled" })).toEqual([
        expect.objectContaining({ printingId: "tdc-5", finish: "nonfoil" }),
      ])

      localCardDb.clearAll()
      catalogDb.clearAll()
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "cmm-410",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 1,
      })
      syncState = {
        ...syncState,
        supported: true,
        syncing: true,
        printingsSyncing: true,
        version: 3,
      }
      const nameOnlyView = render(
        <ThemeProvider initialContext="dark">
          <AddDeckToCollectionSheet
            visible
            deck={{ deckKey: "precon-name", name: "Name Only", game: "mtg" }}
            cards={[{ name: "Sol Ring", quantity: 1 }]}
            onAdded={jest.fn()}
            onClose={jest.fn()}
          />
        </ThemeProvider>,
      )
      expect(nameOnlyView.getByTestId("deck-add-collection-confirm")).toBeDisabled()
    } finally {
      syncSpy.mockRestore()
      jest.useRealTimers()
    }
  })

  it("keeps an unticked card unticked when a collection sync supplies an earlier row", () => {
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
        {
          game: "mtg",
          printingId: "fdn-282",
          cardId: "ora-island",
          name: "Island",
          nameNormalized: "island",
          setCode: "fdn",
          collectorNumber: "282",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    const island = {
      name: "Island",
      quantity: 1,
      oracleId: "ora-island",
      scryfallId: "fdn-282",
    }
    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-sync-keys", name: "Sync Keys", game: "mtg" }}
          cards={[solRing, forest, island]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("deck-add-collection-card-1"))
    act(() => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "cmm-410",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 1,
      })
    })
    expect(view.getByTestId("deck-add-collection-card-0")).not.toBeChecked()
    expect(view.getByTestId("deck-add-collection-confirm")).toBeEnabled()
    expect(view.getByTestId("deck-add-collection-confirm")).toHaveTextContent("Add 1 card")
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))

    expect(onAdded).toHaveBeenCalledWith(1)
    expect(listCollectionEntries({ game: "mtg" }).map((entry) => entry.printingId)).toContain(
      "fdn-282",
    )
  })

  it("keeps an excluded duplicate printing unticked when an earlier copy becomes owned", () => {
    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-dupe", name: "Duplicate Rows", game: "mtg" }}
          cards={[
            { ...solRing, section: "main" },
            { ...solRing, section: "sideboard" },
          ]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("deck-add-collection-card-1"))
    act(() => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "cmm-410",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 1,
      })
    })
    expect(view.getByTestId("deck-add-collection-confirm")).toBeDisabled()
    expect(view.getByTestId("deck-add-collection-card-0")).not.toBeChecked()

    fireEvent.press(view.getByTestId("deck-add-collection-toggle-all"))
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))
    expect(onAdded).toHaveBeenCalledWith(1)
  })

  it("keeps the checkbox controls when an excluded card is the only one left", () => {
    const onAdded = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AddDeckToCollectionSheet
          visible
          deck={{ deckKey: "precon-only-excluded", name: "Leftover", game: "mtg" }}
          cards={[solRing, forest]}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("deck-add-collection-card-0"))
    act(() => {
      addCollectionCard({
        game: "mtg",
        cardId: "ora-forest",
        printingId: "fdn-281",
        name: "Forest",
        setCode: "fdn",
        collectorNumber: "281",
        quantity: 3,
      })
    })

    expect(view.getByTestId("deck-add-collection-card-0")).not.toBeChecked()
    expect(view.getByTestId("deck-add-collection-toggle-all")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-add-collection-toggle-all"))
    expect(view.getByTestId("deck-add-collection-confirm")).toBeEnabled()
    fireEvent.press(view.getByTestId("deck-add-collection-confirm"))
    expect(onAdded).toHaveBeenCalledWith(1)
  })
})
