import type { ComponentProps } from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { addCollectionCard } from "@/features/collection/collectionStore"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { totalQuantity, type DeckCard } from "./deckCards"
import { useDeckSearchHost } from "./deckSearchHost"
import { DeckView } from "./DeckView"
import { useDeckMultiSelect } from "./useDeckMultiSelect"

const mockPush = jest.fn()
jest.mock("expo-router", () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }))

const mockAction = jest.fn()
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: jest.fn(), action: (...args: unknown[]) => mockAction(...args) }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}))

jest.mock("./CardSearchScreen", () => ({
  CardSearchScreen: ({ initialSection }: { initialSection?: string }) => {
    const { Text: MockText } = jest.requireActual<typeof import("react-native")>("react-native")
    return <MockText testID="card-search">{initialSection ?? "cards"}</MockText>
  },
}))

const forest = { name: "Forest", quantity: 1, scryfallId: "forest" }
const island = { name: "Island", quantity: 2, scryfallId: "island" }

function deckView(overrides: Partial<ComponentProps<typeof DeckView>> = {}) {
  const noop = jest.fn()
  return (
    <ThemeProvider initialContext="dark">
      <DeckView
        name="Deck"
        game="mtg"
        format="commander"
        cards={[forest]}
        note=""
        changes={0}
        onBack={noop}
        onSave={noop}
        onDiscard={noop}
        onDetails={noop}
        cardSearch={{
          deckId: "deck-1",
          onAdd: () => undefined,
          onRemove: noop,
          cards: () => [forest],
          subscribe: () => noop,
        }}
        onNoteChange={noop}
        onFocus={noop}
        {...overrides}
      />
    </ThemeProvider>
  )
}

function renderDeckView(overrides: Partial<ComponentProps<typeof DeckView>> = {}) {
  return render(deckView(overrides))
}

it("keeps the back action available", () => {
  const onBack = jest.fn()
  const view = renderDeckView({ cards: [], onBack })

  fireEvent.press(view.getByLabelText("My cards"))
  expect(onBack).toHaveBeenCalledTimes(1)
})

it("opens a card's details from its row and shows its count only above one", () => {
  const onFocus = jest.fn()
  const view = renderDeckView({ cards: [forest, island], onFocus })

  expect(view.queryByLabelText("Remove Forest")).toBeNull()
  expect(view.queryByLabelText("Increase Island")).toBeNull()
  expect(view.queryByText("1×")).toBeNull()
  expect(view.getByText("2×")).toBeTruthy()
  fireEvent.press(view.getByLabelText(/^1× Forest/))
  expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ scryfallId: "forest" }))
})

it("shows name, game, format and size under one header, with no view tabs", () => {
  const view = renderDeckView({ cards: [forest, island] })

  expect(view.getByText("Deck")).toBeTruthy()
  expect(view.getByTestId("deck-meta")).toHaveTextContent("Magic · Commander · 3/100")
  expect(view.queryByTestId("deck-version-button")).toBeNull()
})

it("opens the version picker from the meta line when there are versions to pick", () => {
  const onPress = jest.fn()
  const view = renderDeckView({ version: { label: "v2", onPress } })

  fireEvent.press(view.getByTestId("deck-version-button"))
  expect(onPress).toHaveBeenCalledTimes(1)
})

it("starts a game from Play and deals a hand from Hand", () => {
  const { holdSheetDismissals, releaseSheetDismissals } = jest.requireMock<{
    holdSheetDismissals: () => void
    releaseSheetDismissals: () => void
  }>("@expo/ui/swift-ui")
  holdSheetDismissals()
  const onStartGame = jest.fn()
  const view = renderDeckView({ onStartGame })

  fireEvent.press(view.getByTestId("start-game"))
  expect(onStartGame).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByTestId("deck-sample-hand"))
  expect(view.getByTestId("sample-hand")).toBeTruthy()
  releaseSheetDismissals()
})

it("shows a match in progress on one line that opens the sideboard", () => {
  const onPress = jest.fn()
  const view = renderDeckView({ match: { swaps: 2, onPress } })

  expect(view.getByText("This match · 2 swaps")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-match-sideboard"))
  expect(onPress).toHaveBeenCalledTimes(1)
  expect(renderDeckView().queryByTestId("deck-match-sideboard")).toBeNull()
})

describe("draft bar", () => {
  it("stays hidden when nothing changed", () => {
    const view = renderDeckView()

    expect(view.queryByTestId("deck-draft-bar")).toBeNull()
  })

  it("counts changes and saves them", () => {
    const onSave = jest.fn()
    const view = renderDeckView({ changes: 2, onSave })

    expect(view.getByText("2 changes")).toBeTruthy()
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it("asks before Discard drops the changes", () => {
    const onDiscard = jest.fn()
    const view = renderDeckView({ changes: 2, onDiscard })

    fireEvent.press(view.getByTestId("deck-draft-discard"))
    expect(view.getByText("Discard changes?")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-discard-cancel"))
    expect(onDiscard).not.toHaveBeenCalled()
    expect(view.queryByTestId("deck-discard-dialog")).toBeNull()

    fireEvent.press(view.getByTestId("deck-draft-discard"))
    fireEvent.press(view.getByTestId("deck-discard-confirm"))
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })

  it("does not reopen the confirm after the draft empties elsewhere", () => {
    const view = renderDeckView({ changes: 1 })

    fireEvent.press(view.getByTestId("deck-draft-discard"))
    view.rerender(deckView({ changes: 0 }))
    view.rerender(deckView({ changes: 1 }))
    expect(view.queryByTestId("deck-discard-dialog")).toBeNull()
  })
})

it("filters the deck in place as the player types", () => {
  const view = renderDeckView({ cards: [forest, island] })

  fireEvent.changeText(view.getByTestId("deck-search-input"), "isl")
  expect(view.getByText("Island")).toBeTruthy()
  expect(view.queryByText("Forest")).toBeNull()
  expect(mockPush).not.toHaveBeenCalled()
})

it("adds a catalog suggestion into its type's section", async () => {
  jest.useFakeTimers()
  mockAction.mockResolvedValue([
    {
      game: "ygo",
      identityNamespace: "ygo-card",
      cardId: "dragon-master-knight",
      name: "Dragon Master Knight",
      facets: [{ key: "frameType", value: "fusion" }],
      faces: [],
    },
  ])
  const onAdd = jest.fn()
  const view = renderDeckView({
    game: "ygo",
    format: "advanced",
    cardSearch: {
      deckId: "deck-1",
      onAdd,
      onRemove: jest.fn(),
      cards: () => [forest],
      subscribe: () => jest.fn(),
    },
  })

  fireEvent.changeText(view.getByTestId("deck-search-input"), "dragon master")
  await act(async () => {
    jest.advanceTimersByTime(300)
  })
  fireEvent.press(view.getByLabelText("Add Dragon Master Knight"))
  expect(onAdd).toHaveBeenCalledWith(
    expect.objectContaining({ cardId: "dragon-master-knight", section: "extra" }),
  )
  jest.useRealTimers()
})

it("reopens Buy missing only after Change card's replacement succeeds", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "sol-cmm",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-12-17T00:00:00Z",
    },
  ])
  catalogDb.setMeta("mtg:prices_as_of", String(Date.now()))
  const sol = { name: "Sol Ring", quantity: 1, scryfallId: "sol-cmm" }
  let host: ReturnType<typeof useDeckSearchHost>
  const onReplace = jest.fn(() => undefined)
  function Host() {
    host = useDeckSearchHost("deck-1")
    return (
      <ThemeProvider initialContext="dark">
        {deckView({
          deckKey: "deck-1",
          cards: [sol],
          cardSearch: {
            deckId: "deck-1",
            onAdd: () => undefined,
            onRemove: jest.fn(),
            onReplace,
            cards: () => [sol],
            subscribe: () => jest.fn(),
          },
        })}
      </ThemeProvider>
    )
  }
  const view = render(<Host />)
  expect(view.queryByTestId("store-checkout-sheet")).toBeNull()

  act(() => {
    host?.onReplace?.(sol, sol)
    host?.onReplaceCompleted?.()
  })
  expect(onReplace).toHaveBeenCalledWith(sol, sol)
  expect(view.getByTestId("store-checkout-sheet")).toBeTruthy()
  catalogDb.clearAll()
  localCardDb.clearAll()
})

it("opens /cards for this deck from All cards", () => {
  const view = renderDeckView()

  fireEvent.press(view.getByLabelText("All cards"))
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/cards",
    params: { deckId: "deck-1", game: "mtg" },
  })
  expect(view.queryByTestId("card-search")).toBeNull()
})

it("lends /cards its search only while the deck can add cards", () => {
  function Host(props: Partial<ComponentProps<typeof DeckView>>) {
    const host = useDeckSearchHost("deck-1")
    return (
      <ThemeProvider initialContext="dark">
        {deckView(props)}
        <Text testID="host" text={host ? `${host.game}:${host.format}` : "none"} />
      </ThemeProvider>
    )
  }
  const view = render(<Host />)
  expect(view.getByTestId("host")).toHaveTextContent("mtg:commander")

  view.rerender(<Host editingDisabled />)
  expect(view.getByTestId("host")).toHaveTextContent("none")
  view.rerender(<Host />)
  expect(view.getByTestId("host")).toHaveTextContent("mtg:commander")
  view.unmount()
})

describe("sideboard", () => {
  const bolt = { name: "Bolt", quantity: 4, scryfallId: "bolt" }
  const path = { name: "Path", quantity: 2, scryfallId: "path", section: "sideboard" }

  it("counts main and side apart", () => {
    const view = renderDeckView({ format: "modern", cards: [bolt, path] })

    expect(view.getByTestId("deck-meta")).toHaveTextContent("Magic · Modern · 4 + 2")
    expect(view.getByText("Sideboard")).toBeTruthy()
  })
})

describe("analysis sheet", () => {
  const { holdSheetDismissals, finishSheetDismissals, releaseSheetDismissals } = jest.requireMock<{
    holdSheetDismissals: () => void
    finishSheetDismissals: () => void
    releaseSheetDismissals: () => void
  }>("@expo/ui/swift-ui")
  beforeEach(holdSheetDismissals)
  afterEach(releaseSheetDismissals)

  it("opens from the curve strip, closes from its header, and its commander nudge opens the chooser", () => {
    const view = renderDeckView({ canChooseCommander: true })

    expect(view.queryByTestId("deck-analysis")).toBeNull()
    fireEvent.press(view.getByTestId("open-deck-analysis"))
    fireEvent.press(view.getByTestId("close-deck-analysis"))
    act(finishSheetDismissals)
    expect(view.queryByTestId("deck-analysis")).toBeNull()
    fireEvent.press(view.getByTestId("open-deck-analysis"))
    fireEvent.press(view.getByTestId("deck-analysis-choose-commander"))
    expect(view.queryByTestId("card-search")).toBeNull()
    act(finishSheetDismissals)
    expect(view.getByTestId("card-search")).toHaveTextContent("commander")
  })

  it("leaves the nudge as plain text when the commander cannot be chosen", () => {
    const view = renderDeckView()

    fireEvent.press(view.getByTestId("open-deck-analysis"))
    expect(view.getByTestId("deck-analysis-no-commander")).toBeTruthy()
    expect(view.queryByTestId("deck-analysis-choose-commander")).toBeNull()
  })
})

it("sums deck rule problems on one line whose Show filters to the cards at fault, never blocking the save", () => {
  const poro = { name: "Pouty Poro", quantity: 4, section: "main", cardId: "pouty-poro" }
  const yasuo = { name: "Yasuo, Remorseful", quantity: 1, section: "main", cardId: "yasuo" }
  const view = renderDeckView({
    game: "riftbound",
    format: "constructed",
    cards: [poro, yasuo],
    changes: 1,
  })

  expect(view.getByText("5 of 40 · Legend 0 of 1 · +4 more")).toBeTruthy()
  expect(view.getByText("Yasuo, Remorseful")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-issues-show"))
  expect(view.queryByText("Yasuo, Remorseful")).toBeNull()
  expect(view.getByText("Pouty Poro has 4 copies. Remove 1 to get to 3.")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-issues-show"))
  expect(view.getByText("Yasuo, Remorseful")).toBeTruthy()
  expect(view.getByTestId("save-version-button")).toBeEnabled()
})

it("opens the full issue sheet when the compact line hides a deck-level problem", () => {
  const poro = { name: "Pouty Poro", quantity: 4, section: "main", cardId: "pouty-poro" }
  const yasuo = { name: "Yasuo, Remorseful", quantity: 1, section: "main", cardId: "yasuo" }
  const view = renderDeckView({
    game: "riftbound",
    format: "constructed",
    cards: [poro, yasuo],
    changes: 1,
  })

  fireEvent.press(view.getByTestId("deck-issues-view-all"))
  expect(view.getByTestId("deck-issues-sheet")).toBeTruthy()
})

it("clears the issue filter once the last card problem is fixed", () => {
  const poro = { name: "Pouty Poro", quantity: 4, section: "main", cardId: "pouty-poro" }
  const yasuo = { name: "Yasuo, Remorseful", quantity: 1, section: "main", cardId: "yasuo" }
  const view = renderDeckView({
    game: "riftbound",
    format: "constructed",
    cards: [poro, yasuo],
    changes: 1,
  })

  fireEvent.press(view.getByTestId("deck-issues-show"))
  expect(view.queryByText("Yasuo, Remorseful")).toBeNull()
  view.rerender(
    deckView({
      game: "riftbound",
      format: "constructed",
      cards: [{ ...poro, quantity: 3 }, yasuo],
      changes: 1,
    }),
  )
  view.rerender(
    deckView({
      game: "riftbound",
      format: "constructed",
      cards: [poro, yasuo],
      changes: 1,
    }),
  )
  expect(view.getByText("Yasuo, Remorseful")).toBeTruthy()
})

it("offers Mark owned on the ownership line even before catalog prices load", () => {
  const onMarkOwned = jest.fn()
  const view = renderDeckView({ deckKey: "deck-1", onMarkOwned })

  expect(view.queryByTestId("deck-buy-missing")).toBeNull()
  expect(view.getByText("Owned 0/1 · 1 missing")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-add-to-collection"))
  expect(onMarkOwned).toHaveBeenCalledTimes(1)
  expect(renderDeckView({ built: true }).getByText("In its box · 1 missing")).toBeTruthy()
})

it("excludes Commander sideboard cards from ownership and Buy missing by default, with a toggle to include them", () => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "sol-cmm",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        tcgplayerId: 101,
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "rhystic-woe",
        cardId: "ora-rhystic",
        name: "Rhystic Study",
        nameNormalized: "rhystic study",
        setCode: "woe",
        collectorNumber: "1",
        tcgplayerId: 102,
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-11-28T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "rhystic-woe",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 4000,
      updatedAt: "2026-11-28T00:00:00Z",
    },
  ])
  const sol = { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" }
  const considering = {
    name: "Rhystic Study",
    quantity: 1,
    oracleId: "ora-rhystic",
    scryfallId: "rhystic-woe",
    section: "sideboard",
  }

  const commander = renderDeckView({ format: "commander", cards: [sol, considering] })
  expect(commander.getByText("Owned 0/1 · 1 missing")).toBeTruthy()

  fireEvent.press(commander.getByTestId("deck-buy-missing"))
  expect(commander.getByText("Open Card Kingdom · 1")).toBeTruthy()
  fireEvent(commander.getByTestId("store-checkout-include-sideboard"), "valueChange", true)
  expect(commander.getByText("Owned 0/2 · 2 missing")).toBeTruthy()
  expect(commander.getByText("Open Card Kingdom · 2")).toBeTruthy()

  const modern = renderDeckView({ format: "modern", cards: [sol, considering] })
  expect(modern.getByText("Owned 0/2 · 2 missing")).toBeTruthy()
  fireEvent.press(modern.getByTestId("deck-buy-missing"))
  expect(modern.queryByTestId("store-checkout-include-sideboard")).toBeNull()

  addCollectionCard({
    game: "mtg",
    cardId: "ora-sol",
    printingId: "sol-cmm",
    name: "Sol Ring",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
  })
  const ownedMain = renderDeckView({ format: "commander", cards: [sol, considering] })
  expect(ownedMain.getByText("Owned 1/1")).toBeTruthy()
  fireEvent.press(ownedMain.getByTestId("deck-buy-missing"))
  expect(ownedMain.getByText("Open Card Kingdom · 1")).toBeTruthy()
  expect(
    ownedMain.getByTestId("store-checkout-include-sideboard").props.accessibilityState,
  ).toEqual(expect.objectContaining({ checked: true }))
  expect(ownedMain.getByText("Owned 1/2 · 1 missing")).toBeTruthy()

  const onMarkOwned = jest.fn()
  const ownedMainActions = renderDeckView({
    format: "commander",
    cards: [sol, considering],
    onMarkOwned,
  })
  expect(ownedMainActions.queryByTestId("deck-add-to-collection")).toBeNull()
  expect(ownedMainActions.getByTestId("deck-buy-missing")).toBeTruthy()

  const sideOnly = renderDeckView({ format: "commander", cards: [considering] })
  expect(sideOnly.getByText("Owned 0/1 · 1 missing")).toBeTruthy()
  fireEvent.press(sideOnly.getByTestId("deck-buy-missing"))
  expect(sideOnly.getByText("Open Card Kingdom · 1")).toBeTruthy()
  fireEvent(sideOnly.getByTestId("store-checkout-include-sideboard"), "valueChange", true)
})

it("computes Commander deck ownership once per render even with sideboard cards", () => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "sol-cmm",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "rhystic-woe",
        cardId: "ora-rhystic",
        name: "Rhystic Study",
        nameNormalized: "rhystic study",
        setCode: "woe",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-11-28T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "rhystic-woe",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 4000,
      updatedAt: "2026-11-28T00:00:00Z",
    },
  ])
  addCollectionCard({
    game: "mtg",
    cardId: "ora-sol",
    printingId: "sol-cmm",
    name: "Sol Ring",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
  })
  const sol = { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" }
  const considering = {
    name: "Rhystic Study",
    quantity: 1,
    oracleId: "ora-rhystic",
    scryfallId: "rhystic-woe",
    section: "sideboard",
  }

  const ownedSpy = jest.spyOn(localCardDb, "ownedQuantitiesByCardId")
  try {
    renderDeckView({ format: "commander", cards: [sol, considering] })
    expect(ownedSpy).toHaveBeenCalledTimes(1)
  } finally {
    ownedSpy.mockRestore()
  }
})

it("keeps owned badges and prices on sideboard rows while checkout totals stay sideboard-excluded", () => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "sol-cmm",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "rhystic-woe",
        cardId: "ora-rhystic",
        name: "Rhystic Study",
        nameNormalized: "rhystic study",
        setCode: "woe",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-11-28T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "rhystic-woe",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 4000,
      updatedAt: "2026-11-28T00:00:00Z",
    },
  ])
  addCollectionCard({
    game: "mtg",
    cardId: "ora-sol",
    printingId: "sol-cmm",
    name: "Sol Ring",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
  })
  addCollectionCard({
    game: "mtg",
    cardId: "ora-rhystic",
    printingId: "rhystic-woe",
    name: "Rhystic Study",
    setCode: "woe",
    collectorNumber: "1",
    quantity: 1,
  })
  const sol = { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" }
  const considering = {
    name: "Rhystic Study",
    quantity: 1,
    oracleId: "ora-rhystic",
    scryfallId: "rhystic-woe",
    section: "sideboard",
  }

  const view = renderDeckView({ format: "commander", cards: [sol, considering] })
  expect(view.getAllByText("Owned")).toHaveLength(2)
  expect(view.getByText("$40.00")).toBeTruthy()
  expect(view.getByText("Owned 1/1")).toBeTruthy()
})

describe("per-card prices and owned badges in the list", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-cmm",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "bolt-fdn",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "fdn",
          collectorNumber: "100",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "rift-cmm",
          cardId: "ora-rift",
          name: "Cyclonic Rift",
          nameNormalized: "cyclonic rift",
          setCode: "cmm",
          collectorNumber: "84",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 250,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "bolt-fdn",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 150,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "rift-cmm",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 3499,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])
  })

  afterEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("shows formatted prices with Owned, partial Owned ratio, and unowned states and updates reactively", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "sol-cmm",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "bolt-fdn",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })

    const cards = [
      { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" },
      { name: "Lightning Bolt", quantity: 4, oracleId: "ora-bolt", scryfallId: "bolt-fdn" },
      { name: "Cyclonic Rift", quantity: 1, oracleId: "ora-rift", scryfallId: "rift-cmm" },
    ]
    const perRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    try {
      const view = renderDeckView({ format: "modern", cards, onMarkOwned: jest.fn() })
      expect(view.getByText("$2.50")).toBeTruthy()
      expect(view.getByText("Owned")).toBeTruthy()
      expect(view.getByLabelText("1× Sol Ring, $2.50, Owned")).toBeTruthy()
      expect(view.getByText("$1.50")).toBeTruthy()
      expect(view.getByText("Owned 2/4")).toBeTruthy()
      expect(view.getByLabelText("4× Lightning Bolt, $1.50, Owned 2/4")).toBeTruthy()
      expect(view.getByText("$34.99")).toBeTruthy()
      expect(view.getByLabelText("1× Cyclonic Rift, $34.99, Missing")).toBeTruthy()
      expect(view.getByText("Missing")).toBeTruthy()
      expect(perRowSpy).not.toHaveBeenCalled()

      act(() => {
        addCollectionCard({
          game: "mtg",
          cardId: "ora-rift",
          printingId: "rift-cmm",
          name: "Cyclonic Rift",
          setCode: "cmm",
          collectorNumber: "84",
          quantity: 1,
        })
      })
      expect(view.getAllByText("Owned")).toHaveLength(2)
    } finally {
      perRowSpy.mockRestore()
    }
  })
})

describe("multi-select", () => {
  const sideboardCard: DeckCard = {
    name: "Negate",
    quantity: 3,
    scryfallId: "negate",
    section: "sideboard",
    board: "sideboard",
  }

  function SelectableDeck({
    cards = [forest, island, sideboardCard],
    onFocus = jest.fn(),
    onMarkOwned = jest.fn(),
    onPutInToBuy = jest.fn(),
    onMoveTo = jest.fn(),
    onRemove = jest.fn(),
    canSelect = true,
  }: {
    cards?: DeckCard[]
    onFocus?: jest.Mock
    onMarkOwned?: jest.Mock
    onPutInToBuy?: jest.Mock
    onMoveTo?: jest.Mock
    onRemove?: jest.Mock
    canSelect?: boolean
  }) {
    const multiSelect = useDeckMultiSelect(cards, canSelect)
    return (
      <ThemeProvider initialContext="dark">
        <DeckView
          name="Deck"
          game="mtg"
          format="modern"
          cards={cards}
          note=""
          changes={0}
          onBack={jest.fn()}
          onSave={jest.fn()}
          onDiscard={jest.fn()}
          onDetails={jest.fn()}
          cardSearch={{
            deckId: "deck-1",
            onAdd: () => undefined,
            onRemove: jest.fn(),
            cards: () => cards,
            subscribe: () => jest.fn(),
          }}
          onNoteChange={jest.fn()}
          onFocus={onFocus}
          multiSelect={
            canSelect
              ? {
                  selectedKeys: multiSelect.selectedKeys,
                  selectedCount: totalQuantity(multiSelect.selectedCards),
                  onStart: multiSelect.enter,
                  onExit: multiSelect.exit,
                  onToggleCard: multiSelect.toggleCard,
                  onToggleSection: multiSelect.toggleSection,
                  onMarkOwned,
                  onPutInToBuy,
                  onMoveTo,
                  onRemove,
                }
              : undefined
          }
        />
      </ThemeProvider>
    )
  }

  it("enters selection mode on long-press, toggles rows and section headers, and exits via Done", () => {
    const onFocus = jest.fn()
    const onMoveTo = jest.fn()
    const onRemove = jest.fn()
    const view = render(
      <SelectableDeck onFocus={onFocus} onMoveTo={onMoveTo} onRemove={onRemove} />,
    )

    fireEvent(view.getByTestId("deck-card-row-main:forest"), "longPress")
    expect(view.getByText("1 selected")).toBeTruthy()
    expect(view.getByTestId("deck-selection-bar")).toBeTruthy()
    expect(view.getByTestId("deck-card-row-main:forest").props.accessibilityState).toEqual({
      checked: true,
    })

    fireEvent.press(view.getByTestId("deck-card-row-main:island"))
    expect(onFocus).not.toHaveBeenCalled()
    expect(view.getByText("3 selected")).toBeTruthy()

    fireEvent.press(view.getByTestId("deck-section-header-main-Other"))
    expect(view.getByText("Select cards")).toBeTruthy()
    expect(view.queryByTestId("deck-selection-bar")).toBeNull()

    fireEvent.press(view.getByTestId("deck-section-header-sideboard-Sideboard"))
    expect(view.getByText("3 selected")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-selection-move-to"))
    expect(onMoveTo).toHaveBeenCalledTimes(1)
    fireEvent.press(view.getByTestId("deck-selection-remove"))
    expect(onRemove).toHaveBeenCalledTimes(1)

    fireEvent.press(view.getByTestId("deck-selection-done"))
    expect(view.queryByTestId("deck-selection-done")).toBeNull()
    expect(view.queryByTestId("deck-selection-bar")).toBeNull()
  })

  it("preserves selection while filtering and suppresses catalog suggestions in selection mode", () => {
    mockAction.mockClear()
    const view = render(<SelectableDeck />)

    fireEvent(view.getByTestId("deck-card-row-main:forest"), "longPress")
    expect(view.getByText("1 selected")).toBeTruthy()

    fireEvent.changeText(view.getByTestId("deck-search-input"), "isl")
    expect(view.getByText("1 selected")).toBeTruthy()
    fireEvent.press(view.getByTestId("deck-card-row-main:island"))
    expect(view.getByText("3 selected")).toBeTruthy()

    fireEvent.changeText(view.getByTestId("deck-search-input"), "zzzzz")
    expect(view.getByText("No matches")).toBeTruthy()
    expect(mockAction).not.toHaveBeenCalled()
    expect(view.getByText("3 selected")).toBeTruthy()
  })

  it("does not enter selection mode on long-press when selection is disabled", () => {
    const view = render(<SelectableDeck canSelect={false} />)

    fireEvent(view.getByTestId("deck-card-row-main:forest"), "longPress")
    expect(view.queryByTestId("deck-selection-done")).toBeNull()
    expect(view.queryByTestId("deck-selection-bar")).toBeNull()
  })

  it("disables version switching while selecting or busy", () => {
    const onVersion = jest.fn()
    const selectingView = renderDeckView({
      version: { label: "v2", onPress: onVersion },
      multiSelect: {
        selectedKeys: new Set(["main:forest"]),
        selectedCount: 1,
        onStart: jest.fn(),
        onExit: jest.fn(),
        onToggleCard: jest.fn(),
        onToggleSection: jest.fn(),
      },
    })
    fireEvent.press(selectingView.getByTestId("deck-version-button"))
    expect(onVersion).not.toHaveBeenCalled()

    const busyView = renderDeckView({
      busy: true,
      version: { label: "v2", onPress: onVersion },
    })
    fireEvent.press(busyView.getByTestId("deck-version-button"))
    expect(onVersion).not.toHaveBeenCalled()
  })

  it("keeps a long-pressed row checked when press fires on finger-up and still lets a later tap uncheck it", () => {
    const view = render(<SelectableDeck />)
    const row = view.getByTestId("deck-card-row-main:forest")

    fireEvent(row, "pressIn")
    fireEvent(row, "longPress")
    expect(view.getByTestId("deck-card-row-main:forest").props.accessibilityState).toEqual({
      checked: true,
    })

    fireEvent.press(view.getByTestId("deck-card-row-main:forest"))
    expect(view.getByTestId("deck-card-row-main:forest").props.accessibilityState).toEqual({
      checked: true,
    })
    expect(view.getByText("1 selected")).toBeTruthy()

    fireEvent(view.getByTestId("deck-card-row-main:forest"), "pressIn")
    fireEvent.press(view.getByTestId("deck-card-row-main:forest"))
    expect(view.getByTestId("deck-card-row-main:forest").props.accessibilityState).toEqual({
      checked: false,
    })
  })
})
