import type { ReactNode } from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import type { ScannedPrintingPayload, ScannedPrintingUpdate } from "@/features/decks/CardScanner"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

import * as cardPricing from "./cardPricing"
import { CardsCollection } from "./CardsCollection"
import { CollectionScanner, scanStart } from "./CollectionScanner"
import {
  addCollectionCard,
  createBinder,
  getCollectionEntry,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"
import {
  addScannedCopy,
  changeScannedCopy,
  removeScannedCopy,
  restoreScannedCopy,
} from "./scannedCopies"
import * as scanSessionModule from "./scanSession"
import { addToToBuy, listToBuy, setToBuyDone } from "./toBuyStore"

type CapturedScannerProps = {
  game: string
  openGamePicker?: boolean
  priceCheck?: boolean
  sessionTotalCents?: number
  onScanPrinting?: (scan: ScannedPrintingPayload) => void
  onUpdatePrinting?: (id: number, update: ScannedPrintingUpdate) => boolean | void
  removeCard?: (name: string, scanId?: number) => void
  restoreCard?: (scanId: number) => boolean | void
  onGameChange?: (next: "mtg" | "pokemon" | "yugioh" | "onepiece") => void
  onClose?: () => void
  into?: {
    title: string
    options: {
      id: string
      label: string
      detail?: string
      selected?: boolean
      onPress: () => void
    }[]
    save?: { label: string; onPress: () => void }
    note?: string
  }
}

let capturedScanner: CapturedScannerProps | undefined
const mockCatalogSyncVersions = new Map<string, number>()

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))
jest.mock("../../../modules/card-text-reader", () => ({
  ...jest.requireActual("../../../modules/card-text-reader"),
  canReadCardText: true,
}))
jest.mock("./catalogSync", () => ({
  useCatalogSync: (game: string) => ({
    version: mockCatalogSyncVersions.get(game) ?? 1,
    syncing: false,
  }),
  catalogVersion: (game: string) => mockCatalogSyncVersions.get(game) ?? 1,
}))
jest.mock("@/features/decks/useCardNameIndex", () => ({
  useCardNameIndex: () => undefined,
}))
jest.mock("@/features/decks/CardSearchScreen", () => ({
  CardSearch: ({ collection }: { collection?: { tabs?: ReactNode; summary?: ReactNode } }) => [
    collection?.tabs,
    collection?.summary,
  ],
}))
jest.mock("./CollectionClaimPrompt", () => ({
  CollectionClaimPrompt: () => null,
}))
jest.mock("expo-router", () => ({ router: {} }))
jest.mock("./TradeCalculatorModal", () => ({
  TradeCalculatorModal: () => null,
}))
jest.mock("./StoreCheckoutSheet", () => ({
  StoreCheckoutSheet: () => null,
}))
jest.mock("./PrintingPickerSheet", () => ({
  PrintingPickerSheet: () => null,
}))
jest.mock("@/features/decks/CardScanner", () => ({
  CardScanner: (props: CapturedScannerProps) => {
    capturedScanner = props
    return null
  },
}))

const printings: CatalogPrinting[] = [
  {
    game: "mtg",
    printingId: "fdn-259",
    cardId: "oracle-sol",
    name: "Sol Ring",
    nameNormalized: "sol ring",
    setCode: "fdn",
    collectorNumber: "259",
    finishes: ["nonfoil", "foil"],
  },
  {
    game: "mtg",
    printingId: "2xm-141",
    cardId: "oracle-bolt",
    name: "Lightning Bolt",
    nameNormalized: "lightning bolt",
    setCode: "2xm",
    collectorNumber: "141",
    finishes: ["nonfoil", "foil"],
  },
]

const initialPrices: CatalogPrice[] = [
  {
    game: "mtg",
    printingId: "fdn-259",
    finish: "nonfoil",
    source: "tcgplayer",
    currency: "USD",
    retailCents: 200,
    updatedAt: "2026-12-01T00:00:00Z",
  },
  {
    game: "mtg",
    printingId: "fdn-259",
    finish: "foil",
    source: "tcgplayer",
    currency: "USD",
    retailCents: 600,
    updatedAt: "2026-12-01T00:00:00Z",
  },
  {
    game: "mtg",
    printingId: "2xm-141",
    finish: "nonfoil",
    source: "tcgplayer",
    currency: "USD",
    retailCents: 150,
    updatedAt: "2026-12-01T00:00:00Z",
  },
]

const UNSORTED = { binderId: undefined }

describe("scanSession incremental tracking", () => {
  beforeEach(() => {
    storage.clearAll()
    localCardDb.clearAll()
    catalogDb.clearAll()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    catalogDb.replacePrintings("mtg", printings, "v1")
    catalogDb.replacePrices("mtg", initialPrices)
    capturedScanner = undefined
    mockCatalogSyncVersions.clear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("maintains exact running totals and per-binder counts across add, edit, remove, restore, reprice, and reset", () => {
    const binderA = createBinder({ kind: "binder", name: "Binder A", game: "mtg" })
    const binderB = createBinder({ kind: "binder", name: "Binder B", game: "mtg" })
    const session = scanSessionModule.createScanSession()

    const id1 = addScannedCopy(
      "mtg",
      {
        name: "Sol Ring",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        setCode: "fdn",
        collectorNumber: "259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      },
      binderA.id,
    )
    scanSessionModule.recordScannedItem(session, 1, {
      entryId: id1,
      binderId: binderA.id,
      cents: cardPricing.unitRetailCents("mtg", getCollectionEntry(id1)!),
    })

    const id2 = addScannedCopy(
      "mtg",
      {
        name: "Sol Ring",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        setCode: "fdn",
        collectorNumber: "259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      },
      binderA.id,
    )
    expect(id2).toBe(id1)
    scanSessionModule.recordScannedItem(session, 2, {
      entryId: id2,
      binderId: binderA.id,
      cents: cardPricing.unitRetailCents("mtg", getCollectionEntry(id2)!),
    })

    const id3 = addScannedCopy(
      "mtg",
      {
        name: "Lightning Bolt",
        cardId: "oracle-bolt",
        printingId: "2xm-141",
        setCode: "2xm",
        collectorNumber: "141",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      },
      binderB.id,
    )
    scanSessionModule.recordScannedItem(session, 3, {
      entryId: id3,
      binderId: binderB.id,
      cents: cardPricing.unitRetailCents("mtg", getCollectionEntry(id3)!),
    })

    expect(session.totalCents).toBe(550)
    expect(session.countsByBinder.get(binderA.id)).toBe(2)
    expect(session.countsByBinder.get(binderB.id)).toBe(1)

    const splitId = changeScannedCopy("mtg", id2, {
      name: "Sol Ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "foil",
      condition: "NM",
    })!
    expect(splitId).not.toBe(id1)
    scanSessionModule.recordScannedItem(session, 2, {
      entryId: splitId,
      binderId: binderA.id,
      cents: cardPricing.unitRetailCents("mtg", getCollectionEntry(splitId)!),
    })
    expect(session.totalCents).toBe(950)
    expect(session.countsByBinder.get(binderA.id)).toBe(2)

    const removed = scanSessionModule.removeScannedItem(session, 3)!
    const snapshot = removeScannedCopy(removed.entryId)!
    expect(session.totalCents).toBe(800)
    expect(session.countsByBinder.has(binderB.id)).toBe(false)

    catalogDb.replacePrices("mtg", [
      { ...initialPrices[0], retailCents: 300 },
      { ...initialPrices[1], retailCents: 900 },
      { ...initialPrices[2], retailCents: 250 },
    ])

    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    expect(scanSessionModule.repriceScanSession(session, "mtg", getCollectionEntry)).toBe(1200)
    expect(batchSpy).toHaveBeenCalledTimes(1)

    const restoredId = restoreScannedCopy(snapshot)
    scanSessionModule.recordScannedItem(session, 3, {
      entryId: restoredId,
      binderId: binderB.id,
      cents: cardPricing.unitRetailCents("mtg", getCollectionEntry(restoredId)!),
    })
    expect(session.totalCents).toBe(1450)
    expect(session.countsByBinder.get(binderB.id)).toBe(1)

    scanSessionModule.resetScanSession(session)
    expect(session.items.size).toBe(0)
    expect(session.totalCents).toBe(0)
    expect(session.countsByBinder.size).toBe(0)
  })

  it("keeps guessed printings unconfirmed through scan undo and moving bought cards, until one is named", () => {
    catalogDb.replacePrintings(
      "mtg",
      [...printings, { ...printings[0], printingId: "cmm-410", setCode: "cmm" }],
      "v2",
    )
    const scan = { name: "Sol Ring", finish: "nonfoil", condition: "NM", language: "en" } as const
    const scanned = addScannedCopy("mtg", scan, undefined)
    expect(getCollectionEntry(scanned)?.printingUnconfirmed).toBe(true)
    const restored = restoreScannedCopy(removeScannedCopy(scanned)!)
    expect(getCollectionEntry(restored)?.printingUnconfirmed).toBe(true)

    addToToBuy("mtg", { name: "Sol Ring", quantity: 2 })
    setToBuyDone("mtg", listToBuy("mtg")[0].id, true)
    const view = render(
      <ThemeProvider>
        <CardsCollection
          game="mtg"
          scanning={false}
          onScan={jest.fn()}
          back={{ label: "Back", onPress: jest.fn() }}
          onGameChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByText("To buy"))
    fireEvent.press(view.getByTestId("collection-move-bought"))
    view.unmount()
    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toEqual([expect.objectContaining({ quantity: 3, printingUnconfirmed: true })])

    changeScannedCopy("mtg", entries[0].id, {
      name: "Sol Ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "nonfoil",
      condition: "NM",
    })
    expect(
      listCollectionEntries({ game: "mtg" }).map(({ quantity, printingUnconfirmed }) => ({
        quantity,
        printingUnconfirmed,
      })),
    ).toEqual(
      expect.arrayContaining([
        { quantity: 1, printingUnconfirmed: undefined },
        { quantity: 2, printingUnconfirmed: true },
      ]),
    )
  })

  it("wires incremental totals, live binder counts, and one-shot price-pack recompute in CollectionScanner", () => {
    const tradeBinder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    addCollectionCard({
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "fdn",
      collectorNumber: "259",
      binderId: tradeBinder.id,
      quantity: 3,
    })

    const fullValuations = jest.spyOn(cardPricing, "valueCollectionEntries")
    const repriceSpy = jest.spyOn(scanSessionModule, "repriceScanSession")
    const view = render(
      <ThemeProvider>
        <CollectionScanner
          start={scanStart("mtg", UNSORTED)}
          onGameChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(capturedScanner).toBeDefined()
    expect(capturedScanner?.sessionTotalCents).toBe(0)

    fullValuations.mockClear()

    act(() => {
      capturedScanner?.onScanPrinting?.({
        id: 1,
        name: "Sol Ring",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        setCode: "fdn",
        collectorNumber: "259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      })
    })
    expect(capturedScanner?.sessionTotalCents).toBe(200)
    expect(fullValuations).not.toHaveBeenCalled()

    act(() => {
      capturedScanner?.into?.options
        .find((option) => option.id === `into-${tradeBinder.id}`)
        ?.onPress()
    })
    act(() => {
      capturedScanner?.onScanPrinting?.({
        id: 2,
        name: "Lightning Bolt",
        cardId: "oracle-bolt",
        printingId: "2xm-141",
        setCode: "2xm",
        collectorNumber: "141",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      })
    })
    expect(capturedScanner?.sessionTotalCents).toBe(350)
    expect(
      capturedScanner?.into?.options.find((option) => option.id === `into-${tradeBinder.id}`)
        ?.detail,
    ).toContain("4")
    expect(fullValuations).not.toHaveBeenCalled()

    act(() => {
      expect(
        capturedScanner?.onUpdatePrinting?.(1, {
          name: "Sol Ring",
          printingId: "fdn-259",
          setCode: "fdn",
          collectorNumber: "259",
          finish: "foil",
          condition: "NM",
        }),
      ).toBe(true)
    })
    expect(capturedScanner?.sessionTotalCents).toBe(750)
    expect(fullValuations).not.toHaveBeenCalled()

    act(() => {
      capturedScanner?.removeCard?.("Lightning Bolt", 2)
    })
    expect(capturedScanner?.sessionTotalCents).toBe(600)
    expect(
      capturedScanner?.into?.options.find((option) => option.id === `into-${tradeBinder.id}`)
        ?.detail,
    ).toContain("3")

    act(() => {
      expect(capturedScanner?.restoreCard?.(2)).toBe(true)
    })
    expect(capturedScanner?.sessionTotalCents).toBe(750)
    expect(
      capturedScanner?.into?.options.find((option) => option.id === `into-${tradeBinder.id}`)
        ?.detail,
    ).toContain("4")
    expect(fullValuations).not.toHaveBeenCalled()

    catalogDb.replacePrices("mtg", [
      { ...initialPrices[0], retailCents: 200 },
      { ...initialPrices[1], retailCents: 1_000 },
      { ...initialPrices[2], retailCents: 250 },
    ])
    mockCatalogSyncVersions.set("mtg", 2)
    view.rerender(
      <ThemeProvider>
        <CollectionScanner
          start={scanStart("mtg", UNSORTED)}
          onGameChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(capturedScanner?.sessionTotalCents).toBe(1_250)
    expect(repriceSpy).toHaveBeenCalledTimes(1)

    fullValuations.mockClear()
    repriceSpy.mockClear()
    act(() => {
      capturedScanner?.onScanPrinting?.({
        id: 3,
        name: "Sol Ring",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        setCode: "fdn",
        collectorNumber: "259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      })
    })
    expect(capturedScanner?.sessionTotalCents).toBe(1_450)
    expect(fullValuations).not.toHaveBeenCalled()
    expect(repriceSpy).not.toHaveBeenCalled()

    act(() => {
      capturedScanner?.onGameChange?.("pokemon")
    })
    expect(capturedScanner?.sessionTotalCents).toBe(0)

    act(() => {
      capturedScanner?.onClose?.()
    })
    view.unmount()
  })

  it("reprices Japanese Pokémon scans when the localized pokemon-ja catalog refreshes", () => {
    catalogDb.replacePrintings(
      "pokemon-ja",
      [
        {
          game: "pokemon-ja",
          printingId: "sv1s-001",
          cardId: "pkm-pika",
          name: "Pikachu",
          nameNormalized: "pikachu",
          setCode: "sv1s",
          collectorNumber: "001",
          finishes: ["nonfoil"],
        },
        {
          game: "pokemon-ja",
          printingId: "sv1s-002",
          cardId: "pkm-eevee",
          name: "Eevee",
          nameNormalized: "eevee",
          setCode: "sv1s",
          collectorNumber: "002",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("pokemon-ja", [
      {
        game: "pokemon-ja",
        printingId: "sv1s-001",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 100,
        updatedAt: "2026-12-01T00:00:00Z",
      },
      {
        game: "pokemon-ja",
        printingId: "sv1s-002",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 200,
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ])

    const view = render(
      <ThemeProvider>
        <CollectionScanner
          start={scanStart("pokemon", UNSORTED)}
          onGameChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    act(() => {
      capturedScanner?.onScanPrinting?.({
        id: 1,
        name: "Pikachu",
        cardId: "pkm-pika",
        printingId: "sv1s-001",
        setCode: "sv1s",
        collectorNumber: "001",
        finish: "nonfoil",
        condition: "NM",
        language: "ja",
      })
    })
    expect(capturedScanner?.sessionTotalCents).toBe(100)

    catalogDb.replacePrices("pokemon-ja", [
      {
        game: "pokemon-ja",
        printingId: "sv1s-001",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 300,
        updatedAt: "2026-12-02T00:00:00Z",
      },
      {
        game: "pokemon-ja",
        printingId: "sv1s-002",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 200,
        updatedAt: "2026-12-02T00:00:00Z",
      },
    ])
    mockCatalogSyncVersions.set("pokemon-ja", 2)
    view.rerender(
      <ThemeProvider>
        <CollectionScanner
          start={scanStart("pokemon", UNSORTED)}
          onGameChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(capturedScanner?.sessionTotalCents).toBe(300)

    act(() => {
      capturedScanner?.onScanPrinting?.({
        id: 2,
        name: "Eevee",
        cardId: "pkm-eevee",
        printingId: "sv1s-002",
        setCode: "sv1s",
        collectorNumber: "002",
        finish: "nonfoil",
        condition: "NM",
        language: "ja",
      })
    })
    expect(capturedScanner?.sessionTotalCents).toBe(500)
    view.unmount()
  })

  it("prices scans without saving them until the player asks", () => {
    const binder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const names = () => listCollectionEntries({ game: "mtg" }).map(({ name }) => name)
    const scan = (id: number, printing: CatalogPrinting) =>
      act(() =>
        capturedScanner?.onScanPrinting?.({
          id,
          name: printing.name,
          cardId: printing.cardId,
          printingId: printing.printingId,
          finish: "nonfoil",
          condition: "NM",
          language: "en",
        }),
      )
    render(
      <ThemeProvider>
        <CollectionScanner start={scanStart("mtg")} onGameChange={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    expect(capturedScanner?.priceCheck).toBe(true)

    scan(1, printings[0])
    scan(2, printings[1])
    act(() => capturedScanner?.removeCard?.("Lightning Bolt", 2))
    expect(capturedScanner?.sessionTotalCents).toBe(200)
    act(() => void capturedScanner?.restoreCard?.(2))
    act(
      () =>
        void capturedScanner?.onUpdatePrinting?.(1, {
          name: "Sol Ring",
          printingId: "fdn-259",
          setCode: "fdn",
          collectorNumber: "259",
          finish: "foil",
          condition: "NM",
        }),
    )
    expect(capturedScanner?.sessionTotalCents).toBe(750)
    expect(names()).toEqual([])

    act(() =>
      capturedScanner?.into?.options.find(({ id }) => id === `into-${binder.id}`)?.onPress(),
    )
    expect(capturedScanner?.priceCheck).toBe(false)
    scan(3, printings[1])
    expect(names()).toEqual(["Lightning Bolt"])

    act(() => capturedScanner?.into?.save?.onPress())
    expect(capturedScanner?.into?.save).toBeUndefined()
    expect(capturedScanner?.sessionTotalCents).toBe(900)
    expect(
      listCollectionEntries({ game: "mtg" })
        .map(({ name, finish, quantity, binderId }) => ({ name, finish, quantity, binderId }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Lightning Bolt", finish: "nonfoil", quantity: 2, binderId: binder.id },
      { name: "Sol Ring", finish: "foil", quantity: 1, binderId: binder.id },
    ])
  })

  it("counts other stores' prices in a price check only while the player counts them", () => {
    catalogDb.replacePrices("mtg", [{ ...initialPrices[0], source: "cardkingdom" }])
    render(
      <ThemeProvider>
        <CollectionScanner start={scanStart("mtg")} onGameChange={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    act(() =>
      capturedScanner?.onScanPrinting?.({
        id: 1,
        name: "Sol Ring",
        cardId: "oracle-sol",
        printingId: "fdn-259",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      }),
    )
    expect(capturedScanner?.sessionTotalCents).toBe(0)
    act(() => storage.set("collection.otherStorePrices", "count"))
    expect(capturedScanner?.sessionTotalCents).toBe(200)
  })

  it("keeps a corrected card where the misread one went after the destination changes", () => {
    const binder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const scan = (id: number, replacesId?: number) =>
      act(() =>
        capturedScanner?.onScanPrinting?.({
          id,
          replacesId,
          name: "Sol Ring",
          cardId: "oracle-sol",
          printingId: "fdn-259",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
        }),
      )
    const pick = (id: string) =>
      act(() => capturedScanner?.into?.options.find((option) => option.id === id)?.onPress())
    const correct = (id: number, replacesId: number) => {
      act(() => capturedScanner?.removeCard?.("Sol Ring", replacesId))
      scan(id, replacesId)
    }
    render(
      <ThemeProvider>
        <CollectionScanner start={scanStart("mtg")} onGameChange={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    scan(1)
    pick(`into-${binder.id}`)
    correct(2, 1)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])

    scan(3)
    pick("into-price-check")
    correct(4, 3)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([
      expect.objectContaining({ name: "Sol Ring", quantity: 1, binderId: binder.id }),
    ])
  })

  it("asks which game to scan only until one has been scanned", () => {
    expect(scanStart("all")).toMatchObject({ openGamePicker: true })
    const view = render(
      <ThemeProvider>
        <CollectionScanner
          start={scanStart("pokemon")}
          onGameChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(scanStart("all")).toMatchObject({ openGamePicker: true })
    act(() =>
      capturedScanner?.onScanPrinting?.({
        id: 1,
        name: "Pikachu",
        finish: "nonfoil",
        condition: "NM",
        language: "en",
      }),
    )
    view.unmount()
    expect(scanStart("all")).toMatchObject({ game: "pokemon", openGamePicker: false })
    expect(scanStart("lorcana")).toMatchObject({ game: "pokemon", openGamePicker: false })
    const binder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    expect(scanStart("all", { binderId: binder.id })).toMatchObject({ game: "mtg" })
  })
})
