import { useState } from "react"
import { Linking } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { computeDeckOwnership, type DeckOwnershipItem } from "./deckOwnership"
import { NO_STORE_PICKS } from "./storeCheckout"
import { StoreCheckoutSheet } from "./StoreCheckoutSheet"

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

test("a card the store lacks opens in the deck once the sheet closes, and the cart opens at the chosen store", async () => {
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

  expect(screen.getByText("Not available at TCGplayer")).toBeTruthy()
  expect(
    screen.getByText("Before shipping · Optimize the TCGplayer cart for this total"),
  ).toBeTruthy()
  expect(screen.getByTestId("store-checkout-open")).toBeDisabled()

  const sheet = (visible: boolean) => (
    <Checkout visible={visible} items={items} onOpenCard={onOpenCard} onClose={onClose} />
  )
  fireEvent.press(screen.getByTestId("store-checkout-line-name:sol rnig"))
  expect(onClose).toHaveBeenCalled()
  expect(onOpenCard).not.toHaveBeenCalled()
  screen.rerender(sheet(false))
  await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(typo))
  screen.rerender(sheet(true))

  fireEvent.press(screen.getByTestId("store-checkout-cardkingdom"))
  expect(screen.queryByText("Not available at Card Kingdom")).toBeNull()
  expect(
    screen.getByText("Before shipping · Card Kingdom picks the cheapest copy in stock"),
  ).toBeTruthy()
  fireEvent.press(screen.getByText("Open Card Kingdom with 1 card"))
  await act(async () => {})
  expect(openURL).toHaveBeenCalledWith(
    expect.stringContaining("cardkingdom.com/builder?c=1+Sol+Ring"),
  )
})

test("TCGplayer starts from the deck's printing, and a pick or Switch all to cheapest lasts one opened order", async () => {
  localCardDb.clearAll()
  catalogDb.clearAll()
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
  localCardDb.clearAll()
  catalogDb.clearAll()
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
  expect(screen.getByText("Open TCGplayer with 2 cards")).toBeTruthy()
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
