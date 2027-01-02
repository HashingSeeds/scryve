import { fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { TradePockets } from "./TradePockets"

jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useConvexConnectionState: () => undefined,
}))

const pick = {
  name: "Sol Ring",
  cardId: "sol-ring",
  printingId: "c21-263",
  setCode: "c21",
  collectorNumber: "263",
  finish: "nonfoil",
  quantity: 1,
  owned: true,
  suggested: 0,
}

describe("TradePockets", () => {
  it("names a card in the label, and on screen when it has no picture", () => {
    render(
      <ThemeProvider>
        <TradePockets
          game="mtg"
          picks={[
            { ...pick, key: "art", imageUrl: "https://cards.scryfall.io/thumb/a.webp" },
            { ...pick, key: "bare", name: "Skullclamp" },
          ]}
          picked={{}}
          onPick={jest.fn()}
          emptyText=""
        />
      </ThemeProvider>,
    )
    fireEvent(screen.getByTestId("trade-pockets-page"), "layout", {
      nativeEvent: { layout: { width: 390, height: 700 } },
    })
    expect(screen.getByTestId("trade-pocket-art").props.accessibilityLabel).toContain("#263")
    expect(screen.getByText("Skullclamp")).toBeTruthy()
    expect(screen.queryByText("Sol Ring")).toBeNull()
  })
})
