import { fireEvent, render, waitFor, within } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import type { DeckCard } from "./deckCards"
import { DeckVersionCompareSheet } from "./DeckVersionCompareSheet"

const mockDetails: Record<string, { manaCost?: string; typeLine: string; oracleText?: string }> = {
  "Forest": { typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)" },
  "Sol Ring": { manaCost: "{1}", typeLine: "Artifact", oracleText: "{T}: Add {C}{C}." },
  "Arcane Signet": {
    manaCost: "{2}",
    typeLine: "Artifact",
    oracleText: "{T}: Add one mana of any color.",
  },
  "Cancel": { manaCost: "{1}{U}{U}", typeLine: "Instant", oracleText: "Counter target spell." },
  "Rhystic Study": {
    manaCost: "{2}{U}",
    typeLine: "Enchantment",
    oracleText: "Whenever an opponent casts a spell, you may draw a card.",
  },
}

let mockDetailsFor: (
  card: DeckCard,
) => { manaCost?: string; typeLine: string; oracleText?: string } | undefined = (card) =>
  mockDetails[card.name]
let mockDetailsPending = false
let mockOnline = true

jest.mock("@/features/connected/useConvexOnline", () => ({
  useConvexOnline: () => mockOnline,
}))

jest.mock("./useDeckCardDetails", () => ({
  useDeckCardDetails: () => ({
    detailsFor: (card: DeckCard) => mockDetailsFor(card),
    detailsPending: mockDetailsPending,
  }),
}))

jest.mock("@/features/collection/catalogSync", () => ({
  ...jest.requireActual("@/features/collection/catalogSync"),
  useCatalogSync: () => ({ supported: true, syncing: false, printingsSyncing: false, version: 1 }),
}))

const mockCatalogPrices = new Map<string, number>([
  ["p-forest", 25],
  ["p-sol", 150],
  ["p-signet", 100],
  ["p-cancel", 25],
  ["p-study", 4200],
])

let mockHasPrices = true

jest.mock("@/storage/catalogDb", () => ({
  catalogDb: {
    hasPrices: () => mockHasPrices,
    getPrintingsBatch: (_game: string, ids: readonly string[]) => {
      const map = new Map()
      for (const printingId of ids) {
        if (!mockCatalogPrices.has(printingId)) continue
        map.set(printingId, {
          game: "mtg",
          printingId,
          cardId: `card-${printingId}`,
          name: printingId,
          nameNormalized: printingId,
          setCode: "tst",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        })
      }
      return map
    },
    findPrintingsByCardIdsBatch: () => new Map(),
    findPrintingsByNamesBatch: () => new Map(),
    getPricesBatch: (_game: string, ids: readonly string[]) => {
      const map = new Map()
      for (const id of ids) {
        const retailCents = mockCatalogPrices.get(id)
        if (retailCents !== undefined) {
          map.set(id, [
            {
              game: "mtg",
              printingId: id,
              finish: "nonfoil",
              source: "tcgplayer",
              currency: "USD",
              retailCents,
              updatedAt: "2026-01-01",
            },
          ])
        }
      }
      return map
    },
  },
}))

const v1Cards: DeckCard[] = [
  { name: "Forest", quantity: 35, printingId: "p-forest", oracleId: "o-forest" },
  { name: "Sol Ring", quantity: 1, printingId: "p-sol", oracleId: "o-sol" },
  { name: "Cancel", quantity: 2, printingId: "p-cancel", oracleId: "o-cancel" },
]

const v2Cards: DeckCard[] = [
  { name: "Forest", quantity: 37, printingId: "p-forest", oracleId: "o-forest" },
  { name: "Sol Ring", quantity: 1, printingId: "p-sol", oracleId: "o-sol" },
  { name: "Arcane Signet", quantity: 1, printingId: "p-signet", oracleId: "o-signet" },
  { name: "Rhystic Study", quantity: 1, printingId: "p-study", oracleId: "o-study" },
]

const versions = [
  { id: "v1", versionNumber: 1, label: "Version 1 · Current", cardQuantity: 38 },
  { id: "v2", versionNumber: 2, label: "Version 2 · Upgraded", cardQuantity: 40 },
]

function renderCompare(overrides: Partial<Parameters<typeof DeckVersionCompareSheet>[0]> = {}) {
  return render(
    <ThemeProvider initialContext="light">
      <DeckVersionCompareSheet
        visible
        onClose={jest.fn()}
        onDismissed={jest.fn()}
        game="mtg"
        format="commander"
        versions={versions}
        activeId="v2"
        getCachedCards={(id) => (id === "v1" ? v1Cards : v2Cards)}
        loadCards={async (id) => (id === "v1" ? v1Cards : v2Cards)}
        {...overrides}
      />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  mockHasPrices = true
  mockDetailsFor = (card) => mockDetails[card.name]
  mockDetailsPending = false
  mockOnline = true
})

describe("DeckVersionCompareSheet", () => {
  it("shows added and cut cards, curve/land/ramp deltas, and price delta", () => {
    const view = renderCompare()

    expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    expect(view.getByTestId("version-compare-cut-total")).toHaveTextContent("\u22122 cut")

    expect(within(view.getByTestId("version-compare-cards-delta")).getByText("+2")).toBeTruthy()
    expect(
      within(view.getByTestId("version-compare-price-delta")).getByText("+$43.00"),
    ).toBeTruthy()
    expect(within(view.getByTestId("version-compare-lands-delta")).getByText("+2")).toBeTruthy()
    expect(within(view.getByTestId("version-compare-ramp-delta")).getByText("+1")).toBeTruthy()
    expect(view.getByTestId("version-compare-curve")).toBeTruthy()

    const addedSection = view.getByTestId("version-compare-added-section")
    expect(within(addedSection).getByText("Arcane Signet")).toBeTruthy()
    expect(within(addedSection).getByText("Forest")).toBeTruthy()
    expect(within(addedSection).getByText("Rhystic Study")).toBeTruthy()

    const cutSection = view.getByTestId("version-compare-cut-section")
    expect(within(cutSection).getByText("Cancel")).toBeTruthy()
  })

  it("reverses added, cut, and delta signs when swapped", () => {
    const view = renderCompare()

    fireEvent.press(view.getByTestId("version-compare-swap"))

    expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+2 added")
    expect(view.getByTestId("version-compare-cut-total")).toHaveTextContent("\u22124 cut")
    expect(
      within(view.getByTestId("version-compare-price-delta")).getByText("\u2212$43.00"),
    ).toBeTruthy()
    expect(
      within(view.getByTestId("version-compare-lands-delta")).getByText("\u22122"),
    ).toBeTruthy()
  })

  it("loads uncached versions asynchronously and renders the diff", async () => {
    const loadCards = jest.fn(async (id: string) => (id === "v1" ? v1Cards : v2Cards))
    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards,
    })

    await waitFor(() => {
      expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    })
    expect(loadCards).toHaveBeenCalledWith("v1")
    expect(loadCards).not.toHaveBeenCalledWith("v2")
  })

  it("shows an offline message when a version is unavailable", async () => {
    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards: async () => undefined,
    })

    await waitFor(() => {
      expect(
        view.getByText("One or both versions are not on this device. Reconnect to compare them."),
      ).toBeTruthy()
    })
  })

  it("recovers an unavailable version after retry", async () => {
    let fail = true
    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards: async (id) => {
        if (id === "v1" && fail) return undefined
        return id === "v1" ? v1Cards : v2Cards
      },
    })

    await waitFor(() => {
      expect(view.getByTestId("version-compare-retry")).toBeTruthy()
    })
    fail = false
    fireEvent.press(view.getByTestId("version-compare-retry"))
    await waitFor(() => {
      expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    })
  })

  it("retries an offline-opened version when connectivity returns", async () => {
    let fail = true
    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards: async (id) => {
        if (id === "v1" && fail) return undefined
        return id === "v1" ? v1Cards : v2Cards
      },
    })
    mockOnline = false
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckVersionCompareSheet
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
          game="mtg"
          format="commander"
          versions={versions}
          activeId="v2"
          getCachedCards={(id) => (id === "v2" ? v2Cards : undefined)}
          loadCards={async (id) => {
            if (id === "v1" && fail) return undefined
            return id === "v1" ? v1Cards : v2Cards
          }}
        />
      </ThemeProvider>,
    )

    await waitFor(() => {
      expect(
        view.getByText("One or both versions are not on this device. Reconnect to compare them."),
      ).toBeTruthy()
    })
    fail = false
    mockOnline = true
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckVersionCompareSheet
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
          game="mtg"
          format="commander"
          versions={versions}
          activeId="v2"
          getCachedCards={(id) => (id === "v2" ? v2Cards : undefined)}
          loadCards={async (id) => {
            if (id === "v1" && fail) return undefined
            return id === "v1" ? v1Cards : v2Cards
          }}
        />
      </ThemeProvider>,
    )

    await waitFor(() => {
      expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    })
  })

  it("hides metric deltas while card details are missing and says so", () => {
    mockDetailsFor = (card) => (card.name === "Sol Ring" ? undefined : mockDetails[card.name])
    const view = renderCompare()

    expect(view.queryByTestId("version-compare-lands-delta")).toBeNull()
    expect(view.queryByTestId("version-compare-curve")).toBeNull()
    expect(view.getByText("Card details are missing, so stats are not compared.")).toBeTruthy()
  })

  it("hides empty-version analysis metrics, omits zero summary chips, and matches rounded average mana delta", () => {
    const emptyView = renderCompare({
      getCachedCards: () => [],
      loadCards: async () => [],
    })
    expect(emptyView.queryByTestId("version-compare-avg-delta")).toBeNull()
    expect(emptyView.queryByTestId("version-compare-curve")).toBeNull()
    emptyView.unmount()

    const cutsOnly = renderCompare({
      getCachedCards: (id) =>
        id === "v1"
          ? [
              { name: "Sol Ring", quantity: 1, printingId: "p-sol" },
              { name: "Cancel", quantity: 2, printingId: "p-cancel" },
            ]
          : [{ name: "Sol Ring", quantity: 1, printingId: "p-sol" }],
    })
    expect(cutsOnly.queryByTestId("version-compare-added-total")).toBeNull()
    expect(cutsOnly.getByTestId("version-compare-cut-total")).toHaveTextContent("\u22122 cut")
    cutsOnly.unmount()

    const addsOnly = renderCompare({
      getCachedCards: (id) =>
        id === "v1"
          ? [{ name: "Sol Ring", quantity: 1, printingId: "p-sol" }]
          : [
              { name: "Sol Ring", quantity: 1, printingId: "p-sol" },
              { name: "Arcane Signet", quantity: 1, printingId: "p-signet" },
            ],
    })
    expect(addsOnly.getByTestId("version-compare-added-total")).toHaveTextContent("+1 added")
    expect(addsOnly.queryByTestId("version-compare-cut-total")).toBeNull()
    addsOnly.unmount()

    const roundingView = renderCompare({
      getCachedCards: (id) =>
        id === "v1"
          ? [
              { name: "Arcane Signet", quantity: 333, printingId: "p-signet" },
              { name: "Cancel", quantity: 167, printingId: "p-cancel" },
            ]
          : [
              { name: "Arcane Signet", quantity: 331, printingId: "p-signet" },
              { name: "Cancel", quantity: 169, printingId: "p-cancel" },
            ],
    })
    const avgRow = roundingView.getByTestId("version-compare-avg-delta")
    expect(within(avgRow).getByText("2.33 → 2.34")).toBeTruthy()
    expect(within(avgRow).getByText("+0.01")).toBeTruthy()
  })

  it("does not cancel or re-fire loadCards when parent re-renders with new callback identities", async () => {
    let resolveLoad: (cards: readonly DeckCard[]) => void = () => {}
    const loadSpy = jest.fn(
      (_id: string) =>
        new Promise<readonly DeckCard[]>((resolve) => {
          resolveLoad = resolve
        }),
    )

    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards: (id) => loadSpy(id),
    })

    expect(loadSpy).toHaveBeenCalledTimes(1)

    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckVersionCompareSheet
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
          game="mtg"
          format="commander"
          versions={versions}
          activeId="v2"
          getCachedCards={(id) => (id === "v2" ? v2Cards : undefined)}
          loadCards={(id) => loadSpy(id)}
        />
      </ThemeProvider>,
    )

    expect(loadSpy).toHaveBeenCalledTimes(1)
    resolveLoad(v1Cards)
    await waitFor(() => {
      expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    })
    expect(loadSpy).toHaveBeenCalledTimes(1)
  })

  it("retries a rejected load automatically when the connection returns", async () => {
    mockOnline = false
    let attempt = 0
    const loadSpy = jest.fn(async () => {
      attempt += 1
      if (attempt === 1) throw new Error("offline")
      return v1Cards
    })

    const view = renderCompare({
      getCachedCards: (id) => (id === "v2" ? v2Cards : undefined),
      loadCards: loadSpy,
    })

    await waitFor(() => {
      expect(view.getByTestId("version-compare-retry")).toBeTruthy()
    })
    expect(loadSpy).toHaveBeenCalledTimes(1)

    mockOnline = true
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckVersionCompareSheet
          visible
          onClose={jest.fn()}
          onDismissed={jest.fn()}
          game="mtg"
          format="commander"
          versions={versions}
          activeId="v2"
          getCachedCards={(id) => (id === "v2" ? v2Cards : undefined)}
          loadCards={loadSpy}
        />
      </ThemeProvider>,
    )

    await waitFor(() => {
      expect(view.getByTestId("version-compare-added-total")).toHaveTextContent("+4 added")
    })
    expect(loadSpy).toHaveBeenCalledTimes(2)
  })
})
