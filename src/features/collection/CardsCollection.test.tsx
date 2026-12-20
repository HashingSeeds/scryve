import { useState } from "react"
import * as Clipboard from "expo-clipboard"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import { OFFLINE_AFTER_MS } from "@/features/connected/boardSyncSignal"
import { saveGuestDeck } from "@/features/decks/guestDeck"
import { parseMagicCards, type MagicCards } from "@/features/decks/localMagicSearch"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { CardsCollection, type CollectionSystem } from "./CardsCollection"
import { syncCatalogPrintingsAndPrices } from "./catalogSync"
import {
  addCollectionCard,
  applySyncedRecords,
  buildDeck,
  createBinder,
  listBinders,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"
import { addToToBuy, listToBuy } from "./toBuyStore"
import { TradeCalculatorModal } from "./TradeCalculatorModal"

const mockAction = jest.fn()
const mockConvex = { action: mockAction, query: jest.fn().mockResolvedValue([]) }
const mockConnection = { isWebSocketConnected: true }
jest.mock("convex/react", () => ({
  useConvex: () => mockConvex,
  useAction: () => mockAction,
  useConvexConnectionState: () => mockConnection,
}))
jest.mock("expo-clipboard", () => ({
  setStringAsync: jest.fn(async () => true),
}))
jest.mock("@/features/decks/useCardNameIndex", () => ({ useCardNameIndex: () => undefined }))
let mockMagicCards: MagicCards | undefined
jest.mock("@/features/decks/useMagicCards", () => ({ useMagicCards: () => mockMagicCards }))
const mockScannerMounted = jest.fn()
const mockScannerProps = jest.fn()
jest.mock("@/features/decks/CardScanner", () => {
  const { Pressable, Text } = jest.requireActual("react-native")
  const { useEffect } = jest.requireActual("react")
  function CardScanner(
    props: Pick<
      CardScannerProps,
      "game" | "openGamePicker" | "onClose" | "onScanPrinting" | "onGameChange" | "into"
    >,
  ) {
    const { onClose, onScanPrinting, onGameChange, into } = props
    mockScannerProps(props)
    useEffect(() => mockScannerMounted(), [])
    return (
      <>
        <Pressable testID="card-scanner-switch" onPress={() => onGameChange?.("pokemon")} />
        <Text testID="card-scanner-title">{into?.title}</Text>
        {into?.options.map((option) => (
          <Pressable
            key={option.id}
            testID={`card-scanner-${option.id}`}
            onPress={option.onPress}
          />
        ))}
        <Pressable
          testID="card-scanner-scan"
          onPress={() =>
            onScanPrinting?.({
              id: Date.now(),
              name: "Sol Ring",
              printingId: "cmm-410",
              finish: "nonfoil",
              condition: "NM",
              language: "en",
            })
          }
        />
        <Pressable testID="card-scanner-close" onPress={onClose} />
      </>
    )
  }
  return { CardScanner }
})
type CardScannerProps = Parameters<typeof import("@/features/decks/CardScanner").CardScanner>[0]

const solRing = {
  game: "mtg",
  cardId: "ora-sol",
  printingId: "cmm-410",
  name: "Sol Ring",
  setCode: "cmm",
  collectorNumber: "410",
}

function renderCards(
  game: CollectionSystem = "mtg",
  scan?: boolean,
  options?: {
    surface?: "myCards" | "search"
    onSelectDeck?: jest.Mock
    onAddDeck?: jest.Mock
    onGameChange?: jest.Mock
  },
) {
  const surface = options?.surface ?? "myCards"
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardsCollection
        active
        surface={surface}
        game={game}
        format={game === "all" ? undefined : "commander"}
        back={{ label: "Play", onPress: jest.fn() }}
        onGameChange={options?.onGameChange ?? jest.fn()}
        onSelectDeck={options?.onSelectDeck}
        onAddDeck={options?.onAddDeck}
        scan={scan}
      />
    </ThemeProvider>,
  )
  const withTabs = Object.assign(view, {
    goToPlaces() {
      if (surface === "myCards") fireEvent.press(view.getByTestId("collection-tabs-places"))
      return withTabs
    },
  })
  return withTabs
}

function renderSearch(
  game: "mtg" | "pokemon" | "ygo" | "lorcana" | "fab" | "riftbound" = "mtg",
  scan?: boolean,
) {
  return renderCards(game, scan, { surface: "search" })
}

function choose(view: ReturnType<typeof renderCards>, action: string) {
  fireEvent.press(view.getByTestId("collection-actions-button"))
  fireEvent.press(view.getByTestId(`deck-action-${action}`))
}

beforeEach(() => {
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  mockConnection.isWebSocketConnected = true
  mockMagicCards = undefined
  clear()
  mockAction.mockReset()
  mockScannerProps.mockReset()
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
        setName: "Commander Masters",
        collectorNumber: "410",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "cmm-410",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 250,
      updatedAt: "2026-11-24T00:00:00Z",
    },
  ])
})

it("makes a place, imports into it, and keeps its cards in Unsorted when it is deleted", () => {
  const view = renderCards().goToPlaces()

  fireEvent.press(view.getByTestId("collection-new-place"))
  fireEvent.changeText(view.getByTestId("place-name-input"), "Trade binder")
  fireEvent.press(view.getByTestId("place-name-submit"))
  const [binder] = listBinders("binder")
  expect(binder.name).toBe("Trade binder")

  choose(view, "import-export")
  fireEvent.changeText(
    view.getByTestId("collection-import-input"),
    "Count,Name,Edition,Collector Number\n2,Sol Ring,CMM,410",
  )
  act(() => fireEvent.press(view.getByTestId("collection-import-submit")))
  expect(listCollectionEntries({ binderId: binder.id })).toHaveLength(1)
  expect(view.getByTestId("collection-import-close")).toBeTruthy()
  fireEvent.press(view.getByTestId("collection-import-close"))
  expect(view.queryByTestId("collection-import-input")).toBeNull()
  expect(view.getByText("CMM · #410 · $5.00")).toBeTruthy()
  expect(view.getByTestId("collection-summary").props.children).toMatch(/^2 cards · \$5\.00/)

  choose(view, "delete-place")
  expect(listBinders("binder")).toHaveLength(0)
  const [kept] = listCollectionEntries({ game: "mtg" })
  expect(kept).toMatchObject({ quantity: 2 })
  expect(kept.binderId).toBeUndefined()
  expect(within(view.getByTestId("collection-place-unsorted")).getByText("2")).toBeTruthy()
})

it("lists each place with its count, and All cards names where each card is", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  addCollectionCard({ ...solRing, quantity: 3, binderId: binder.id })
  addCollectionCard(solRing)
  const view = renderCards().goToPlaces()

  expect(within(view.getByTestId(`collection-place-${binder.id}`)).getByText("3")).toBeTruthy()
  expect(within(view.getByTestId("collection-place-all")).getByText("4")).toBeTruthy()
  expect(view.queryByText("CMM · #410 · $7.50 · Trade binder")).toBeNull()

  fireEvent.press(view.getByTestId("collection-place-all"))
  expect(view.getByText("CMM · #410 · $7.50 · Trade binder")).toBeTruthy()
  expect(view.getByText("CMM · #410 · $2.50 · Unsorted")).toBeTruthy()
})

it("counts a card whose place another device deleted as Unsorted", () => {
  addCollectionCard({ ...solRing, quantity: 2, binderId: "deleted-elsewhere" })
  const view = renderCards().goToPlaces()

  expect(within(view.getByTestId("collection-place-unsorted")).getByText("2")).toBeTruthy()
  fireEvent.press(view.getByTestId("collection-place-unsorted"))
  expect(view.getByTestId("collection-summary").props.children).toMatch(/^2 cards/)
})

it("shows an open place another device deleted as Unsorted, with its cards", () => {
  setCollectionScope("scope-a")
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  addCollectionCard({ ...solRing, binderId: binder.id })
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))

  act(() => {
    applySyncedRecords("scope-a", [
      { type: "binder", ...binder, revision: 2, deletedAt: Date.now(), updatedAt: Date.now() },
    ])
  })

  expect(view.getByText("Unsorted")).toBeTruthy()
  expect(view.getByTestId("collection-summary").props.children).toMatch(/^1 card/)
})

it("moves selected cards to a new place", () => {
  addCollectionCard(solRing)
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId("collection-place-unsorted"))

  fireEvent.press(view.getByTestId("collection-select"))
  fireEvent.press(view.getByText("Sol Ring"))
  fireEvent.press(view.getByTestId("collection-move-selected"))
  fireEvent.press(view.getByTestId("deck-action-move-new"))
  fireEvent.changeText(view.getByTestId("place-name-input"), "Bulk box")
  fireEvent.press(view.getByTestId("place-name-submit"))

  const [box] = listBinders("binder")
  expect(listCollectionEntries({ binderId: box.id })).toEqual([
    expect.objectContaining({ printingId: "cmm-410", quantity: 1 }),
  ])
  expect(view.queryByTestId("collection-move-selected")).toBeNull()
})

it("moves one place's copies from the card sheet", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  const copy = addCollectionCard(solRing)
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId("collection-place-all"))

  fireEvent.press(view.getByText("Sol Ring"))
  expect(view.getByText("Where")).toBeTruthy()
  fireEvent.press(view.getByTestId(`collection-where-move-${copy.id}`))
  fireEvent.press(view.getByTestId(`deck-action-move-${binder.id}`))

  expect(listCollectionEntries({ binderId: binder.id })).toEqual([
    expect.objectContaining({ id: copy.id }),
  ])
})

it("lists owned matches first and adds a catalog card to the open place", async () => {
  const binder = createBinder({ kind: "binder", name: "Cube", game: "mtg" })
  addCollectionCard({ ...solRing, printingId: "old-sol", setCode: "lea", collectorNumber: "1" })
  mockAction.mockResolvedValue([
    { scryfallId: "cmm-410", oracleId: "ora-sol", name: "Sol Ring", typeLine: "Artifact" },
  ])
  jest.useFakeTimers()
  try {
    const view = renderCards().goToPlaces()
    fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))
    fireEvent.changeText(view.getByTestId("card-search-input"), "sol")
    await act(async () => jest.advanceTimersByTime(400))

    expect(view.getAllByText("Catalog").length).toBeGreaterThan(0)
    expect(view.getByText("CMM · #410 · $2.50")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Add Sol Ring"))

    expect(listCollectionEntries({ binderId: binder.id })).toEqual([
      expect.objectContaining({ printingId: "cmm-410", quantity: 1 }),
    ])
    expect(view.queryByText("Catalog")).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

it("counts an owned match as a result when the catalog has none", async () => {
  addCollectionCard({ ...solRing, cardId: "name:sol ring", printingId: "scan:sol ring" })
  mockAction.mockResolvedValue([])
  jest.useFakeTimers()
  try {
    const view = renderSearch()
    fireEvent.changeText(view.getByTestId("card-search-input"), "sol")
    await act(async () => jest.advanceTimersByTime(400))

    expect(view.getByText("Sol Ring")).toBeTruthy()
    expect(view.queryByText("No cards found.")).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

it("narrows owned cards to the picked filters", async () => {
  mockMagicCards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        { name: "Lightning Bolt", scryfallId: "bolt", colorIdentity: "R", typeLine: "Instant" },
        { name: "Sol Ring", scryfallId: "sol", colorIdentity: "", typeLine: "Artifact" },
      ],
    }),
  )
  addCollectionCard(solRing)
  addCollectionCard({
    ...solRing,
    cardId: "ora-bolt",
    printingId: "lea-161",
    name: "Lightning Bolt",
    setCode: "lea",
    collectorNumber: "161",
  })
  mockAction.mockResolvedValue([])
  const view = renderSearch()
  // why: Search hides owned rows idle, so a picked filter must still surface the narrowed owned rows.
  expect(view.queryByText("Sol Ring")).toBeNull()

  fireEvent.press(view.getByTestId("collection-filter-button"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("card-color-R"))
  fireEvent.press(view.getByText("Done"))
  await act(async () => {})

  expect(view.getByText("Lightning Bolt")).toBeTruthy()
  expect(view.queryByText("Sol Ring")).toBeNull()
  // why: active filters hide the idle Search landing summary just like typed search text does.
  expect(view.queryByText("Search the catalog to add cards")).toBeNull()
  expect(view.getByTestId("collection-filter-button").props.accessibilityLabel).toBe("Filters (1)")
})

it.each(["pokemon", "ygo", "lorcana", "fab", "riftbound"] as const)(
  "hides Magic color identity filters for %s",
  (game) => {
    const view = renderSearch(game)
    fireEvent.press(view.getByTestId("collection-filter-button"))

    expect(view.getByTestId("collection-filter-system")).toBeTruthy()
    expect(view.queryByTestId("card-color-W")).toBeNull()
    expect(view.queryByTestId("card-color-match")).toBeNull()
    expect(view.queryByText("Color identity")).toBeNull()
  },
)

it("hides collection.summary when filters are active and restores it on Clear all", async () => {
  mockMagicCards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [{ name: "Sol Ring", scryfallId: "sol", colorIdentity: "", typeLine: "Artifact" }],
    }),
  )
  addCollectionCard(solRing)
  mockAction.mockResolvedValue([])
  const view = renderSearch()
  expect(view.getByText("Search the catalog to add cards")).toBeTruthy()
  expect(view.getByTestId("collection-filter-button").props.accessibilityLabel).toBe("Filters")

  fireEvent.press(view.getByTestId("collection-filter-button"))
  await act(async () => {})
  fireEvent.press(view.getByTestId("card-color-C"))
  fireEvent.press(view.getByText("Name"))
  fireEvent.press(view.getByText("Done"))
  await act(async () => {})

  expect(view.queryByText("Search the catalog to add cards")).toBeNull()
  expect(view.getByText("Sol Ring")).toBeTruthy()
  expect(view.getByTestId("collection-filter-button").props.accessibilityLabel).toBe("Filters (2)")

  fireEvent.press(view.getByTestId("collection-filter-button"))
  fireEvent.press(view.getByText("Clear all"))
  fireEvent.press(view.getByText("Done"))
  await act(async () => {})

  expect(view.getByText("Search the catalog to add cards")).toBeTruthy()
  expect(view.getByTestId("collection-filter-button").props.accessibilityLabel).toBe("Filters")
})

it("switches between Places and To buy without unmounting tabs", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  addCollectionCard({ ...solRing, binderId: binder.id })
  const view = renderCards()
  const tabsNode = view.getByTestId("collection-tabs")
  expect(view.getByTestId("collection-place-all")).toBeTruthy()
  expect(view.getByTestId(`collection-place-${binder.id}`)).toBeTruthy()

  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByTestId("collection-tabs")).toBe(tabsNode)
  expect(view.getByTestId("collection-buy-total")).toBeTruthy()

  fireEvent.press(view.getByTestId("collection-tabs-places"))
  expect(view.getByTestId("collection-tabs")).toBe(tabsNode)
  expect(view.getByTestId("collection-place-all")).toBeTruthy()
  expect(view.getByTestId(`collection-place-${binder.id}`)).toBeTruthy()
})

it("opens straight into the scanner when asked to scan", () => {
  const view = renderCards("mtg", true)
  expect(view.getByTestId("card-scanner-title").props.children).toBe("Scan into Unsorted")
})

it("scans into the open place, switches places from the scanner, and remembers the last one", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))

  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(view.getByTestId("card-scanner-title").props.children).toBe("Scan into Trade binder")
  fireEvent.press(view.getByTestId("card-scanner-scan"))
  expect(listCollectionEntries({ binderId: binder.id })).toHaveLength(1)

  fireEvent.press(view.getByTestId("card-scanner-into-unsorted"))
  expect(view.getByTestId("card-scanner-title").props.children).toBe("Scan into Unsorted")
  fireEvent.press(view.getByTestId("card-scanner-scan"))
  expect(listCollectionEntries({ binderId: null })).toHaveLength(1)
  fireEvent.press(view.getByTestId("card-scanner-close"))

  fireEvent.press(view.getByTestId("card-search-back"))
  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(view.getByTestId("card-scanner-title").props.children).toBe("Scan into Unsorted")
})

it("scans into Unsorted once another device deletes the place being scanned into", () => {
  setCollectionScope("scope-a")
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))
  fireEvent.press(view.getByTestId("collection-scan-button"))

  act(() => {
    applySyncedRecords("scope-a", [
      { type: "binder", ...binder, revision: 2, deletedAt: Date.now(), updatedAt: Date.now() },
    ])
  })
  expect(view.getByTestId("card-scanner-title").props.children).toBe("Scan into Unsorted")
  fireEvent.press(view.getByTestId("card-scanner-scan"))
  expect(listCollectionEntries({ binderId: null })).toHaveLength(1)
})

it("leaves the drill-in and its adds behind when switching tabs", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  addCollectionCard(solRing)
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))
  expect(view.getByText("Trade binder")).toBeTruthy()

  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.queryByTestId("collection-summary")).toBeNull()
  expect(view.queryByText("Sol Ring")).toBeNull()
  expect(view.queryByText("Trade binder")).toBeNull()
})

it("shows only the open game's places", () => {
  createBinder({ kind: "binder", name: "MTG Box", game: "mtg" })
  createBinder({ kind: "binder", name: "Pokemon Box", game: "pokemon" })

  const view = renderCards("mtg").goToPlaces()
  expect(view.getByText("MTG Box")).toBeTruthy()
  expect(view.queryByText("Pokemon Box")).toBeNull()
})

it("revalues the list when a price sync keeps the same row count", async () => {
  catalogDb.setMeta("mtg:printings_checked_at", String(Date.now()))
  catalogDb.setMeta("mtg:prices_cond1_checked_at", String(Date.now()))
  addCollectionCard(solRing)
  const view = renderCards().goToPlaces()
  fireEvent.press(view.getByTestId("collection-place-unsorted"))
  expect(view.getByText("CMM · #410 · $2.50")).toBeTruthy()

  const fetcher = jest.fn(async (input: string | URL | Request) =>
    new URL(String(input)).pathname === "/datasets/mtg/prices.json"
      ? new Response(
          JSON.stringify({ version: "v2", asOf: 1_764_000_000_000, prices: { "cmm-410": [300] } }),
          { status: 200 },
        )
      : new Response(null, { status: 304 }),
  ) as unknown as typeof fetch
  await act(() => syncCatalogPrintingsAndPrices("mtg", { fetcher, force: true }))

  expect(view.getByText("CMM · #410 · $3.00")).toBeTruthy()
})

it("keeps the scanner mounted when it switches games", () => {
  function Collection() {
    const [game, setGame] = useState<CollectionSystem>("mtg")
    return (
      <ThemeProvider initialContext="dark">
        <CardsCollection
          active
          game={game}
          format="commander"
          back={{ label: "Play", onPress: jest.fn() }}
          onGameChange={setGame}
          scan
        />
      </ThemeProvider>
    )
  }
  mockScannerMounted.mockClear()
  const view = render(<Collection />)
  const pokemonBinder = createBinder({ kind: "binder", name: "Pikachu box", game: "pokemon" })

  fireEvent.press(view.getByTestId("card-scanner-switch"))

  expect(view.getByTestId(`card-scanner-into-${pokemonBinder.id}`)).toBeTruthy()
  expect(mockScannerMounted).toHaveBeenCalledTimes(1)
})

it("holds the list while scanning and refreshes it once when the scanner closes", () => {
  addCollectionCard(solRing)
  const list = jest.spyOn(localCardDb, "listCollectionEntries")
  const collectionLists = () =>
    list.mock.calls.filter(([filter]) => filter?.game === "mtg" && !filter.cardId).length
  try {
    const view = renderCards()
    expect(collectionLists()).toBe(1)

    fireEvent.press(view.getByTestId("collection-scan-button"))
    act(() => {
      addCollectionCard(solRing)
    })
    expect(collectionLists()).toBe(1)

    fireEvent.press(view.getByTestId("card-scanner-close"))
    expect(collectionLists()).toBe(2)
  } finally {
    list.mockRestore()
  }
})

it("trades copies from any place, only in the picked condition", () => {
  const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
  addCollectionCard({ ...solRing, finish: "nonfoil", condition: "LP", quantity: 1 })

  const view = render(
    <ThemeProvider initialContext="dark">
      <TradeCalculatorModal visible game="mtg" onClose={jest.fn()} />
    </ThemeProvider>,
  )

  fireEvent.changeText(view.getByTestId("trade-search-input"), "Sol Ring")
  fireEvent.press(view.getByText("Sol Ring · CMM · #410"))
  fireEvent.press(view.getByTestId("trade-commit-button"))
  expect(view.getByTestId("trade-error-message")).toBeTruthy()

  addCollectionCard({
    ...solRing,
    finish: "nonfoil",
    condition: "NM",
    quantity: 2,
    binderId: binder.id,
  })
  fireEvent.press(view.getByTestId("trade-commit-button"))
  expect(view.queryByTestId("trade-error-message")).toBeNull()
  const after = listCollectionEntries({ game: "mtg" })
  expect(after.find((entry) => entry.condition === "LP")?.quantity).toBe(1)
  expect(after.find((entry) => entry.binderId === binder.id)?.quantity).toBe(1)
})

it("marks a card on the To buy list with its count and totals the To buy tab", async () => {
  mockAction.mockResolvedValue([
    { scryfallId: "cmm-410", oracleId: "ora-sol", name: "Sol Ring", typeLine: "Artifact" },
  ])
  jest.useFakeTimers()
  try {
    const search = renderSearch()
    fireEvent.changeText(search.getByTestId("card-search-input"), "sol")
    await act(async () => jest.advanceTimersByTime(400))
    fireEvent.press(search.getByText("Sol Ring"))

    fireEvent.press(await search.findByTestId("card-focus-buy"))
    expect(search.getByText("1×")).toBeTruthy()
    fireEvent.press(search.getByTestId("card-focus-buy"))
    expect(search.getByText("2×")).toBeTruthy()
    fireEvent.press(search.getByTestId("card-focus-close"))

    const view = renderCards()
    expect(within(view.getByTestId("collection-tabs-buy")).getByText("2")).toBeTruthy()
    fireEvent.press(view.getByTestId("collection-tabs-buy"))
    expect(view.getByText("2×")).toBeTruthy()
    fireEvent.press(view.getByText("Sol Ring"))
    expect(await view.findByTestId("card-focus-buy")).toBeTruthy()
    fireEvent.press(view.getByTestId("card-focus-buy"))
    expect(listToBuy("mtg")).toMatchObject([{ printingId: "cmm-410", quantity: 3 }])
  } finally {
    jest.useRealTimers()
  }
})

it("moves checked-off To buy cards into the collection and drops them from the list", () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    cardId: "ora-sol",
    printingId: "cmm-410",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 2,
  })
  addToToBuy("mtg", {
    name: "Rhystic Study",
    cardId: "ora-rhys",
    printingId: "pcy-45",
    setCode: "pcy",
    collectorNumber: "45",
    quantity: 1,
  })
  addToToBuy("mtg", { name: "Lightning Bolt", printingId: "lea-161", quantity: 1 })
  const [sol, rhystic, bolt] = listToBuy("mtg")
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))

  expect(view.queryByTestId("collection-move-bought")).toBeNull()
  fireEvent.press(view.getByTestId(`collection-to-buy-check-${sol.id}`))
  expect(view.getByTestId("collection-move-bought")).toBeTruthy()
  fireEvent.press(view.getByTestId(`collection-to-buy-check-${rhystic.id}`))

  fireEvent.press(view.getByTestId("collection-move-bought"))

  expect(listToBuy("mtg")).toEqual([expect.objectContaining({ id: bolt.id, done: false })])
  const owned = listCollectionEntries({ game: "mtg" })
  expect(owned).toHaveLength(2)
  expect(owned.find((entry) => entry.name === "Sol Ring")).toEqual(
    expect.objectContaining({
      cardId: "ora-sol",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 2,
    }),
  )
  expect(owned.find((entry) => entry.name === "Rhystic Study")).toEqual(
    expect.objectContaining({
      cardId: "ora-rhys",
      printingId: "pcy-45",
      quantity: 1,
    }),
  )
  expect(view.getByTestId("collection-moved-bought").props.children).toBe(
    "Moved 3 copies to your collection",
  )
  expect(view.queryByTestId("collection-move-bought")).toBeNull()

  // why: toggling anything else clears the move confirmation.
  fireEvent.press(view.getByTestId(`collection-to-buy-check-${bolt.id}`))
  expect(view.queryByTestId("collection-moved-bought")).toBeNull()
})

it("keeps uncached stated printings and foil-only finishes when moving bought rows to the collection", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "2ed-270",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "2ed",
        collectorNumber: "270",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "v10-12",
        cardId: "ora-mox",
        name: "Mox Diamond",
        nameNormalized: "mox diamond",
        setCode: "v10",
        collectorNumber: "12",
        finishes: ["foil"],
      },
    ],
    "v1",
  )
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "trc-499",
    setCode: "trc",
    collectorNumber: "499",
    quantity: 1,
  })
  addToToBuy("mtg", {
    name: "Mox Diamond",
    cardId: "ora-mox",
    printingId: "v10-12",
    setCode: "v10",
    collectorNumber: "12",
    quantity: 1,
  })
  const [sol, mox] = listToBuy("mtg")
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.press(view.getByTestId(`collection-to-buy-check-${sol.id}`))
  fireEvent.press(view.getByTestId(`collection-to-buy-check-${mox.id}`))
  fireEvent.press(view.getByTestId("collection-move-bought"))

  const owned = listCollectionEntries({ game: "mtg" })
  expect(owned.find((entry) => entry.name === "Sol Ring")).toEqual(
    expect.objectContaining({
      cardId: "name:sol ring",
      printingId: "trc-499",
      setCode: "trc",
      collectorNumber: "499",
      finish: "nonfoil",
      quantity: 1,
    }),
  )
  expect(owned.find((entry) => entry.name === "Mox Diamond")).toEqual(
    expect.objectContaining({
      cardId: "ora-mox",
      printingId: "v10-12",
      finish: "foil",
      quantity: 1,
    }),
  )
})

it("excludes checked-off cards from remaining totals and copied text, and confirms copy", async () => {
  jest.mocked(Clipboard.setStringAsync).mockClear()
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "cmm-410",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 2,
    priceCents: 250,
  })
  addToToBuy("mtg", {
    name: "Rhystic Study",
    printingId: "pcy-45",
    setCode: "pcy",
    collectorNumber: "45",
    quantity: 1,
    priceCents: 4000,
  })
  const [sol, rhystic] = listToBuy("mtg")
  const view = renderCards()
  expect(within(view.getByTestId("collection-tabs-buy")).getByText("3")).toBeTruthy()

  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByTestId("collection-buy-total").props.children).toBe("3 cards · $45.00")

  fireEvent.press(view.getByTestId(`collection-to-buy-check-${sol.id}`))
  expect(within(view.getByTestId("collection-tabs-buy")).getByText("1")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toBe("1 card · $40.00")

  await act(async () => {
    fireEvent.press(view.getByTestId("collection-copy-list"))
  })
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith("Rhystic Study · PCY · #45 · $40.00")
  expect(within(view.getByTestId("collection-copy-list")).getByText("Copied")).toBeTruthy()

  fireEvent.press(view.getByTestId(`collection-to-buy-check-${rhystic.id}`))
  expect(within(view.getByTestId("collection-tabs-buy")).queryByText("1")).toBeNull()
  expect(view.getByTestId("collection-buy-total").props.children).toBe("0 cards")
  expect(view.queryByTestId("collection-copy-list")).toBeNull()
})

it("preserves the search result printing id without borrowing an older catalog printing's price", async () => {
  mockAction.mockResolvedValue([
    {
      scryfallId: "new-999",
      oracleId: "ora-sol",
      name: "Sol Ring",
      setCode: "new",
      collectorNumber: "999",
      typeLine: "Artifact",
    },
  ])
  jest.useFakeTimers()
  try {
    const view = renderSearch()
    fireEvent.changeText(view.getByTestId("card-search-input"), "sol")
    await act(async () => jest.advanceTimersByTime(400))

    fireEvent.press(view.getByText("Sol Ring"))
    fireEvent.press(await view.findByTestId("card-focus-buy"))
    expect(listToBuy("mtg")).toEqual([
      expect.objectContaining({
        name: "Sol Ring",
        printingId: "new-999",
        setCode: "new",
        collectorNumber: "999",
        quantity: 1,
      }),
    ])
    expect(listToBuy("mtg")[0].priceCents).toBeUndefined()
  } finally {
    jest.useRealTimers()
  }
})

it("does not show Copied when clipboard write returns false or rejects", async () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "cmm-410", quantity: 1, priceCents: 250 })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))

  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false)
  await act(async () => {
    fireEvent.press(view.getByTestId("collection-copy-list"))
  })
  expect(within(view.getByTestId("collection-copy-list")).queryByText("Copied")).toBeNull()

  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error("clipboard denied"))
  await act(async () => {
    fireEvent.press(view.getByTestId("collection-copy-list"))
  })
  expect(within(view.getByTestId("collection-copy-list")).queryByText("Copied")).toBeNull()
})

it("adds the same Pokémon printing from Search and To buy without splitting the row", async () => {
  const card = { game: "pokemon", name: "Pikachu", cardId: "pikachu", printingId: "base1-58" }
  mockAction.mockResolvedValue([card])
  const search = renderSearch("pokemon")
  fireEvent.changeText(search.getByTestId("card-search-input"), "pika")
  fireEvent.press(await search.findByText("Pikachu"))
  fireEvent.press(await search.findByTestId("card-focus-buy"))
  expect(listToBuy("pokemon")).toMatchObject([{ printingId: card.printingId, quantity: 1 }])
  fireEvent.press(search.getByTestId("card-focus-close"))

  const view = renderCards("pokemon")
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.press(view.getByText("Pikachu"))
  fireEvent.press(await view.findByTestId("card-focus-buy"))
  expect(listToBuy("pokemon")).toMatchObject([{ printingId: card.printingId, quantity: 2 }])
})

it("lets players pick a desired condition on To buy rows, includes it in copied text, and carries it when moving to collection", async () => {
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
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "cmm-410",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])
  addToToBuy("mtg", {
    name: "Sol Ring",
    cardId: "ora-sol",
    printingId: "cmm-410",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
    priceCents: 200,
  })
  const [entry] = listToBuy("mtg")
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))

  const pill = view.getByTestId(`collection-to-buy-condition-${entry.id}`)
  expect(within(pill).getByText("Any")).toBeTruthy()

  fireEvent.press(pill)
  fireEvent.press(view.getByTestId("collection-to-buy-condition-option-MP"))
  expect(listToBuy("mtg")[0]).toMatchObject({ condition: "MP", priceCents: 136 })
  expect(
    within(view.getByTestId(`collection-to-buy-condition-${entry.id}`)).getByText("MP"),
  ).toBeTruthy()

  jest.mocked(Clipboard.setStringAsync).mockClear()
  await act(async () => {
    fireEvent.press(view.getByTestId("collection-copy-list"))
  })
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith("Sol Ring · CMM · #410 · MP · $1.36")

  fireEvent.press(view.getByTestId(`collection-to-buy-check-${entry.id}`))
  fireEvent.press(view.getByTestId("collection-move-bought"))
  const owned = listCollectionEntries({ game: "mtg" })
  expect(owned.find((row) => row.printingId === "cmm-410")).toEqual(
    expect.objectContaining({
      name: "Sol Ring",
      condition: "MP",
      quantity: 1,
    }),
  )
})

it("keeps places quiet when offline and waits for a lasting drop before noting offline search", async () => {
  jest.useFakeTimers()
  try {
    const binder = createBinder({ kind: "binder", name: "Scan for testing", game: "mtg" })
    addCollectionCard({ ...solRing, binderId: binder.id })
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          { name: "Sol Ring", scryfallId: "cmm-410", oracleId: "ora-sol", typeLine: "Artifact" },
        ],
      }),
    )
    mockConnection.isWebSocketConnected = false

    const view = renderCards().goToPlaces()
    fireEvent.press(view.getByTestId(`collection-place-${binder.id}`))
    act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS * 2))

    expect(view.getByTestId("collection-summary")).toBeTruthy()
    expect(view.queryByText("You’re offline. Searching the card list on this device.")).toBeNull()
    expect(view.queryByText("You’re offline. Searching cards already in your decks.")).toBeNull()

    fireEvent.changeText(view.getByTestId("card-search-input"), "Sol")
    await act(async () => {})
    expect(view.getByText("You’re offline. Searching the card list on this device.")).toBeTruthy()

    fireEvent.changeText(view.getByTestId("card-search-input"), "")
    await act(async () => {})
    expect(view.queryByText("You’re offline. Searching the card list on this device.")).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

it("does not flash the offline notice during a brief reconnect while searching a collection", async () => {
  jest.useFakeTimers()
  try {
    addCollectionCard(solRing)
    mockMagicCards = parseMagicCards(
      JSON.stringify({
        version: "1",
        cards: [
          { name: "Sol Ring", scryfallId: "cmm-410", oracleId: "ora-sol", typeLine: "Artifact" },
        ],
      }),
    )
    mockConnection.isWebSocketConnected = false

    const view = renderSearch()
    fireEvent.changeText(view.getByTestId("card-search-input"), "Sol")
    await act(async () => {})
    act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS - 1))
    expect(view.queryByText("You’re offline. Searching the card list on this device.")).toBeNull()

    mockConnection.isWebSocketConnected = true
    view.rerender(
      <ThemeProvider initialContext="dark">
        <CardsCollection
          active
          surface="search"
          game="mtg"
          format="commander"
          back={{ label: "Play", onPress: jest.fn() }}
          onGameChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    act(() => jest.advanceTimersByTime(OFFLINE_AFTER_MS))
    expect(view.queryByText("You’re offline. Searching the card list on this device.")).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

it("explains when scanning, pricing, and checkout are unavailable for a game system", () => {
  const view = renderCards("riftbound")

  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(view.getByTestId("collection-scan-unavailable-dialog")).toBeTruthy()
  expect(view.queryByTestId("card-scanner-title")).toBeNull()
  fireEvent.press(view.getByTestId("collection-scan-unavailable-close"))

  fireEvent.press(view.getByTestId("collection-tabs-places"))
  expect(view.getByText("Pricing isn’t available for Riftbound yet.")).toBeTruthy()

  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByTestId("collection-to-buy-checkout-unavailable")).toBeTruthy()
  expect(view.queryByTestId("collection-buy-checkout")).toBeNull()
})

it("opens store checkout from the To buy tab for supported systems", () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    cardId: "ora-sol",
    printingId: "cmm-410",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
    priceCents: 250,
  })
  const view = renderCards("mtg")

  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.press(view.getByTestId("collection-buy-checkout"))

  expect(view.getByTestId("store-checkout-sheet")).toBeTruthy()
  expect(view.queryByTestId("store-checkout-add-to-buy")).toBeNull()
})

it("merges decks into My cards under All, omits duplicate Built decks, and opens scanner game picker from All", () => {
  const onSelectDeck = jest.fn()
  const onAddDeck = jest.fn()
  const deck = saveGuestDeck({
    name: "Picard",
    game: "mtg",
    format: "commander",
    cards: [{ name: "Sol Ring", quantity: 1 }],
  })
  const deckKey = deck.deckKey ?? deck.localId
  buildDeck({ deckKey, name: "Picard", game: "mtg" }, [])
  addCollectionCard({ ...solRing, quantity: 2 })
  addCollectionCard({
    game: "pokemon",
    cardId: "pika",
    printingId: "base1-58",
    name: "Pikachu",
    setCode: "base1",
    collectorNumber: "58",
    quantity: 1,
  })
  addToToBuy("mtg", { name: "Sol Ring", printingId: "cmm-410", quantity: 1 })
  addToToBuy("pokemon", { name: "Pikachu", printingId: "base1-58", quantity: 1 })

  const view = renderCards("all", false, { onSelectDeck, onAddDeck })
  expect(view.getByTestId("my-cards-decks-section")).toBeTruthy()
  expect(view.getByText("Picard")).toBeTruthy()
  expect(view.getByText(/Built/)).toBeTruthy()
  expect(view.queryByText("Built decks")).toBeNull()
  expect(within(view.getByTestId("collection-place-all")).getByText("All cards")).toBeTruthy()
  expect(within(view.getByTestId("collection-place-all")).getByText("3")).toBeTruthy()
  expect(within(view.getByTestId("collection-tabs-buy")).getByText("2")).toBeTruthy()

  fireEvent.press(view.getByTestId("my-cards-add-deck"))
  expect(onAddDeck).toHaveBeenCalledTimes(1)

  fireEvent.press(view.getByText("Picard"))
  expect(onSelectDeck).toHaveBeenCalledWith(expect.objectContaining({ name: "Picard" }))

  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(mockScannerProps).toHaveBeenLastCalledWith(
    expect.objectContaining({ game: "mtg", openGamePicker: true }),
  )
})

it("filters Move destinations to places compatible with every selected card under All", () => {
  const mtgBinder = createBinder({ kind: "binder", name: "Magic Trades", game: "mtg" })
  const pokeBinder = createBinder({ kind: "binder", name: "Pokemon Trades", game: "pokemon" })
  const sharedBinder = createBinder({ kind: "binder", name: "Shared Box" })
  addCollectionCard({ ...solRing, quantity: 1 })
  addCollectionCard({
    game: "pokemon",
    cardId: "pika",
    printingId: "base1-58",
    name: "Pikachu",
    setCode: "base1",
    collectorNumber: "58",
    quantity: 1,
  })

  const view = renderCards("all")
  fireEvent.press(view.getByTestId("collection-place-all"))

  fireEvent.press(view.getByTestId("collection-select"))
  fireEvent.press(view.getByText("Sol Ring"))
  fireEvent.press(view.getByTestId("collection-move-selected"))
  expect(view.getByTestId(`deck-action-move-${mtgBinder.id}`)).toBeTruthy()
  expect(view.getByTestId(`deck-action-move-${sharedBinder.id}`)).toBeTruthy()
  expect(view.queryByTestId(`deck-action-move-${pokeBinder.id}`)).toBeNull()
  fireEvent.press(view.getByTestId("sheet-swipe-down"))

  fireEvent.press(view.getByText("Pikachu"))
  fireEvent.press(view.getByTestId("collection-move-selected"))
  expect(view.getByTestId(`deck-action-move-${sharedBinder.id}`)).toBeTruthy()
  expect(view.queryByTestId(`deck-action-move-${mtgBinder.id}`)).toBeNull()
  expect(view.queryByTestId(`deck-action-move-${pokeBinder.id}`)).toBeNull()
})

it("scopes Import & export and Trade to a concrete game and preserves open binder when scanning under All", () => {
  catalogDb.replacePrintings(
    "pokemon",
    [
      {
        game: "pokemon",
        printingId: "base1-58",
        cardId: "pika",
        name: "Pikachu",
        nameNormalized: "pikachu",
        setCode: "base1",
        setName: "Base Set",
        collectorNumber: "58",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  const pokeBinder = createBinder({ kind: "binder", name: "Pokemon Binder", game: "pokemon" })
  const sharedBinder = createBinder({ kind: "binder", name: "Universal Box" })
  addCollectionCard({
    game: "pokemon",
    cardId: "pika",
    printingId: "base1-58",
    name: "Pikachu",
    setCode: "base1",
    collectorNumber: "58",
    binderId: pokeBinder.id,
    quantity: 1,
  })

  const view = renderCards("all")
  fireEvent.press(view.getByTestId("collection-actions-button"))
  expect(view.queryByTestId("deck-action-import-export")).toBeNull()
  fireEvent.press(view.getByTestId("deck-action-trade"))
  expect(view.getByTestId("deck-action-trade-game-pokemon")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-action-trade-game-pokemon"))
  fireEvent.changeText(view.getByTestId("trade-search-input"), "Pikachu")
  fireEvent.press(view.getByText("Pikachu · BASE1 · #58"))
  fireEvent.press(view.getByText("Back"))

  fireEvent.press(view.getByTestId("collection-actions-button"))
  fireEvent.press(view.getByTestId("deck-action-trade"))
  fireEvent.press(view.getByTestId("deck-action-trade-game-pokemon"))
  expect(view.getByText("Pikachu")).toBeTruthy()
  fireEvent.press(view.getByText("Back"))

  fireEvent.press(view.getByTestId(`collection-place-${sharedBinder.id}`))
  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(mockScannerProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      game: "mtg",
      openGamePicker: true,
      into: expect.objectContaining({ title: "Scan into Universal Box" }),
    }),
  )
  fireEvent.press(view.getByTestId("card-scanner-close"))
  fireEvent.press(view.getByTestId("card-search-back"))

  fireEvent.press(view.getByTestId(`collection-place-${pokeBinder.id}`))
  fireEvent.press(view.getByTestId("collection-actions-button"))
  expect(view.getByTestId("deck-action-import-export")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-action-trade"))
  fireEvent.changeText(view.getByTestId("trade-search-input"), "Pikachu")
  expect(view.getByText("Pikachu · BASE1 · #58")).toBeTruthy()
  fireEvent.press(view.getByText("Back"))

  fireEvent.press(view.getByTestId("collection-scan-button"))
  expect(mockScannerProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      game: "pokemon",
      openGamePicker: true,
      into: expect.objectContaining({ title: "Scan into Pokemon Binder" }),
    }),
  )
})
