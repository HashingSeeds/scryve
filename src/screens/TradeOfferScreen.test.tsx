import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { loadTradeDraft } from "@/features/trades/tradeOffer"
import { catalogDb } from "@/storage/catalogDb"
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

describe("TradeOfferScreen", () => {
  it("keeps both cards when two search results are tapped in quick succession", async () => {
    catalogDb.replacePrintings(
      "mtg",
      ["Sol Ring", "Sol Talisman"].map((name) => ({
        game: "mtg",
        printingId: name,
        cardId: name,
        name,
        nameNormalized: name.toLowerCase(),
        setCode: "c21",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      })),
      "1",
    )
    render(
      <ThemeProvider>
        <TradeOfferScreen
          game="mtg"
          access={{ ready: true, loading: false, request: jest.fn() }}
          onBack={jest.fn()}
        />
      </ThemeProvider>,
    )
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
})
