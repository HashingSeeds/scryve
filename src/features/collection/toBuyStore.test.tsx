import { act, fireEvent, render } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { ThemeProvider } from "@/theme/context"
import { clear, storage } from "@/utils/storage"

import { CardsCollection } from "./CardsCollection"
import { LOCAL_COLLECTION_SCOPE, setCollectionScope } from "./collectionStore"
import {
  addToToBuy,
  listToBuy,
  removeFromToBuy,
  setToBuyDone,
  toBuyQuantity,
  useToBuyRevision,
} from "./toBuyStore"

jest.mock("convex/react", () => ({
  useConvex: () => ({ action: jest.fn().mockResolvedValue([]) }),
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

beforeEach(() => {
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  clear()
})

jest.mock("@/features/game/systemVisibility", () => ({
  VISIBLE_SYSTEM_IDS: ["mtg", "pokemon"],
}))

function renderCards(game: "mtg" | "pokemon" = "mtg") {
  return render(
    <ThemeProvider initialContext="dark">
      <CardsCollection
        active
        game={game}
        format="commander"
        back={{ label: "Play", onPress: jest.fn() }}
        onGameChange={jest.fn()}
      />
    </ThemeProvider>,
  )
}

function RevisionProbe({ game = "mtg" }: { game?: "mtg" | "pokemon" }) {
  const revision = useToBuyRevision(game)
  return (
    <ThemeProvider initialContext="dark">
      <Text testID="to-buy-revision" text={String(revision)} />
    </ThemeProvider>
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

  it("folds printing-less adds together while keeping them separate from specific printings", () => {
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", quantity: 1 })
    addToToBuy("mtg", { name: "Sol Ring", quantity: 1 })
    const list = listToBuy("mtg")
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    expect(list[1]).toMatchObject({ name: "Sol Ring", quantity: 2 })
    expect(list[1].printingId).toBeUndefined()
    expect(toBuyQuantity(list, { name: "Sol Ring", printingId: "trc-499" })).toBe(1)
    expect(toBuyQuantity(list, { name: "Sol Ring" })).toBe(2)
  })

  it("starts a fresh remaining quantity when adding to a checked-off printing", () => {
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 2, priceCents: 142 })
    const [entry] = listToBuy("mtg")
    setToBuyDone("mtg", entry.id, true)
    expect(toBuyQuantity(listToBuy("mtg"), { name: "Sol Ring", printingId: "trc-499" })).toBe(0)

    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1, priceCents: 200 })
    const list = listToBuy("mtg")
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      name: "Sol Ring",
      printingId: "trc-499",
      quantity: 1,
      priceCents: 200,
      done: false,
    })
    expect(toBuyQuantity(list, { name: "Sol Ring", printingId: "trc-499" })).toBe(1)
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

  it("isolates To buy lists per collection scope and preserves legacy local data", () => {
    storage.set(
      "scryve.cards.toBuy.v1.mtg",
      JSON.stringify([
        { id: "legacy-1", name: "Arcane Signet", quantity: 1, addedAt: 1, done: false },
      ]),
    )
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ name: "Arcane Signet" })])

    setCollectionScope("account-a")
    expect(listToBuy("mtg")).toEqual([])
    addToToBuy("mtg", { name: "Rhystic Study", printingId: "pcy-45", quantity: 1 })
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ name: "Rhystic Study" })])

    setCollectionScope("account-b")
    expect(listToBuy("mtg")).toEqual([])
    addToToBuy("mtg", { name: "Demonic Tutor", printingId: "cmm-150", quantity: 1 })

    setCollectionScope("account-a")
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ name: "Rhystic Study" })])

    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ name: "Arcane Signet" })])
  })

  it("bumps useToBuyRevision when quantity increments, scope switches, or storage clears", () => {
    const view = render(<RevisionProbe game="mtg" />)
    const readRevision = () => Number(view.getByTestId("to-buy-revision").props.children)
    const initial = readRevision()

    act(() => {
      addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    })
    const afterFirstAdd = readRevision()
    expect(afterFirstAdd).toBeGreaterThan(initial)

    act(() => {
      addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    })
    const afterIncrement = readRevision()
    expect(afterIncrement).toBeGreaterThan(afterFirstAdd)

    act(() => {
      setCollectionScope("account-a")
    })
    const afterScopeSwitch = readRevision()
    expect(afterScopeSwitch).toBeGreaterThan(afterIncrement)

    act(() => {
      clear()
    })
    expect(readRevision()).toBeGreaterThan(afterScopeSwitch)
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

it("updates the To buy tab immediately on account switch", () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByText("Sol Ring")).toBeTruthy()

  act(() => {
    setCollectionScope("account-a")
  })
  expect(view.queryByText("Sol Ring")).toBeNull()
})

it("does not show $0.00 for unpriced or non-MTG cards", () => {
  addToToBuy("pokemon", { name: "Pikachu", quantity: 2 })
  const view = renderCards("pokemon")
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByText("2× Pikachu")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toBe("2 cards")
  expect(view.queryByText(/\$0\.00/)).toBeNull()
})

it("keeps the To buy list visible while a search is active", () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", setCode: "trc", quantity: 1 })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.changeText(view.getByTestId("card-search-input"), "sol")
  expect(view.getByTestId("collection-buy-total")).toBeTruthy()
})
