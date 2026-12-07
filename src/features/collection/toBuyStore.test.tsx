import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { CardsCollection } from "./CardsCollection"
import { addToToBuy, listToBuy, removeFromToBuy, setToBuyDone, toBuyQuantity } from "./toBuyStore"

jest.mock("convex/react", () => ({
  useConvex: () => ({ action: jest.fn().mockResolvedValue([]) }),
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

beforeEach(() => {
  clear()
})

jest.mock("@/features/game/systemVisibility", () => ({
  VISIBLE_SYSTEM_IDS: ["mtg"],
}))

function renderCards() {
  return render(
    <ThemeProvider initialContext="dark">
      <CardsCollection
        active
        game="mtg"
        format="commander"
        back={{ label: "Play", onPress: jest.fn() }}
        onGameChange={jest.fn()}
      />
    </ThemeProvider>,
  )
}

describe("toBuyStore", () => {
  it("adds a printing once and folds repeat adds into quantity", () => {
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", setCode: "trc", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", setCode: "trc", quantity: 1 })
    const list = listToBuy("mtg")
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: "Sol Ring", printingId: "trc-499", quantity: 2 })
  })

  it("keeps same-name cards separate when they have no printing id", () => {
    addToToBuy("mtg", { name: "Sol Ring", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", quantity: 1 })
    expect(listToBuy("mtg")).toHaveLength(1)
  })

  it("counts a card by the row a repeat add bumps", () => {
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", printingId: "cmm-410", quantity: 1 })
    const list = listToBuy("mtg")
    expect(toBuyQuantity(list, { name: "Sol Ring", printingId: "trc-499" })).toBe(2)
    expect(toBuyQuantity(list, { name: "Sol Ring", printingId: "cmm-410" })).toBe(1)
    expect(toBuyQuantity(list, { name: "Sol Ring", printingId: "mm2-68" })).toBe(0)
  })

  it("marks entries bought and removes them", () => {
    addToToBuy("mtg", { name: "Cyclonic Rift", printingId: "mm2-68", quantity: 1 })
    const [entry] = listToBuy("mtg")
    setToBuyDone("mtg", entry.id, true)
    expect(listToBuy("mtg")[0].done).toBe(true)
    removeFromToBuy("mtg", entry.id)
    expect(listToBuy("mtg")).toHaveLength(0)
  })
})

it("shows the To buy tab with the added card and its price", () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "trc-499",
    setCode: "trc",
    quantity: 1,
    priceCents: 142,
  })
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "trc-499",
    setCode: "trc",
    quantity: 1,
    priceCents: 142,
  })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByText("2× Sol Ring")).toBeTruthy()
  expect(view.getByText("$2.84")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toMatch(/^2 cards · \$2\.84/)
})

it("keeps the To buy list visible while a search is active", () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", setCode: "trc", quantity: 1 })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.changeText(view.getByTestId("card-search-input"), "sol")
  expect(view.getByTestId("collection-buy-total")).toBeTruthy()
})
