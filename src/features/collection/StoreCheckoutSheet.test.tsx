import { useState } from "react"
import { Linking, Pressable } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import type { DeckCard } from "@/features/decks/deckCards"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

import { computeDeckOwnership, type DeckOwnershipItem } from "./deckOwnership"
import { NO_STORE_PICKS, type StorePicks } from "./storeCheckout"
import { StoreCheckoutSheet } from "./StoreCheckoutSheet"
import { listToBuy } from "./toBuyStore"

function Checkout({
  visible = true,
  items,
  onChangeCard,
  onClose = jest.fn(),
}: {
  visible?: boolean
  items: DeckOwnershipItem[]
  onChangeCard?: (card: DeckCard) => void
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
        onChangeCard={onChangeCard}
        onClose={onClose}
      />
    </ThemeProvider>
  )
}

function printing(
  printingId: string,
  cardId: string,
  name: string,
  setCode: string,
  tcgplayerId?: number,
): CatalogPrinting {
  return {
    game: "mtg",
    printingId,
    cardId,
    name,
    nameNormalized: name.toLowerCase(),
    setCode,
    collectorNumber: "1",
    finishes: ["nonfoil"],
    tcgplayerId,
  }
}

function price(
  printingId: string,
  source: string,
  retailCents: number,
  stockQty?: number,
): CatalogPrice {
  return {
    game: "mtg",
    printingId,
    finish: "nonfoil",
    source,
    currency: "USD",
    retailCents,
    stockQty,
    updatedAt: "2026-12-03T00:00:00Z",
  }
}

function lastCart(openURL: jest.SpyInstance) {
  return decodeURIComponent(String(openURL.mock.lastCall?.[0]))
}

beforeEach(() => {
  localCardDb.clearAll()
  catalogDb.clearAll()
  storage.clearAll()
  // why: mark prices checked now so sheet mount does not fire a live network sync during unit tests.
  catalogDb.setMeta("mtg:prices_cond1_checked_at", String(Date.now()))
  catalogDb.setMeta("mtg:prices_as_of", String(Date.now() - 2 * 3_600_000))
})

test("lists cards the store can't fill under Needs a decision, and Change card runs once the sheet is gone", async () => {
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm")], "v1")
  catalogDb.replacePrices("mtg", [price("sol-cmm", "cardkingdom", 250)])
  const typo = { name: "Sol Rnig", quantity: 1 }
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 },
    typo,
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const onChangeCard = jest.fn()
  const onClose = jest.fn()
  const sheet = (visible: boolean) => (
    <Checkout visible={visible} items={items} onChangeCard={onChangeCard} onClose={onClose} />
  )
  const screen = render(sheet(true))

  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(
    "Card Kingdom1 of 2 cards · 1 unknown$2.50",
  )
  expect(
    screen.getByText("Prices from 2h ago · Card Kingdom picks the cheapest copy in stock"),
  ).toBeTruthy()
  expect(screen.getByText("Needs a decision")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-decision-name:sol rnig")).toHaveTextContent(
    "1×Sol RnigLeft out",
  )

  fireEvent.press(screen.getByText("Open Card Kingdom · 1"))
  await act(async () => {})
  expect(lastCart(openURL)).toContain("cardkingdom.com/builder?c=1+Sol+Ring")

  fireEvent.press(screen.getByTestId("store-checkout-decision-name:sol rnig"))
  expect(screen.getByText("No card by this name")).toBeTruthy()
  expect(screen.queryByTestId("store-checkout-buy-elsewhere")).toBeNull()
  fireEvent.press(screen.getByTestId("store-checkout-change-card"))
  expect(onChangeCard).not.toHaveBeenCalled()
  screen.rerender(sheet(false))
  await waitFor(() => expect(onChangeCard).toHaveBeenCalledWith(typo))
})

test("moving a card to another store splits the order into numbered carts opened in turn", async () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101),
      printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn", 102),
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "cardkingdom", 250),
    price("sol-cmm", "tcgplayer", 150),
    price("bolt-fdn", "tcgplayer", 100),
  ])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 2 },
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const onClose = jest.fn()
  const screen = render(<Checkout items={items} onClose={onClose} />)
  const decide = () => fireEvent.press(screen.getByTestId("store-checkout-decision-ora-bolt"))

  decide()
  expect(screen.getByText("Not available at Card Kingdom")).toBeTruthy()
  fireEvent.press(screen.getByText("Buy at TCGplayer · $2.00"))
  expect(screen.getByTestId("store-checkout-decision-ora-bolt")).toHaveTextContent(
    "2×Lightning BoltAt TCGplayer",
  )
  expect(screen.getByTestId("store-checkout-add-to-buy")).toBeTruthy()

  decide()
  fireEvent.press(screen.getByTestId("store-checkout-leave"))
  expect(screen.getByText("Open Card Kingdom · 1")).toBeTruthy()

  decide()
  fireEvent.press(screen.getByTestId("store-checkout-buy-elsewhere"))
  fireEvent.press(screen.getByText("1 · Open Card Kingdom · 1"))
  await act(async () => {})
  expect(lastCart(openURL)).toContain("c=1+Sol+Ring")
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByText("✓ Opened Card Kingdom")).toBeTruthy()

  fireEvent.press(screen.getByText("2 · Open TCGplayer · 2"))
  await act(async () => {})
  expect(lastCart(openURL).split("c=")[1]).toBe("2-102")
  expect(onClose).toHaveBeenCalled()
})

test("All buys every copy in the list, including ones the player owns", () => {
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm")], "v1")
  catalogDb.replacePrices("mtg", [price("sol-cmm", "cardkingdom", 250)])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", quantity: 3 },
  ])
  const owned = items.map((item) => ({ ...item, owned: 1, missing: item.needed - 1 }))
  const screen = render(<Checkout items={owned} />)

  expect(screen.getByText("Buy")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-scope-missing")).toHaveTextContent("Missing 2")
  expect(screen.getByTestId("store-checkout-scope-all")).toHaveTextContent("All 3")
  expect(screen.getByText("Open Card Kingdom · 2")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-scope-all"))
  expect(screen.getByText("Open Card Kingdom · 3")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(/\$7\.50/)
})

test("keeps an unpriced TCGplayer card in its cart until the player decides otherwise", () => {
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 501)], "v1")
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])
  const screen = render(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))

  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(
    "TCGplayerAll 1 card · Market price est. · 1 unpriced",
  )
  expect(screen.queryByText("$0.00")).toBeNull()
  expect(screen.getByTestId("store-checkout-decision-ora-sol")).toHaveTextContent(
    "1×Sol RingKept in cart",
  )
  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-sol"))
  expect(screen.getByText("No price")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-leave")).toHaveTextContent("Leave out")
  expect(screen.getByText("Open TCGplayer · 1")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-leave"))
  expect(screen.getByTestId("store-checkout-decision-ora-sol")).toHaveTextContent(/Left out/)
  expect(screen.getByTestId("store-checkout-open")).toBeDisabled()
  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-sol"))
  expect(screen.getByTestId("store-checkout-leave")).toHaveTextContent("Keep")
  fireEvent.press(screen.getByTestId("store-checkout-leave"))
  expect(screen.getByText("Open TCGplayer · 1")).toBeTruthy()
})

test("Compare cards picks a printing for one order, and the options switch every cart to cheapest or back", async () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101),
      printing("sol-c21", "ora-sol", "Sol Ring", "c21", 102),
      printing("sol-sld", "ora-sol", "Sol Ring", "sld"),
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "tcgplayer", 300),
    price("sol-c21", "tcgplayer", 150),
    price("sol-cmm", "manapool", 400),
    price("sol-sld", "manapool", 200),
  ])
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 2 },
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const cart = async () => {
    fireEvent.press(screen.getByTestId("store-checkout-open"))
    await act(async () => {})
    return lastCart(openURL).split("c=")[1]
  }
  const screen = render(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$6\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$8\.00/)
  expect(await cart()).toBe("2-101")

  fireEvent.press(screen.getByTestId("store-checkout-view"))
  expect(screen.getByTestId("store-checkout-cell-tcgplayer-ora-sol")).toHaveTextContent(/CMM · #1/)
  fireEvent.press(screen.getByTestId("store-checkout-cell-tcgplayer-ora-sol"))
  expect(screen.getByTestId("printing-option-sol-sld")).toBeDisabled()
  fireEvent.press(screen.getByTestId("printing-option-sol-c21"))
  expect(screen.getByTestId("store-checkout-cell-tcgplayer-ora-sol")).toHaveTextContent(/C21 · #1/)
  expect(screen.getByTestId("store-checkout-cell-manapool-ora-sol")).toHaveTextContent(/CMM · #1/)
  openURL.mockRejectedValueOnce(new Error("No app handles this link"))
  expect(await cart()).toBe("2-102")
  expect(await cart()).toBe("2-102")
  expect(await cart()).toBe("2-101")

  fireEvent.press(screen.getByTestId("store-checkout-view"))
  expect(screen.getByTestId("store-checkout-options")).toHaveTextContent("LP+ · deck printings ▾")
  fireEvent.press(screen.getByTestId("store-checkout-options"))
  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  expect(screen.getByTestId("store-checkout-options")).toHaveTextContent("LP+ · cheapest ▾")
  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$3\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$4\.00/)

  fireEvent.press(screen.getByTestId("store-checkout-options"))
  fireEvent.press(screen.getByTestId("store-checkout-reset"))
  expect(screen.getByTestId("store-checkout-tcgplayer")).toHaveTextContent(/\$6\.00/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$8\.00/)
})

test("Compare cards shows shared-card totals, filters gaps, and stale prices hide low-stock counts", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("rhystic-wot", "ora-rhystic", "Rhystic Study", "wot", 101),
      printing("kenessos-j22", "ora-kenessos", "Kenessos, Priest of Thassa", "j22", 102),
      printing("swords-drc", "ora-swords", "Swords to Plowshares", "drc", 103),
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("rhystic-wot", "cardkingdom", 7999),
    price("rhystic-wot", "manapool", 6620),
    price("rhystic-wot", "tcgplayer", 7450),
    price("kenessos-j22", "cardkingdom", 3000),
    price("kenessos-j22", "manapool", 2845),
    price("kenessos-j22", "tcgplayer", 2708),
    price("swords-drc", "cardkingdom", 299, 2),
    price("swords-drc", "manapool", 129),
    price("swords-drc", "tcgplayer", 127),
  ])
  catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["kenessos-j22"]))
  const { items } = computeDeckOwnership("mtg", [
    { name: "Rhystic Study", oracleId: "ora-rhystic", quantity: 1 },
    { name: "Kenessos, Priest of Thassa", oracleId: "ora-kenessos", quantity: 1 },
    { name: "Swords to Plowshares", oracleId: "ora-swords", quantity: 4 },
  ])

  const screen = render(<Checkout items={items} />)
  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(
    /5 of 6 cards · 1 unavailable · 1 low stock/,
  )
  expect(screen.getByTestId("store-checkout-decision-ora-kenessos")).toHaveTextContent(
    "1×Kenessos, Priest of ThassaLeft out",
  )
  expect(screen.getByText("Open Card Kingdom · 5")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-view"))
  expect(screen.getByText("Same 1 card at all stores")).toBeTruthy()
  expect(screen.getByText("Only 2 left")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-filter-gaps"))
  expect(screen.queryByTestId("store-checkout-compare-row-ora-rhystic")).toBeNull()
  expect(screen.getByTestId("store-checkout-compare-row-ora-kenessos")).toBeTruthy()
  expect(screen.getByTestId("store-checkout-compare-row-ora-swords")).toBeTruthy()

  fireEvent.press(screen.getByTestId("store-checkout-compare-store-manapool"))
  expect(screen.getByText("Open Mana Pool · 6")).toBeTruthy()

  catalogDb.setMeta("mtg:prices_as_of", String(Date.now() - 48 * 3_600_000))
  screen.rerender(<Checkout visible={false} items={items} />)
  screen.rerender(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-view"))
  expect(screen.getByText(/^Prices from 2d ago · Stale/)).toBeTruthy()
  expect(screen.getByText("Stale stock")).toBeTruthy()
  expect(screen.queryByText("Only 2 left")).toBeNull()

  fireEvent.press(screen.getByTestId("store-checkout-view"))
  expect(screen.queryByText(/in stock/)).toBeNull()
})

test("Save for later saves every card in the order, including ones the store can't sell", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      { ...printing("sol-cmm", "ora-sol", "Sol Ring", "cmm"), collectorNumber: "410" },
      printing("kenessos-j22", "ora-kenessos", "Kenessos, Priest of Thassa", "j22"),
      printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn", 102),
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "cardkingdom", 250),
    price("kenessos-j22", "cardkingdom", 3000),
    price("bolt-fdn", "tcgplayer", 100),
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
  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-kenessos"))
  expect(screen.getByText("Out of stock at Card Kingdom")).toBeTruthy()

  fireEvent.press(screen.getByText("Save for later"))
  expect(screen.getByText("Saved 5 to To buy")).toBeTruthy()
  const list = listToBuy("mtg")
  expect(list).toHaveLength(4)
  expect(list.find((entry) => entry.cardId === "ora-sol")).toMatchObject({
    printingId: "sol-cmm",
    quantity: 2,
    priceCents: 250,
  })
  expect(list.find((entry) => entry.cardId === "ora-kenessos")?.priceCents).toBeUndefined()
  expect(list.find((entry) => entry.cardId === "ora-bolt")).toMatchObject({ quantity: 1 })
  expect(list.find((entry) => entry.name === "Sol Rnig")?.printingId).toBeUndefined()

  fireEvent.press(screen.getByText("Save for later"))
  expect(screen.getByText("Already on To buy")).toBeTruthy()
  expect(listToBuy("mtg")).toHaveLength(4)
})

test("Save for later keeps the chosen printing's set and collector number", () => {
  catalogDb.replacePrintings(
    "mtg",
    [{ ...printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101), collectorNumber: "410" }],
    "v1",
  )
  catalogDb.replacePrices("mtg", [price("sol-cmm", "tcgplayer", 175)])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])
  const screen = render(<Checkout items={items} />)
  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  fireEvent.press(screen.getByText("Save for later"))
  expect(screen.getByText("Saved 1 to To buy")).toBeTruthy()
  expect(listToBuy("mtg")).toEqual([
    expect.objectContaining({ setCode: "cmm", collectorNumber: "410", priceCents: 175 }),
  ])
})

test("the minimum condition reprices every store and is saved with To buy entries", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101)], "v1")
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "cardkingdom", 300),
    price("sol-cmm", "manapool", 200),
    price("sol-cmm", "tcgplayer", 210),
  ])
  catalogDb.replaceStoreConditions("mtg", [
    { game: "mtg", printingId: "sol-cmm", store: "cardkingdom", lpCents: 240, anyCents: 150 },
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
  const choose = (testID: string) => {
    fireEvent.press(screen.getByTestId("store-checkout-options"))
    fireEvent.press(screen.getByTestId(testID))
  }
  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(/\$2\.40/)

  choose("store-checkout-condition-NM")
  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(
    /1 LP or lower only\$2\.40/,
  )
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$2\.60/)
  fireEvent.press(screen.getByText("Save for later"))
  expect(listToBuy("mtg")[0].condition).toBe("NM")

  choose("store-checkout-condition-Any")
  expect(screen.queryByText(/LP or lower only/)).toBeNull()
  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(/\$1\.50/)
  expect(screen.getByTestId("store-checkout-manapool")).toHaveTextContent(/\$1\.30/)
})

function LiveCheckout({ items, onClose }: { items: DeckOwnershipItem[]; onClose?: () => void }) {
  const [visible, setVisible] = useState(true)
  const [picks, setPicks] = useState<StorePicks>(NO_STORE_PICKS)
  const [closeCalls, setCloseCalls] = useState(0)
  const picked = Object.entries(picks)
    .flatMap(([store, map]) => [...(map?.values() ?? [])].map((id) => `${store}:${id}`))
    .join(",")
  return (
    <ThemeProvider>
      <Pressable testID="hide-live-sheet" onPress={() => setVisible(false)} />
      <Pressable testID="reopen-live-sheet" onPress={() => setVisible(true)} />
      <Text testID="live-picks" text={picked} />
      <Text testID="live-close-calls" text={String(closeCalls)} />
      <StoreCheckoutSheet
        visible={visible}
        game="mtg"
        items={items}
        picks={picks}
        onPicksChange={setPicks}
        onClose={() => {
          setCloseCalls((count) => count + 1)
          setVisible(false)
          onClose?.()
        }}
      />
    </ThemeProvider>
  )
}

test("does not call a known short-stocked cart in stock", () => {
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm")], "v1")
  catalogDb.replacePrices("mtg", [price("sol-cmm", "cardkingdom", 100, 2)])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 4 },
  ])
  const screen = render(<Checkout items={items} />)

  expect(screen.getByTestId("store-checkout-cardkingdom")).toHaveTextContent(
    /All 4 cards · 1 low stock/,
  )
  expect(screen.getByTestId("store-checkout-cardkingdom")).not.toHaveTextContent("in stock")
})

test("warns beside Buy elsewhere when the other store has a known shortage", () => {
  catalogDb.setMeta("mtg:mana_pool_priced", "1")
  catalogDb.replacePrintings(
    "mtg",
    [printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn", 102)],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("bolt-fdn", "cardkingdom", 120),
    price("bolt-fdn", "manapool", 100, 2),
  ])
  catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["bolt-fdn"]))
  const { items } = computeDeckOwnership("mtg", [
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 4 },
  ])
  const screen = render(<Checkout items={items} />)

  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-bolt"))
  expect(screen.getByTestId("store-checkout-buy-elsewhere")).toHaveTextContent(
    "Buy at Mana Pool · $4.00 · Up to 2 left",
  )
})

test("saves a moved card with the destination store's printing and estimate", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      { ...printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101), collectorNumber: "410" },
      { ...printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn", 102), collectorNumber: "7" },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "cardkingdom", 250),
    price("bolt-fdn", "cardkingdom", 120),
    price("bolt-fdn", "tcgplayer", 100),
  ])
  catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["bolt-fdn"]))
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
  ])
  const screen = render(<Checkout items={items} />)

  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-bolt"))
  fireEvent.press(screen.getByTestId("store-checkout-buy-elsewhere"))
  fireEvent.press(screen.getByText("Save for later"))

  expect(listToBuy("mtg").find((entry) => entry.cardId === "ora-bolt")).toMatchObject({
    printingId: "bolt-fdn",
    setCode: "fdn",
    collectorNumber: "7",
    priceCents: 100,
  })
})

test("ignores a cart launch that resolves after dismissal and reopening", async () => {
  catalogDb.replacePrintings("mtg", [printing("sol-cmm", "ora-sol", "Sol Ring", "cmm")], "v1")
  catalogDb.replacePrices("mtg", [price("sol-cmm", "cardkingdom", 250)])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])
  let resolveLaunch: (value: boolean) => void = () => {}
  const openURL = jest
    .spyOn(Linking, "openURL")
    .mockImplementation(() => new Promise((resolve) => (resolveLaunch = resolve)))
  const screen = render(<LiveCheckout items={items} />)

  fireEvent.press(screen.getByTestId("store-checkout-open"))
  fireEvent.press(screen.getByTestId("hide-live-sheet"))
  fireEvent.press(screen.getByTestId("reopen-live-sheet"))
  await act(async () => resolveLaunch(true))

  expect(screen.getByTestId("live-close-calls")).toHaveTextContent("0")
  expect(screen.getByTestId("store-checkout-open")).toBeTruthy()
  openURL.mockRestore()
})

test("keeps a picked printing after the first cart in a split checkout opens", async () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 301),
      printing("sol-c21", "ora-sol", "Sol Ring", "c21", 302),
      { ...printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn"), collectorNumber: "7" },
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "tcgplayer", 300),
    price("sol-c21", "tcgplayer", 150),
    price("bolt-fdn", "cardkingdom", 100),
  ])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
  ])
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true)
  const screen = render(<Checkout items={items} />)

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  fireEvent.press(screen.getByTestId("store-checkout-decision-ora-bolt"))
  fireEvent.press(screen.getByTestId("store-checkout-buy-elsewhere"))
  fireEvent.press(screen.getByTestId("store-checkout-options"))
  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  fireEvent.press(screen.getByTestId("store-checkout-open-tcgplayer"))
  await act(async () => {})

  expect(lastCart(openURL).split("c=")[1]).toBe("1-302")
  expect(screen.getByTestId("store-checkout-open-tcgplayer")).toHaveTextContent(
    "✓ Opened TCGplayer",
  )
  expect(screen.getByTestId("store-checkout-open-cardkingdom")).toBeEnabled()
  openURL.mockRestore()
})

test("keeps printing picks made while a cart launch is pending", async () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 101),
      printing("sol-c21", "ora-sol", "Sol Ring", "c21", 102),
    ],
    "v1",
  )
  catalogDb.replacePrices("mtg", [
    price("sol-cmm", "tcgplayer", 300),
    price("sol-c21", "tcgplayer", 150),
  ])
  const { items } = computeDeckOwnership("mtg", [
    { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
  ])
  let resolveLaunch: (value: boolean) => void = () => {}
  const openURL = jest
    .spyOn(Linking, "openURL")
    .mockImplementation(() => new Promise((resolve) => (resolveLaunch = resolve)))
  const screen = render(<LiveCheckout items={items} />)

  fireEvent.press(screen.getByTestId("store-checkout-tcgplayer"))
  fireEvent.press(screen.getByTestId("store-checkout-open"))
  fireEvent.press(screen.getByTestId("store-checkout-options"))
  fireEvent.press(screen.getByTestId("store-checkout-all-cheapest"))
  expect(screen.getByTestId("live-picks")).toHaveTextContent("tcgplayer:sol-c21")
  await act(async () => resolveLaunch(true))

  expect(screen.getByTestId("live-picks")).toHaveTextContent("tcgplayer:sol-c21")
  openURL.mockRestore()
})
