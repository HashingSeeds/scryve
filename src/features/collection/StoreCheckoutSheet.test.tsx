import { useState } from "react"
import { Linking } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

import { computeDeckOwnership, type DeckOwnershipItem } from "./deckOwnership"
import { NO_STORE_PICKS } from "./storeCheckout"
import { StoreCheckoutSheet } from "./StoreCheckoutSheet"
import { listToBuy } from "./toBuyStore"

function Checkout({
  visible = true,
  items,
  onOpenCard = jest.fn(),
  onClose = jest.fn(),
}: {
  visible?: boolean
  items: DeckOwnershipItem[]
  onOpenCard?: () => void
  onClose?: () => void
}) {
  const [picks, setPicks] = useState(NO_STORE_PICKS)
  return (
    <ThemeProvider>
      <StoreCheckoutSheet
        visible={visible}
        game="mtg"
        items={items}
        picks={picks}
        onPicksChange={setPicks}
        onOpenCard={onOpenCard}
        onClose={onClose}
      />
    </ThemeProvider>
  )
}

beforeEach(() => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  storage.clearAll()
  // why: mark prices checked now so sheet mount does not fire a live network sync during unit tests.
  catalogDb.setMeta("mtg:prices_cond1_checked_at", String(Date.now()))
  catalogDb.setMeta("mtg:prices_as_of", String(Date.now() - 2 * 3_600_000))
})

test("defaults to Card Kingdom, opens unknown cards in the deck after close, and warns on TCGplayer stock", async () => {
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
      retailCents: 250,
      updatedAt: "2026-11-28T00:00:00Z",
    },
  ])
  const sol = { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 }
  const typo = { name: "Sol Rnig", quantity: 1 }
  const { items } = computeDeckOwnership("mtg", [sol, typo])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const onOpenCard = jest.fn()
  const onClose = jest.fn()

  const screen = render(<Checkout items={items} onOpenCard={onOpenCard} onClose={onClose} />)

  expect(screen.getByText("Prices from 2h ago")).toBeTruthy()
  expect(screen.getByText("Stock not checked")).toBeTruthy()
  expect(
    screen.getByText("Before shipping · Card Kingdom picks the cheapest copy in stock"),
  ).toBeTruthy()
  expect(screen.getByText("No card by this name · Tap to fix")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-excluded-callout")).toBeTruthy()

  fireEvent.press(screen.getByText("Open Card Kingdom with 1 of 2 cards"))
  await act(async () => {})
  expect(openURL).toHaveBeenCalledWith(
    expect.stringContaining("cardkingdom.com/builder?c=1+Sol+Ring"),
  )

  const sheet = (visible: boolean) => (
    <Checkout visible={visible} items={items} onOpenCard={onOpenCard} onClose={onClose} />
  )
  fireEvent.press(screen.getByTestId("store-checkout-line-name:sol rnig"))
  expect(onClose).toHaveBeenCalled()
  expect(onOpenCard).not.toHaveBeenCalled()
  screen.rerender(sheet(false))
  await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(typo))
  screen.rerender(sheet(true))

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  expect(screen.getByText("Not sold at TCGplayer · Not included")).toBeTruthy()
  expect(
    screen.getByText("Before shipping · Optimize the TCGplayer cart for this total"),
  ).toBeTruthy()
  expect(screen.getByTestId("store-checkout-warning-callout")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-open")).toBeDisabled()
})

test("TCGplayer starts from the deck's printing, and a pick or Switch all to cheapest lasts one opened order", async () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      ["sol-cmm", "cmm", 101],
      ["sol-c21", "c21", 102],
      ["sol-sld", "sld", undefined],
    ].map(([printingId, setCode, tcgplayerId]) => ({
      game: "mtg",
      printingId: String(printingId),
      cardId: "ora-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode: String(setCode),
      collectorNumber: "1",
      finishes: ["nonfoil"],
      tcgplayerId: tcgplayerId as number | undefined,
    })),
    "v1",
  )
  catalogDb.replacePrices(
    "mtg",
    [
      ["sol-cmm", 300],
      ["sol-c21", 150],
    ].map(([printingId, retailCents]) => ({
      game: "mtg",
      printingId: String(printingId),
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: Number(retailCents),
      updatedAt: "2026-11-28T00:00:00Z",
    })),
  )
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 2 },
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const cart = async () => {
    fireEvent.press(screen.getByTestId("store-checkout-open"))
    await act(async () => {})
    return decodeURIComponent(String(openURL.mock.lastCall?.[0])).split("c=")[1]
  }
  const screen = render(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))

  expect(screen.getByText("CMM · #1")).toBeTruthy()
  expect(screen.getAllByText("$6.00")).toHaveLength(2)
  expect(await cart()).toBe("2-101")

  fireEvent.press(screen.getByTestId("store-checkout-line-ora-sol"))
  expect(screen.getByTestId("printing-option-sol-sld")).toBeDisabled()
  fireEvent.press(screen.getByTestId("printing-option-sol-c21"))
  expect(screen.getByText("C21 · #1")).toBeTruthy()
  openURL.mockRejectedValueOnce(new Error("No app handles this link"))
  expect(await cart()).toBe("2-102")
  expect(await cart()).toBe("2-102")
  expect(await cart()).toBe("2-101")

  expect(screen.queryByTestId("store-checkout-reset")).toBeNull()
  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  expect(screen.queryByTestId("store-checkout-all-cheapest")).toBeNull()
  fireEvent.press(screen.getByTestId("store-checkout-reset"))
  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  expect(await cart()).toBe("2-102")
  expect(await cart()).toBe("2-101")
})

test("Mana Pool shows once the catalog has its prices, and a pick there leaves the TCGplayer cart alone", async () => {
  catalogDb.replacePrintings(
    "mtg",
    ["cmm", "c21", "sld"].map((setCode, index) => ({
      game: "mtg",
      printingId: `sol-${setCode}`,
      cardId: "ora-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode,
      collectorNumber: "1",
      finishes: ["nonfoil"],
      tcgplayerId: index + 1,
    })),
    "v1",
  )
  catalogDb.replacePrices(
    "mtg",
    [
      ["sol-c21", "tcgplayer", 150],
      ["sol-cmm", "manapool", 300],
      ["sol-sld", "manapool", 500],
    ].map(([printingId, source, retailCents]) => ({
      game: "mtg",
      printingId: String(printingId),
      finish: "nonfoil",
      source: String(source),
      currency: "USD",
      retailCents: Number(retailCents),
      updatedAt: "2026-11-28T00:00:00Z",
    })),
  )
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-c21", quantity: 2 },
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const screen = render(<Checkout items={items} />)
  expect(screen.queryByTestId("store-checkout-manapool")).toBeNull()

  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  screen.rerender(<Checkout visible={false} items={items} />)
  screen.rerender(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-manapool"))
  expect(screen.getByText("CMM · #1")).toBeTruthy()
  fireEvent.press(screen.getByTestId("store-checkout-line-ora-sol"))
  expect(screen.getByTestId("printing-option-sol-c21")).toBeDisabled()
  fireEvent.press(screen.getByTestId("printing-option-sol-sld"))
  expect(screen.getByText("SLD · #1")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  expect(screen.getByText("C21 · #1")).toBeTruthy()
  fireEvent.press(screen.getByTestId("store-checkout-manapool"))
  let launched = (_: boolean) => {}
  openURL.mockReturnValueOnce(new Promise((resolve) => (launched = resolve)))
  fireEvent.press(screen.getByText("Open Mana Pool with 2 cards"))
  const url = new URL(String(openURL.mock.lastCall?.[0]))
  expect(Buffer.from(url.searchParams.get("deck") ?? "", "base64url").toString()).toBe(
    "2 Sol Ring (SLD) 1",
  )

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  fireEvent.press(screen.getByTestId("store-checkout-line-ora-sol"))
  fireEvent.press(screen.getByTestId("printing-option-sol-cmm"))
  await act(async () => launched(true))
  expect(screen.getByText("CMM · #1")).toBeTruthy()
  fireEvent.press(screen.getByTestId("store-checkout-manapool"))
  expect(screen.getByText("CMM · #1")).toBeTruthy()

  catalogDb.setMeta("mtg:mana_pool_priced", "0")
  screen.rerender(<Checkout visible={false} items={items} />)
  screen.rerender(<Checkout items={items} />)
  expect(screen.getByText("Open Card Kingdom with 0 cards")).toBeTruthy()
})

test("Compare tab shows shared-card totals, filters gaps, and stale prices hide low-stock counts", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "rhystic-wot",
        cardId: "ora-rhystic",
        name: "Rhystic Study",
        nameNormalized: "rhystic study",
        setCode: "wot",
        collectorNumber: "25",
        finishes: ["nonfoil"],
        tcgplayerId: 101,
      },
      {
        game: "mtg",
        printingId: "kenessos-j22",
        cardId: "ora-kenessos",
        name: "Kenessos, Priest of Thassa",
        nameNormalized: "kenessos priest of thassa",
        setCode: "j22",
        collectorNumber: "13",
        finishes: ["nonfoil"],
        tcgplayerId: 102,
      },
      {
        game: "mtg",
        printingId: "swords-drc",
        cardId: "ora-swords",
        name: "Swords to Plowshares",
        nameNormalized: "swords to plowshares",
        setCode: "drc",
        collectorNumber: "37",
        finishes: ["nonfoil"],
        tcgplayerId: 103,
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "rhystic-wot",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 7999,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "rhystic-wot",
      finish: "nonfoil",
      source: "manapool",
      currency: "USD",
      retailCents: 6620,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "rhystic-wot",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 7450,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "kenessos-j22",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 3000,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "kenessos-j22",
      finish: "nonfoil",
      source: "manapool",
      currency: "USD",
      retailCents: 2845,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "kenessos-j22",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 2708,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "swords-drc",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 299,
      stockQty: 2,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "swords-drc",
      finish: "nonfoil",
      source: "manapool",
      currency: "USD",
      retailCents: 129,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "swords-drc",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 127,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])
  catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["kenessos-j22"]))

  const { items } = computeDeckOwnership("mtg", [
    { name: "Rhystic Study", oracleId: "ora-rhystic", quantity: 1 },
    { name: "Kenessos, Priest of Thassa", oracleId: "ora-kenessos", quantity: 1 },
    { name: "Swords to Plowshares", oracleId: "ora-swords", quantity: 4 },
  ])

  const screen = render(<Checkout items={items} />)
  expect(screen.getByText("1 out of stock not included")).toBeTruthy()
  expect(screen.getByText("1 low stock")).toBeTruthy()
  expect(screen.getByText("Only 2 in stock")).toBeTruthy()
  expect(screen.getByText("Open Card Kingdom with 5 of 6 cards")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-excluded-callout")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-warning-callout")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-tabs-compare"))
  expect(screen.getByText("Same 1 card at all stores")).toBeTruthy()
  expect(screen.getByText("Only 2 left")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-filter-gaps"))
  expect(screen.queryByTestId("store-checkout-compare-row-ora-rhystic")).toBeNull()
  expect(screen.getByTestId("store-checkout-compare-row-ora-kenessos")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-compare-row-ora-swords")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-compare-store-manapool"))
  fireEvent.press(screen.getByTestId("store-checkout-review-cart"))
  expect(screen.getByText("Open Mana Pool with 6 cards")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-tabs-compare"))
  catalogDb.setMeta("mtg:prices_as_of", String(Date.now() - 48 * 3_600_000))
  screen.rerender(<Checkout visible={false} items={items} />)
  screen.rerender(<Checkout items={items} />)
  expect(screen.getByTestId("store-checkout-stale-banner")).toBeTruthy()
  expect(screen.getByText("Stale stock")).toBeTruthy()
  expect(screen.queryByText("Only 2 left")).toBeNull()

  fireEvent.press(screen.getByTestId("store-checkout-tabs-cart"))
  expect(screen.queryByText("All 6 cards in stock")).toBeNull()
})

test("hides the $0.00 store total when every included cart line is unpriced", () => {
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
        tcgplayerId: 501,
      },
    ],
    "v1",
  )

  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])

  const screen = render(<Checkout items={items} />)
  expect(screen.getByText("1 unpriced")).toBeTruthy()
  expect(screen.queryByText("$0.00")).toBeNull()
})

test("Switch all to cheapest optimizes every available store and Reset restores all stores", () => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  catalogDb.replacePrintings(
    "mtg",
    [
      ["sol-cmm", "cmm", 101],
      ["sol-c21", "c21", 102],
      ["sol-sld", "sld", 103],
    ].map(([printingId, setCode, tcgplayerId]) => ({
      game: "mtg",
      printingId: String(printingId),
      cardId: "ora-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode: String(setCode),
      collectorNumber: "1",
      finishes: ["nonfoil"],
      tcgplayerId: Number(tcgplayerId),
    })),
    "v1",
  )
  catalogDb.replacePrices(
    "mtg",
    [
      ["sol-cmm", "tcgplayer", 300],
      ["sol-c21", "tcgplayer", 150],
      ["sol-cmm", "manapool", 400],
      ["sol-sld", "manapool", 200],
    ].map(([printingId, source, retailCents]) => ({
      game: "mtg",
      printingId: String(printingId),
      finish: "nonfoil",
      source: String(source),
      currency: "USD",
      retailCents: Number(retailCents),
      updatedAt: "2026-11-28T00:00:00Z",
    })),
  )
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 2 },
  ])
  const screen = render(<Checkout items={items} />)

  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$6\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$8\.00/)

  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$3\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$4\.00/)
  expect(screen.queryByTestId("store-checkout-all-cheapest")).toBeNull()

  fireEvent.press(screen.getByTestId("store-checkout-reset"))
  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$6\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$8\.00/)
  expect(screen.queryByTestId("store-checkout-reset")).toBeNull()
})

test("Compare tab omits the green Lowest badge for single-store or tied rows and batches printing picker prices", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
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
        collectorNumber: "",
        finishes: ["nonfoil"],
        tcgplayerId: 101,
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
        tcgplayerId: 102,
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
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "bolt-fdn",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 100,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "bolt-fdn",
      finish: "nonfoil",
      source: "manapool",
      currency: "USD",
      retailCents: 100,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "bolt-fdn",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 100,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])

  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
  ])

  const perRowPriceSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
  try {
    const screen = render(<Checkout items={items} />)
    fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
    expect(screen.getByText("CMM")).toBeTruthy()
    expect(screen.queryByText(/CMM · #/)).toBeNull()

    fireEvent.press(screen.getByTestId("store-checkout-line-ora-sol"))
    expect(perRowPriceSpy).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId("store-checkout-back"))

    fireEvent.press(screen.getByTestId("store-checkout-tabs-compare"))
    expect(screen.queryByText("Lowest")).toBeNull()
    expect(screen.queryByText("Lowest · est.")).toBeNull()
  } finally {
    perRowPriceSpy.mockRestore()
  }
})

test("saves every missing line to To buy, including cards the store cannot sell", () => {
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
        printingId: "kenessos-j22",
        cardId: "ora-kenessos",
        name: "Kenessos, Priest of Thassa",
        nameNormalized: "kenessos priest of thassa",
        setCode: "j22",
        collectorNumber: "13",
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
        tcgplayerId: 102,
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
      retailCents: 250,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "kenessos-j22",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 3000,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "bolt-fdn",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 100,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])
  catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["kenessos-j22"]))

  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 2 },
    {
      name: "Kenessos, Priest of Thassa",
      oracleId: "ora-kenessos",
      scryfallId: "kenessos-j22",
      quantity: 1,
    },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
    { name: "Sol Rnig", quantity: 1 },
  ])

  const screen = render(<Checkout items={items} />)
  expect(screen.getByText("Out of stock at Card Kingdom · Not included")).toBeTruthy()
  expect(screen.getByText("Not sold at Card Kingdom · Not included")).toBeTruthy()
  expect(screen.getByText("No card by this name · Tap to fix")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-add-to-buy"))
  expect(screen.getByText("Added 5 to To buy")).toBeTruthy()
  const list = listToBuy("mtg")
  expect(list).toHaveLength(4)
  expect(list.find((entry) => entry.cardId === "ora-sol")).toMatchObject({
    name: "Sol Ring",
    printingId: "sol-cmm",
    quantity: 2,
    priceCents: 250,
    done: false,
  })
  const outOfStock = list.find((entry) => entry.cardId === "ora-kenessos")
  expect(outOfStock).toMatchObject({
    name: "Kenessos, Priest of Thassa",
    printingId: "kenessos-j22",
    quantity: 1,
    done: false,
  })
  expect(outOfStock?.priceCents).toBeUndefined()
  expect(outOfStock?.setCode).toBeUndefined()
  expect(list.find((entry) => entry.cardId === "ora-bolt")).toMatchObject({
    name: "Lightning Bolt",
    printingId: "bolt-fdn",
    quantity: 1,
    done: false,
  })
  const unknown = list.find((entry) => entry.name === "Sol Rnig")
  expect(unknown).toMatchObject({ cardId: "name:sol rnig", quantity: 1, done: false })
  expect(unknown?.printingId).toBeUndefined()
  expect(unknown?.priceCents).toBeUndefined()

  fireEvent.press(screen.getByTestId("store-checkout-add-to-buy"))
  expect(screen.getByText("Already on To buy")).toBeTruthy()
  expect(screen.queryByText("Added 5 to To buy")).toBeNull()
  expect(listToBuy("mtg")).toHaveLength(4)

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  expect(screen.queryByText("Already on To buy")).toBeNull()
})

test("saves the chosen printing's set and collector number with the missing card", () => {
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
        tcgplayerId: 101,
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
      retailCents: 175,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])
  const screen = render(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  fireEvent.press(screen.getByTestId("store-checkout-add-to-buy"))
  expect(screen.getByText("Added 1 to To buy")).toBeTruthy()
  expect(listToBuy("mtg")).toEqual([
    expect.objectContaining({
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "sol-cmm",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
      priceCents: 175,
      done: false,
    }),
  ])
})

test("Cart tab uses a plain Compare label until Compare is computed", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "sol-unpriced",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "sld",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "sol-cheap",
        cardId: "ora-sol",
        name: "Sol Ring",
        nameNormalized: "sol ring",
        setCode: "cmm",
        collectorNumber: "410",
        finishes: ["nonfoil"],
        tcgplayerId: 101,
      },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    {
      game: "mtg",
      printingId: "sol-cheap",
      finish: "nonfoil",
      source: "cardkingdom",
      currency: "USD",
      retailCents: 150,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "sol-cheap",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 175,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])

  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-unpriced", quantity: 1 },
  ])
  const screen = render(<Checkout items={items} />)
  expect(screen.getByTestId("store-checkout-tabs-compare")).toHaveTextContent("Compare")
  expect(screen.queryByText("Compare (1)")).toBeNull()

  fireEvent.press(screen.getByTestId("store-checkout-tabs-compare"))
  expect(screen.getByTestId("store-checkout-tabs-compare")).toHaveTextContent("Compare")
})

test("switching minimum condition updates prices, below-condition warnings, cart handoff note, and To buy condition", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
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
        tcgplayerId: 101,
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
      retailCents: 300,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "manapool",
      currency: "USD",
      retailCents: 200,
      updatedAt: "2026-12-03T00:00:00Z",
    },
    {
      game: "mtg",
      printingId: "sol-cmm",
      finish: "nonfoil",
      source: "tcgplayer",
      currency: "USD",
      retailCents: 210,
      updatedAt: "2026-12-03T00:00:00Z",
    },
  ])
  catalogDb.replaceStoreConditions("mtg", [
    {
      game: "mtg",
      printingId: "sol-cmm",
      store: "cardkingdom",
      lpCents: 240,
      anyCents: 150,
    },
    {
      game: "mtg",
      printingId: "sol-cmm",
      store: "manapool",
      nmCents: 260,
      lpCents: 200,
      anyCents: 130,
    },
  ])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])

  const screen = render(<Checkout items={items} />)
  expect(screen.getAllByText("$2.40").length).toBeGreaterThan(0)
  expect(screen.getByTestId("store-checkout-condition-note")).toHaveTextContent(
    "Set condition in Card Kingdom's cart",
  )

  fireEvent.press(screen.getByTestId("store-checkout-condition-NM"))
  expect(screen.getByText("1 LP or lower only")).toBeTruthy()
  expect(
    screen.getByText("Condition note: Sol Ring only in LP or lower at Card Kingdom."),
  ).toBeTruthy()
  expect(screen.getByText("$2.60")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-add-to-buy"))
  expect(listToBuy("mtg")[0].condition).toBe("NM")

  fireEvent.press(screen.getByTestId("store-checkout-condition-Any"))
  expect(screen.queryByText("1 LP or lower only")).toBeNull()
  expect(screen.getAllByText("$1.50").length).toBeGreaterThan(0)
  expect(screen.getByText("$1.30")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  expect(screen.getByTestId("store-checkout-condition-note")).toHaveTextContent(
    "Market estimate isn't filtered by condition · Set condition in TCGplayer's cart",
  )
})
