import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { loadTradeDraft, saveTradeDraft } from "@/features/trades/tradeOffer"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice } from "@/storage/catalogDbTypes"
import { ThemeProvider } from "@/theme/context"

import { TradeOfferScreen } from "./TradeOfferScreen"

jest.mock("@/features/collection/catalogSync", () => ({
  useCatalogSync: () => ({ version: 1, printingsSyncing: false }),
}))
jest.mock("convex/react", () => ({
  useAction: () => jest.fn(),
  useConvex: () => undefined,
  useConvexConnectionState: () => undefined,
  useMutation: () => jest.fn(),
}))
jest.mock("expo-router", () => ({ router: {} }))
jest.mock("expo-router/react-navigation", () => ({
  NavigationContext: jest.requireActual("react").createContext(undefined),
  NavigationRouteContext: jest.requireActual("react").createContext(undefined),
}))

const printing = (name: string, setCode: string, finishes: string[]) => ({
  game: "mtg",
  printingId: `${name}-${setCode}`,
  cardId: name,
  name,
  nameNormalized: name.toLowerCase(),
  setCode,
  setName: `Set ${setCode}`,
  collectorNumber: "1",
  finishes,
})

const openScreen = () =>
  render(
    <ThemeProvider>
      <TradeOfferScreen
        game="mtg"
        access={{ ready: true, loading: false, request: jest.fn() }}
        onBack={jest.fn()}
      />
    </ThemeProvider>,
  )

describe("TradeOfferScreen", () => {
  it("keeps both cards when two search results are tapped in quick succession", async () => {
    catalogDb.replacePrintings(
      "mtg",
      ["Sol Ring", "Sol Talisman"].map((name) => printing(name, "c21", ["nonfoil"])),
      "1",
    )
    openScreen()
    fireEvent.press(screen.getByTestId("trade-search-cards"))
    fireEvent.changeText(screen.getByTestId("trade-card-search"), "sol")
    const first = await screen.findByTestId("trade-search-result-Sol Ring")
    const second = await screen.findByTestId("trade-search-result-Sol Talisman")

    act(() => {
      fireEvent.press(first)
      fireEvent.press(second)
    })

    expect(loadTradeDraft("mtg").text).toBe("Sol Ring\nSol Talisman")
  })

  it("never offers a finish the chosen set was not printed in", () => {
    catalogDb.replacePrintings(
      "mtg",
      [printing("Sol Ring", "aaa", ["nonfoil"]), printing("Sol Ring", "bbb", ["nonfoil", "foil"])],
      "1",
    )
    saveTradeDraft("mtg", { text: "Sol Ring" })
    openScreen()
    fireEvent.press(screen.getByTestId("trade-want-row"))
    expect(screen.getByText("Set aaa")).toBeTruthy()

    fireEvent.press(screen.getByTestId("trade-want-finish-foil"))
    expect(screen.queryByText("Set aaa")).toBeNull()
    expect(screen.getByText("Set bbb")).toBeTruthy()

    fireEvent.press(screen.getByTestId("trade-want-finish-any"))
    fireEvent.press(screen.getByText("Set aaa"))
    expect(screen.queryByTestId("trade-want-finish-foil")).toBeNull()
  })

  it("prices sets in the chosen finish", () => {
    const solRing = printing("Sol Ring", "bbb", ["nonfoil", "foil"])
    catalogDb.replacePrintings("mtg", [solRing], "1")
    const price = (finish: string, retailCents: number): CatalogPrice => ({
      game: "mtg",
      printingId: solRing.printingId,
      finish,
      source: "tcgplayer",
      currency: "USD",
      retailCents,
      updatedAt: "2027-01-01",
    })
    catalogDb.replacePrices("mtg", [price("nonfoil", 100), price("foil", 900)])
    saveTradeDraft("mtg", { text: "Sol Ring" })
    openScreen()
    fireEvent.press(screen.getByTestId("trade-want-row"))
    expect(screen.getByText(/\$1\.00/)).toBeTruthy()
    fireEvent.press(screen.getByTestId("trade-want-finish-foil"))
    expect(screen.getByText(/\$9\.00/)).toBeTruthy()
  })
})
