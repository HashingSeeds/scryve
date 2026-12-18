import type { ComponentProps, ReactNode } from "react"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { addCollectionCard } from "@/features/collection/collectionStore"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { useDeckSearchHost } from "./deckSearchHost"
import { DeckView } from "./DeckView"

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

jest.mock("@/features/stats/DeckStats", () => ({
  DeckStats: ({ deckKey, header }: { deckKey: string; header?: ReactNode }) => {
    const { Text: MockText } = jest.requireActual<typeof import("react-native")>("react-native")
    return (
      <>
        {header}
        <MockText testID="deck-stats-body">{deckKey}</MockText>
      </>
    )
  },
}))

const forest = { name: "Forest", quantity: 1, scryfallId: "forest" }
const island = { name: "Island", quantity: 2, scryfallId: "island" }

function deckView(overrides: Partial<ComponentProps<typeof DeckView>> = {}) {
  const noop = jest.fn()
  return (
    <ThemeProvider initialContext="dark">
      <DeckView
        mode="build"
        onModeChange={noop}
        name="Deck"
        game="mtg"
        format="commander"
        cards={[forest]}
        savedCards={[forest]}
        note=""
        play={null}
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
        onIncrement={noop}
        onDecrement={noop}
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

  fireEvent.press(view.getByLabelText("Decks"))
  expect(onBack).toHaveBeenCalledTimes(1)
})

it.each(["cardsCached", "cardsUnavailable", "editingDisabled", "busy"] as const)(
  "keeps Build card controls disabled for %s while previews remain available",
  (disabledState) => {
    const onIncrement = jest.fn()
    const onDecrement = jest.fn()
    const onFocus = jest.fn()
    const view = renderDeckView({ [disabledState]: true, onFocus, onIncrement, onDecrement })
    expect(view.getByLabelText("Remove Forest")).toBeDisabled()
    expect(view.getByLabelText("Increase Forest")).toBeDisabled()
    fireEvent.press(view.getByLabelText("Remove Forest"))
    fireEvent.press(view.getByLabelText("Increase Forest"))
    expect(onIncrement).not.toHaveBeenCalled()
    expect(onDecrement).not.toHaveBeenCalled()
    fireEvent.press(view.getByLabelText("1× Forest"))
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ scryfallId: "forest" }))
  },
)

it("shows the Play body and no card list in Play", () => {
  const { Text: MockText } = jest.requireActual<typeof import("react-native")>("react-native")
  const view = renderDeckView({
    mode: "play",
    cards: [forest],
    savedCards: [island],
    play: <MockText testID="play-body" />,
  })

  expect(view.getByTestId("play-body")).toBeTruthy()
  expect(view.getByText("Magic · Commander · 2 cards")).toBeTruthy()
  expect(view.queryByLabelText("2× Island")).toBeNull()
  expect(view.queryByLabelText("1× Forest")).toBeNull()
  expect(view.queryByTestId("deck-note-input")).toBeNull()
})

describe("Stats tab", () => {
  it("sits beside Play and Build and shows the deck's stats in place of its list", () => {
    const onModeChange = jest.fn()
    const view = renderDeckView({
      mode: "stats",
      deckKey: "deck-key",
      onModeChange,
      cards: [forest],
      savedCards: [island],
      onStartGame: jest.fn(),
    })

    expect(view.getByTestId("deck-mode-stats").props.accessibilityState).toMatchObject({
      selected: true,
    })
    expect(view.getByTestId("deck-stats-body")).toHaveTextContent("deck-key")
    expect(view.getByText("Magic · Commander · 2 cards")).toBeTruthy()
    expect(view.queryByLabelText("2× Island")).toBeNull()
    expect(view.getByText("Start a game")).toBeTruthy()

    fireEvent.press(view.getByTestId("deck-mode-build"))
    expect(onModeChange).toHaveBeenCalledWith("build")
  })

  it("is absent for a game that keeps no results", () => {
    const view = renderDeckView({ mode: "play", game: "riftbound", format: "constructed" })

    expect(view.getByTestId("deck-mode-build")).toBeTruthy()
    expect(view.queryByTestId("deck-mode-stats")).toBeNull()
  })

  it("does not mount Stats in Play or Build", () => {
    expect(
      renderDeckView({ mode: "play", deckKey: "deck-key" }).queryByTestId("deck-stats-body"),
    ).toBeNull()
    expect(
      renderDeckView({ mode: "build", deckKey: "deck-key" }).queryByTestId("deck-stats-body"),
    ).toBeNull()
  })
})

describe("Play bar", () => {
  it("records a match or starts a game", () => {
    const onAddMatch = jest.fn()
    const onStartGame = jest.fn()
    const view = renderDeckView({ mode: "play", onAddMatch, onStartGame })

    fireEvent.press(view.getByText("Add result"))
    fireEvent.press(view.getByText("Start a game"))
    expect(onAddMatch).toHaveBeenCalledTimes(1)
    expect(onStartGame).toHaveBeenCalledTimes(1)
  })

  it("has no match entry for a game without results", () => {
    const view = renderDeckView({
      mode: "play",
      game: "riftbound",
      format: "constructed",
      onAddMatch: jest.fn(),
    })

    expect(view.queryByText("Add result")).toBeNull()
    expect(view.getByText("Start a game")).toBeTruthy()
  })

  it("gives way to the draft bar while Build has unsaved changes", () => {
    const view = renderDeckView({ mode: "play", changes: 1, onStartGame: jest.fn() })

    expect(view.getByTestId("deck-draft-bar")).toBeTruthy()
    expect(view.queryByTestId("deck-play-bar")).toBeNull()
  })
})

it("switches views from the toggle", () => {
  const onModeChange = jest.fn()
  const view = renderDeckView({ mode: "play", onModeChange })

  fireEvent.press(view.getByTestId("deck-mode-build"))
  expect(onModeChange).toHaveBeenCalledWith("build")
})

describe("draft bar", () => {
  it("shows the save status when nothing changed", () => {
    const view = renderDeckView({ saveStatus: "Synced" })

    expect(view.getByText("Synced")).toBeTruthy()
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
          savedCards: [sol],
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

it("lends /cards its search only while Build can add cards", () => {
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

  view.rerender(<Host mode="play" />)
  expect(view.getByTestId("host")).toHaveTextContent("none")
  view.rerender(<Host editingDisabled />)
  expect(view.getByTestId("host")).toHaveTextContent("none")
  view.rerender(<Host />)
  view.unmount()
  expect(render(<Host mode="play" />).getByTestId("host")).toHaveTextContent("none")
})

describe("sideboard", () => {
  const bolt = { name: "Bolt", quantity: 4, scryfallId: "bolt" }
  const path = { name: "Path", quantity: 2, scryfallId: "path", section: "sideboard" }

  it("counts main and side apart and moves a copy either way with ⇄", () => {
    const onMove = jest.fn()
    const view = renderDeckView({ format: "modern", cards: [bolt, path], onMove })

    expect(view.getByText("Magic · Modern · 4 + 2")).toBeTruthy()
    expect(view.getByText("Sideboard")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Move one Bolt to Sideboard"))
    fireEvent.press(view.getByLabelText("Move one Path to Main deck"))
    expect(onMove.mock.calls).toEqual([[bolt], [path]])
  })

  it("has no ⇄ where the format has no sideboard", () => {
    const onMove = jest.fn()
    expect(
      renderDeckView({
        game: "pokemon",
        format: "standard",
        cards: [bolt],
        onMove,
      }).queryByLabelText(/Move one/),
    ).toBeNull()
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

it("lists deck rule warnings with their fix while building, never blocking the save", () => {
  const poro = { name: "Pouty Poro", quantity: 4, section: "main", cardId: "pouty-poro" }
  const view = renderDeckView({
    game: "riftbound",
    format: "constructed",
    cards: [poro],
    changes: 1,
  })

  expect(view.getByText("Chosen Champion + Main deck: 4 of 40. Add 36.")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-issues-view-all"))
  const sheet = view.getByTestId("deck-issues-sheet")
  expect(within(sheet).getByText("Pouty Poro")).toBeTruthy()
  expect(within(sheet).getByText("4 → 3")).toBeTruthy()
  expect(view.queryByTestId("deck-curve-strip")).toBeNull()
  expect(view.getByTestId("save-version-button")).toBeEnabled()
})

it("offers Add to collection from the ownership bar even before catalog prices load", () => {
  const onAddToCollection = jest.fn()
  const view = renderDeckView({ deckKey: "deck-1", onAddToCollection })

  expect(view.queryByTestId("deck-buy-missing")).toBeNull()
  fireEvent.press(view.getByTestId("deck-add-to-collection"))
  expect(onAddToCollection).toHaveBeenCalledWith("shown")

  fireEvent(view.getByTestId("deck-built-switch"), "valueChange", true)
  fireEvent.press(view.getByTestId("deck-pull-add-missing"))
  expect(onAddToCollection).toHaveBeenCalledWith("saved")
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
  expect(commander.getByText("Owned 0 of 1")).toBeTruthy()
  expect(commander.getByText("1 missing · $2.00")).toBeTruthy()

  fireEvent.press(commander.getByTestId("deck-buy-missing"))
  expect(commander.getByText("Open Card Kingdom · 1")).toBeTruthy()
  fireEvent(commander.getByTestId("store-checkout-include-sideboard"), "valueChange", true)
  expect(commander.getByText("Owned 0 of 2")).toBeTruthy()
  expect(commander.getByText("2 missing · $42.00")).toBeTruthy()
  expect(commander.getByText("Open Card Kingdom · 2")).toBeTruthy()

  const modern = renderDeckView({ format: "modern", cards: [sol, considering] })
  expect(modern.getByText("Owned 0 of 2")).toBeTruthy()
  expect(modern.getByText("2 missing · $42.00")).toBeTruthy()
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
  expect(ownedMain.getByText("Owned 1 of 1")).toBeTruthy()
  fireEvent.press(ownedMain.getByTestId("deck-buy-missing"))
  expect(ownedMain.getByText("Open Card Kingdom · 1")).toBeTruthy()
  expect(
    ownedMain.getByTestId("store-checkout-include-sideboard").props.accessibilityState,
  ).toEqual(expect.objectContaining({ checked: true }))
  expect(ownedMain.getByText("1 missing · $40.00")).toBeTruthy()

  const onAddToCollection = jest.fn()
  const ownedMainActions = renderDeckView({
    format: "commander",
    cards: [sol, considering],
    onAddToCollection,
  })
  expect(ownedMainActions.queryByTestId("deck-add-to-collection")).toBeNull()
  expect(ownedMainActions.getByTestId("deck-buy-missing")).toBeTruthy()

  const sideOnly = renderDeckView({ format: "commander", cards: [considering] })
  expect(sideOnly.getByText("Owned 0 of 1")).toBeTruthy()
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
  expect(view.getByText("Owned 1 of 1")).toBeTruthy()
})

describe("missing-cost line coverage", () => {
  const printings = [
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
  ]
  const cards = [
    { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" },
    { name: "Lightning Bolt", quantity: 1, oracleId: "ora-bolt", scryfallId: "bolt-fdn" },
    { name: "Cyclonic Rift", quantity: 1, oracleId: "ora-rift", scryfallId: "rift-cmm" },
  ]
  const priced = (cents: number, printingId: string) =>
    ({
      game: "mtg",
      printingId,
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: cents,
      updatedAt: "2026-11-28T00:00:00Z",
    }) as const

  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    catalogDb.replacePrintings("mtg", [...printings], "v1")
  })

  afterEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("names the priced copies when the preferred store cannot cover every missing copy", () => {
    catalogDb.replacePrices("mtg", [priced(200, "sol-cmm"), priced(300, "bolt-fdn")])

    const view = renderDeckView({ format: "modern", cards, savedCards: cards })

    expect(view.getByText("Owned 0 of 3")).toBeTruthy()
    expect(view.getByText("3 missing · $5.00 for 2 at Card Kingdom")).toBeTruthy()
  })

  it("shows no cost when no missing copy has a usable price, including zero-cent rows", () => {
    catalogDb.replacePrices("mtg", [{ ...priced(0, "sol-cmm") }])

    const view = renderDeckView({ format: "modern", cards, savedCards: cards })

    expect(view.getByText("Owned 0 of 3")).toBeTruthy()
    expect(view.getByText("3 missing")).toBeTruthy()
    expect(view.queryByText("$0.00")).toBeNull()
  })

  it("keeps the complete line when nothing is missing", () => {
    catalogDb.replacePrices("mtg", [
      priced(200, "sol-cmm"),
      priced(300, "bolt-fdn"),
      priced(400, "rift-cmm"),
    ])
    for (const entry of [
      { cardId: "ora-sol", printingId: "sol-cmm", name: "Sol Ring" },
      { cardId: "ora-bolt", printingId: "bolt-fdn", name: "Lightning Bolt" },
      { cardId: "ora-rift", printingId: "rift-cmm", name: "Cyclonic Rift" },
    ]) {
      addCollectionCard({
        game: "mtg",
        cardId: entry.cardId,
        printingId: entry.printingId,
        name: entry.name,
        setCode: "cmm",
        collectorNumber: "1",
        quantity: 1,
      })
    }

    const view = renderDeckView({ format: "modern", cards, savedCards: cards })

    expect(view.getByText("Owned 3 of 3")).toBeTruthy()
    expect(view.getByText("You own every card in this deck")).toBeTruthy()
  })
})

describe("per-card prices and owned badges in Build list", () => {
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
      const view = renderDeckView({ format: "modern", cards, savedCards: cards })
      expect(view.getByText("$2.50")).toBeTruthy()
      expect(view.getByText("Owned")).toBeTruthy()
      expect(view.getByLabelText("1× Sol Ring, $2.50, Owned")).toBeTruthy()
      expect(view.getByText("$1.50")).toBeTruthy()
      expect(view.getByText("Owned 2/4")).toBeTruthy()
      expect(view.getByLabelText("4× Lightning Bolt, $1.50, Owned 2/4")).toBeTruthy()
      expect(view.getByText("$34.99")).toBeTruthy()
      expect(view.getByLabelText("1× Cyclonic Rift, $34.99")).toBeTruthy()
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

  it("does not show Build row prices or owned badges in Play mode", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "sol-cmm",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })
    const cards = [{ name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "sol-cmm" }]
    const view = renderDeckView({ mode: "play", cards, savedCards: cards })
    expect(view.queryByText("$2.50")).toBeNull()
    expect(view.queryByText("Owned")).toBeNull()
  })
})
