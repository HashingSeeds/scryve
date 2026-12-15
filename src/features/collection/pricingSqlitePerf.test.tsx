import { useState } from "react"
import { fireEvent, render } from "@testing-library/react-native"

import type { DeckCard } from "@/features/decks/deckCards"
import { diffDeckPrices } from "@/features/decks/deckVersionDiff"
import { DeckView } from "@/features/decks/DeckView"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

import { computeDeckOwnership, type DeckOwnershipItem } from "./deckOwnership"
import { NO_STORE_PICKS } from "./storeCheckout"
import { StoreCheckoutSheet } from "./StoreCheckoutSheet"

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: jest.fn() }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}))
jest.mock("@/features/decks/CardSearchScreen", () => ({
  CardSearchScreen: () => null,
}))
jest.mock("@/features/stats/DeckStats", () => ({
  DeckStats: () => null,
}))

const BASICS = ["Plains", "Island", "Swamp", "Mountain", "Forest"] as const
const BASIC_PRINTINGS_PER_LAND = 50
const NON_BASIC_COUNT = 65
const SIDEBOARD_COUNT = 10

function seedCommanderCatalog() {
  const printings: CatalogPrinting[] = []
  const prices: CatalogPrice[] = []
  const now = Date.now()

  const addPriceRows = (printingId: string, baseCents: number) => {
    for (const [source, offset] of [
      ["tcgplayer", 0],
      ["cardkingdom", 25],
      ["manapool", -10],
    ] as const) {
      prices.push({
        game: "mtg",
        printingId,
        finish: "nonfoil",
        source,
        currency: "USD",
        retailCents: Math.max(10, baseCents + offset),
        updatedAt: "2026-12-07T00:00:00Z",
      })
    }
  }

  for (const [landIndex, landName] of BASICS.entries()) {
    const cardId = `ora-basic-${landIndex}`
    for (let p = 0; p < BASIC_PRINTINGS_PER_LAND; p += 1) {
      const printingId = `p-basic-${landIndex}-${p}`
      printings.push({
        game: "mtg",
        printingId,
        cardId,
        name: landName,
        nameNormalized: landName.toLowerCase(),
        setCode: `s${String(p).padStart(2, "0")}`,
        collectorNumber: String(p + 1),
        finishes: ["nonfoil"],
        tcgplayerId: 10_000 + landIndex * 100 + p,
      })
      addPriceRows(printingId, 15 + (p % 20))
    }
  }

  for (let i = 0; i < NON_BASIC_COUNT + SIDEBOARD_COUNT + 5; i += 1) {
    const cardId = `ora-card-${i}`
    for (let v = 0; v < 2; v += 1) {
      const printingId = `p-card-${i}-${v}`
      printings.push({
        game: "mtg",
        printingId,
        cardId,
        name: `Commander Card ${i}`,
        nameNormalized: `commander card ${i}`,
        setCode: v === 0 ? "cmm" : "fdn",
        collectorNumber: String(i + 1),
        finishes: ["nonfoil"],
        tcgplayerId: 50_000 + i * 2 + v,
      })
      addPriceRows(printingId, 100 + (i % 40) * 25 + v * 50)
    }
  }

  catalogDb.replacePrintings("mtg", printings, "stress-v1")
  catalogDb.replacePrices("mtg", prices)
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  catalogDb.setMeta("mtg:prices_cond1_checked_at", String(now))
  catalogDb.setMeta("mtg:prices_as_of", String(now - 60_000))
  catalogDb.setMeta("mtg:printings_variants1_checked_at", String(now))
}

function buildCommanderDeck(): DeckCard[] {
  const cards: DeckCard[] = [
    {
      name: "Commander Card 0",
      quantity: 1,
      section: "commander",
      oracleId: "ora-card-0",
      scryfallId: "p-card-0-0",
    },
  ]
  for (let i = 1; i < NON_BASIC_COUNT; i += 1) {
    cards.push({
      name: `Commander Card ${i}`,
      quantity: 1,
      section: "main",
      oracleId: `ora-card-${i}`,
      scryfallId: `p-card-${i}-0`,
    })
  }
  for (const [landIndex, landName] of BASICS.entries()) {
    cards.push({
      name: landName,
      quantity: 7,
      section: "main",
      oracleId: `ora-basic-${landIndex}`,
      scryfallId: `p-basic-${landIndex}-0`,
    })
  }
  for (let i = NON_BASIC_COUNT; i < NON_BASIC_COUNT + SIDEBOARD_COUNT; i += 1) {
    cards.push({
      name: `Commander Card ${i}`,
      quantity: 1,
      section: "sideboard",
      oracleId: `ora-card-${i}`,
      scryfallId: `p-card-${i}-0`,
    })
  }
  return cards
}

function spyCatalogQueries() {
  return {
    getPrinting: jest.spyOn(catalogDb, "getPrinting"),
    getPrintingsBatch: jest.spyOn(catalogDb, "getPrintingsBatch"),
    findPrintingsByCardId: jest.spyOn(catalogDb, "findPrintingsByCardId"),
    findPrintingsByCardIdsBatch: jest.spyOn(catalogDb, "findPrintingsByCardIdsBatch"),
    findPrintingsByName: jest.spyOn(catalogDb, "findPrintingsByName"),
    findPrintingsByNamesBatch: jest.spyOn(catalogDb, "findPrintingsByNamesBatch"),
    getPricesForPrinting: jest.spyOn(catalogDb, "getPricesForPrinting"),
    getPricesBatch: jest.spyOn(catalogDb, "getPricesBatch"),
    getStoreConditionsForPrinting: jest.spyOn(catalogDb, "getStoreConditionsForPrinting"),
    getStoreConditionsBatch: jest.spyOn(catalogDb, "getStoreConditionsBatch"),
    ownedQuantitiesByCardId: jest.spyOn(localCardDb, "ownedQuantitiesByCardId"),
  }
}

function restoreSpies(spies: ReturnType<typeof spyCatalogQueries>) {
  for (const spy of Object.values(spies)) spy.mockRestore()
}

function CheckoutHost({ items }: { items: DeckOwnershipItem[] }) {
  const [picks, setPicks] = useState(NO_STORE_PICKS)
  return (
    <ThemeProvider>
      <StoreCheckoutSheet
        visible
        game="mtg"
        items={items}
        picks={picks}
        onPicksChange={setPicks}
        onOpenCard={jest.fn()}
        onClose={jest.fn()}
      />
    </ThemeProvider>
  )
}

describe("100-card Commander deck with basic lands SQLite query-count stress test", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    storage.clearAll()
    seedCommanderCatalog()
  })

  it("keeps diffDeckPrices bounded to a single batched price query across two 100-card versions", () => {
    const v1 = buildCommanderDeck()
    const v2 = [
      ...v1.slice(0, -5),
      ...Array.from({ length: 5 }, (_, idx) => ({
        name: `Commander Card ${NON_BASIC_COUNT + SIDEBOARD_COUNT + idx}`,
        quantity: 1,
        section: "main",
        oracleId: `ora-card-${NON_BASIC_COUNT + SIDEBOARD_COUNT + idx}`,
        scryfallId: `p-card-${NON_BASIC_COUNT + SIDEBOARD_COUNT + idx}-0`,
      })),
    ]

    const spies = spyCatalogQueries()
    try {
      const diff = diffDeckPrices("mtg", v1, v2)
      expect(diff.available).toBe(true)
      expect(diff.fromCents).toBeGreaterThan(0)
      expect(diff.toCents).toBeGreaterThan(0)
      expect(spies.getPricesBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPrinting).not.toHaveBeenCalled()
      expect(spies.getPrintingsBatch).not.toHaveBeenCalled()
      expect(spies.findPrintingsByCardId).not.toHaveBeenCalled()
      expect(spies.findPrintingsByCardIdsBatch).not.toHaveBeenCalled()
      expect(spies.findPrintingsByName).not.toHaveBeenCalled()
      expect(spies.findPrintingsByNamesBatch).not.toHaveBeenCalled()
      expect(spies.getPricesForPrinting).not.toHaveBeenCalled()
    } finally {
      restoreSpies(spies)
    }
  })

  it("keeps StoreCheckoutSheet bounded on open, compare tab switch, and 50-printing basic-land picker", () => {
    const deck = buildCommanderDeck()
    const { items } = computeDeckOwnership("mtg", deck)
    expect(items.length).toBeGreaterThanOrEqual(70)

    const spies = spyCatalogQueries()
    try {
      const screen = render(<CheckoutHost items={items} />)

      expect(spies.findPrintingsByCardIdsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPricesBatch).toHaveBeenCalledTimes(1)
      expect(spies.getStoreConditionsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPrinting).not.toHaveBeenCalled()
      expect(spies.findPrintingsByCardId).not.toHaveBeenCalled()
      expect(spies.findPrintingsByName).not.toHaveBeenCalled()
      expect(spies.getPricesForPrinting).not.toHaveBeenCalled()
      expect(spies.getStoreConditionsForPrinting).not.toHaveBeenCalled()

      fireEvent.press(screen.getByTestId("store-checkout-condition-NM"))
      fireEvent.press(screen.getByTestId("store-checkout-condition-Any"))
      expect(spies.getPricesBatch).toHaveBeenCalledTimes(1)
      expect(spies.getStoreConditionsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getStoreConditionsForPrinting).not.toHaveBeenCalled()

      fireEvent.press(screen.getByTestId("store-checkout-tabs-compare"))
      expect(spies.findPrintingsByCardIdsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPricesBatch).toHaveBeenCalledTimes(1)
      expect(spies.getStoreConditionsBatch).toHaveBeenCalledTimes(1)

      fireEvent.press(screen.getByTestId("store-checkout-tabs-cart"))
      fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
      fireEvent.press(screen.getByTestId("store-checkout-line-ora-basic-0"))

      expect(spies.findPrintingsByCardId).not.toHaveBeenCalled()
      expect(spies.getPricesForPrinting).not.toHaveBeenCalled()
      expect(spies.getStoreConditionsForPrinting).not.toHaveBeenCalled()
      expect(spies.findPrintingsByCardIdsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPricesBatch).toHaveBeenCalledTimes(1)
      expect(spies.getStoreConditionsBatch).toHaveBeenCalledTimes(1)
    } finally {
      restoreSpies(spies)
    }
  })

  it("keeps DeckView bounded to one ownership query and batched catalog queries on a 100-card Commander deck", () => {
    const deck = buildCommanderDeck()
    const noop = jest.fn()

    const spies = spyCatalogQueries()
    try {
      render(
        <ThemeProvider initialContext="dark">
          <DeckView
            mode="build"
            onModeChange={noop}
            name="Commander Stress"
            game="mtg"
            format="commander"
            cards={deck}
            savedCards={deck}
            note=""
            play={null}
            changes={0}
            onBack={noop}
            onSave={noop}
            onDiscard={noop}
            onDetails={noop}
            cardSearch={{
              deckId: "stress-deck",
              onAdd: () => undefined,
              onRemove: noop,
              cards: () => deck,
              subscribe: () => noop,
            }}
            onNoteChange={noop}
            onFocus={noop}
            onIncrement={noop}
            onDecrement={noop}
          />
        </ThemeProvider>,
      )

      expect(spies.ownedQuantitiesByCardId).toHaveBeenCalledTimes(1)
      expect(spies.findPrintingsByCardIdsBatch).toHaveBeenCalledTimes(1)
      expect(spies.getPricesBatch.mock.calls.length).toBeLessThanOrEqual(2)
      expect(spies.getPrinting).not.toHaveBeenCalled()
      expect(spies.findPrintingsByCardId).not.toHaveBeenCalled()
      expect(spies.findPrintingsByName).not.toHaveBeenCalled()
      expect(spies.getPricesForPrinting).not.toHaveBeenCalled()
    } finally {
      restoreSpies(spies)
    }
  })
})
