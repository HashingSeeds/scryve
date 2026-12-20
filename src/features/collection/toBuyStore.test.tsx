import { Share } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { Text } from "@/components/Text"
import { ThemeProvider } from "@/theme/context"
import { clear, storage } from "@/utils/storage"

import { CardsCollection } from "./CardsCollection"
import { LOCAL_COLLECTION_SCOPE, setCollectionScope } from "./collectionStore"
import {
  addMissingToToBuy,
  addToToBuy,
  changeToBuyQuantity,
  deductToBuyQuantities,
  listToBuy,
  removeToBuyEntries,
  setToBuyCondition,
  setToBuyDone,
  toBuyQuantity,
  useToBuyRevision,
} from "./toBuyStore"

const mockConvexMutation = jest.fn()

jest.mock("@/features/auth/config", () => ({
  readPublicCloudConfig: () => ({
    configured: true,
    value: {
      clerkPublishableKey: "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k",
      convexUrl: "https://example.convex.cloud",
      inviteOrigin: "https://scryve.app",
    },
  }),
}))

jest.mock("convex/react", () => ({
  useConvex: () => ({
    action: jest.fn().mockResolvedValue([]),
    mutation: (...args: unknown[]) => mockConvexMutation(...args),
  }),
  useAction: () => jest.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

beforeEach(() => {
  mockConvexMutation.mockReset()
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  clear()
})

jest.mock("@/features/game/systemVisibility", () => ({
  VISIBLE_SYSTEM_IDS: ["mtg", "pokemon"],
}))

function renderCards(
  game: "all" | "mtg" | "pokemon" = "mtg",
  options?: {
    canSharePullList?: boolean
    onRequestSignIn?: (reason: string) => void
    onOpenPullList?: (token: string) => void
  },
) {
  return render(
    <ThemeProvider initialContext="dark">
      <CardsCollection
        active
        game={game}
        format="commander"
        back={{ label: "Play", onPress: jest.fn() }}
        onGameChange={jest.fn()}
        canSharePullList={options?.canSharePullList}
        onRequestSignIn={options?.onRequestSignIn}
        onOpenPullList={options?.onOpenPullList}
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

  it("steps quantity down to removal and back up", () => {
    addToToBuy("mtg", { name: "Cyclonic Rift", printingId: "mm2-68", quantity: 1 })
    const [entry] = listToBuy("mtg")
    changeToBuyQuantity("mtg", entry.id, 1)
    expect(listToBuy("mtg")[0]).toMatchObject({ quantity: 2 })
    changeToBuyQuantity("mtg", entry.id, -1)
    expect(listToBuy("mtg")).toHaveLength(1)
    changeToBuyQuantity("mtg", entry.id, -1)
    expect(listToBuy("mtg")).toHaveLength(0)
  })

  it("marks entries bought", () => {
    addToToBuy("mtg", { name: "Cyclonic Rift", printingId: "mm2-68", quantity: 1 })
    const [entry] = listToBuy("mtg")
    setToBuyDone("mtg", entry.id, true)
    expect(listToBuy("mtg")[0].done).toBe(true)
  })

  it("removes only the specified ids in one write, no-op when none match", () => {
    addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", quantity: 1 })
    addToToBuy("mtg", { name: "Rhystic Study", printingId: "pcy-45", quantity: 1 })
    const [sol, rhystic] = listToBuy("mtg")
    const setSpy = jest.spyOn(storage, "set")

    removeToBuyEntries("mtg", new Set([sol.id]))
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ id: rhystic.id })])

    removeToBuyEntries("mtg", new Set(["missing-id"]))
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(listToBuy("mtg")).toEqual([expect.objectContaining({ id: rhystic.id })])

    setSpy.mockRestore()
  })

  it("deducts imported quantities from open rows and removes fully satisfied rows", () => {
    addToToBuy("mtg", {
      name: "Lightning Bolt",
      cardId: "ora-bolt",
      printingId: "fdn-123",
      quantity: 4,
    })
    addToToBuy("mtg", {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "cmm-410",
      quantity: 1,
    })
    addToToBuy("mtg", {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "c21-263",
      quantity: 2,
    })

    deductToBuyQuantities("mtg", [
      { name: "Lightning Bolt", cardId: "ora-bolt", printingId: "fdn-123", quantity: 1 },
      { name: "Sol Ring", cardId: "ora-sol", printingId: "cmm-410", quantity: 1 },
    ])

    const remaining = listToBuy("mtg")
    expect(remaining.find((entry) => entry.printingId === "fdn-123")).toMatchObject({
      quantity: 3,
      done: false,
    })
    expect(remaining.find((entry) => entry.printingId === "cmm-410")).toBeUndefined()
    expect(remaining.find((entry) => entry.printingId === "c21-263")).toMatchObject({
      quantity: 2,
      done: false,
    })
  })

  it("ignores repeated To buy deductions with the same batchId while keeping the main storage key a bare array", () => {
    addToToBuy("mtg", {
      name: "Lightning Bolt",
      cardId: "ora-bolt",
      printingId: "fdn-123",
      quantity: 4,
    })
    const [entry] = listToBuy("mtg")
    const deduction = [
      {
        id: entry.id,
        name: "Lightning Bolt",
        cardId: "ora-bolt",
        printingId: "fdn-123",
        quantity: 1,
      },
    ]

    deductToBuyQuantities("mtg", deduction, "batch-op-1")
    expect(listToBuy("mtg")[0].quantity).toBe(3)
    const rawMain = storage.getString("scryve.cards.toBuy.v1.mtg")
    expect(Array.isArray(JSON.parse(rawMain!))).toBe(true)
    expect(JSON.parse(storage.getString("scryve.cards.toBuyApplied.v1.mtg")!)).toEqual([
      "batch-op-1",
    ])

    deductToBuyQuantities("mtg", deduction, "batch-op-1")
    expect(listToBuy("mtg")[0].quantity).toBe(3)

    addToToBuy("mtg", { name: "Forest", quantity: 1 })
    deductToBuyQuantities("mtg", deduction, "batch-op-1")
    expect(listToBuy("mtg").find((row) => row.id === entry.id)?.quantity).toBe(3)
    expect(Array.isArray(JSON.parse(storage.getString("scryve.cards.toBuy.v1.mtg")!))).toBe(true)
  })

  it("deducts from an exact source To buy row even after the user marks it Bought", () => {
    addToToBuy("mtg", {
      name: "Lightning Bolt",
      cardId: "ora-bolt",
      printingId: "fdn-123",
      quantity: 4,
    })
    addToToBuy("mtg", {
      name: "Arcane Signet",
      cardId: "ora-signet",
      printingId: "cmm-367",
      quantity: 1,
    })
    const [bolt, signet] = listToBuy("mtg")
    setToBuyDone("mtg", bolt.id, true)
    setToBuyDone("mtg", signet.id, true)

    deductToBuyQuantities(
      "mtg",
      [
        {
          id: bolt.id,
          name: "Lightning Bolt",
          cardId: "ora-bolt",
          printingId: "fdn-123",
          quantity: 1,
        },
        {
          id: signet.id,
          name: "Arcane Signet",
          cardId: "ora-signet",
          printingId: "cmm-367",
          quantity: 1,
        },
      ],
      "batch-bought-1",
    )

    const remaining = listToBuy("mtg")
    expect(remaining.find((row) => row.id === signet.id)).toBeUndefined()
    expect(remaining.find((row) => row.id === bolt.id)).toMatchObject({
      quantity: 3,
      done: true,
    })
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

  it("adds missing cards once, tops up a short row, and leaves bought and unrelated rows", () => {
    addToToBuy("mtg", {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "sol-cmm",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
      priceCents: 100,
    })
    addToToBuy("mtg", {
      name: "Rhystic Study",
      cardId: "ora-rhystic",
      printingId: "rhy-wot",
      setCode: "wot",
      collectorNumber: "25",
      quantity: 2,
      priceCents: 5000,
    })
    const bought = listToBuy("mtg").find((entry) => entry.cardId === "ora-rhystic")!
    setToBuyDone("mtg", bought.id, true)
    addToToBuy("mtg", {
      name: "Lightning Bolt",
      cardId: "ora-bolt",
      printingId: "bolt-fdn",
      quantity: 3,
    })

    const missing = [
      {
        name: "Sol Ring",
        cardId: "ora-sol",
        printingId: "sol-cmm",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 4,
        priceCents: 250,
      },
      {
        name: "Swords to Plowshares",
        cardId: "ora-swords",
        printingId: "swords-drc",
        setCode: "drc",
        collectorNumber: "37",
        quantity: 2,
        priceCents: 0,
      },
      {
        name: "Rhystic Study",
        cardId: "ora-rhystic",
        printingId: "rhy-wot",
        setCode: "wot",
        collectorNumber: "25",
        quantity: 1,
        priceCents: 7999,
      },
      { name: "Forest", quantity: 5 },
      { name: "Skipped", cardId: "ora-skip", quantity: 0 },
    ]
    addToToBuy("mtg", { name: "Forest", quantity: 2 })

    const writes = jest.spyOn(storage, "set")
    writes.mockClear()
    expect(addMissingToToBuy("mtg", missing)).toBe(9)
    expect(writes.mock.calls.filter(([key]) => String(key).includes("toBuy"))).toHaveLength(1)

    const list = listToBuy("mtg")
    expect(list.find((entry) => entry.printingId === "sol-cmm")).toMatchObject({
      quantity: 4,
      priceCents: 100,
      done: false,
    })
    expect(list.filter((entry) => entry.cardId === "ora-sol")).toHaveLength(1)
    const swords = list.find((entry) => entry.printingId === "swords-drc")
    expect(swords).toMatchObject({
      name: "Swords to Plowshares",
      cardId: "ora-swords",
      setCode: "drc",
      collectorNumber: "37",
      quantity: 2,
      done: false,
    })
    expect(swords?.priceCents).toBeUndefined()
    expect(list.find((entry) => entry.id === bought.id)).toMatchObject({
      quantity: 2,
      priceCents: 5000,
      done: true,
    })
    expect(list.find((entry) => entry.cardId === "ora-rhystic" && !entry.done)).toMatchObject({
      printingId: "rhy-wot",
      setCode: "wot",
      collectorNumber: "25",
      quantity: 1,
      priceCents: 7999,
      done: false,
    })
    expect(toBuyQuantity(list, { name: "Rhystic Study", printingId: "rhy-wot" })).toBe(1)
    expect(list.find((entry) => entry.cardId === "ora-bolt")).toMatchObject({
      quantity: 3,
      done: false,
    })
    expect(list.find((entry) => entry.name === "Forest")).toMatchObject({
      quantity: 5,
      done: false,
    })
    expect(list.some((entry) => entry.name === "Skipped")).toBe(false)

    const stored = storage.getString("scryve.cards.toBuy.v1.mtg")
    writes.mockClear()
    expect(addMissingToToBuy("mtg", missing)).toBe(0)
    expect(writes).not.toHaveBeenCalled()
    expect(storage.getString("scryve.cards.toBuy.v1.mtg")).toBe(stored)
    writes.mockRestore()
  })

  it("counts outstanding copies across printings of the same card", () => {
    addToToBuy("mtg", {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "sol-c21",
      quantity: 1,
    })
    expect(
      addMissingToToBuy("mtg", [
        {
          name: "Sol Ring",
          cardId: "ora-sol",
          printingId: "sol-cmm",
          setCode: "cmm",
          collectorNumber: "410",
          quantity: 4,
          priceCents: 250,
        },
      ]),
    ).toBe(3)
    const list = listToBuy("mtg")
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ printingId: "sol-c21", quantity: 1, done: false })
    expect(list[1]).toMatchObject({
      printingId: "sol-cmm",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 3,
      priceCents: 250,
      done: false,
    })
    expect(
      addMissingToToBuy("mtg", [
        {
          name: "Sol Ring",
          cardId: "ora-sol",
          printingId: "sol-cmm",
          quantity: 4,
        },
      ]),
    ).toBe(0)
    expect(listToBuy("mtg")).toHaveLength(2)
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
  expect(view.getByText("Sol Ring")).toBeTruthy()
  expect(view.getByText("2×")).toBeTruthy()
  expect(view.getByText("$2.84")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toMatch(/^2 cards · \$2\.84/)
})

it("steps a row's quantity from the To buy tab, removing at one", () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "trc-499",
    setCode: "trc",
    quantity: 1,
    priceCents: 142,
  })
  const [entry] = listToBuy("mtg")
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.press(view.getByTestId(`collection-to-buy-plus-${entry.id}`))
  expect(view.getByText("2×")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toMatch(/^2 cards · \$2\.84/)
  fireEvent.press(view.getByTestId(`collection-to-buy-minus-${entry.id}`))
  fireEvent.press(view.getByTestId(`collection-to-buy-minus-${entry.id}`))
  expect(view.queryByText("Sol Ring")).toBeNull()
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
  expect(view.getByText("Pikachu")).toBeTruthy()
  expect(view.getByText("2×")).toBeTruthy()
  expect(view.getByTestId("collection-buy-total").props.children).toBe("2 cards")
  expect(view.queryByText(/\$0\.00/)).toBeNull()
})

it("keeps the To buy tab a plain list: no search bar, no catalog results", () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "trc-499", setCode: "trc", quantity: 1 })
  const view = renderCards()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.getByTestId("collection-buy-total")).toBeTruthy()
  expect(view.queryByTestId("card-search-input")).toBeNull()

  // why: the query persists across tabs, so the hidden bar must stay hidden even with a query active.
  fireEvent.press(view.getByTestId("collection-tabs-places"))
  fireEvent.press(view.getByTestId("collection-place-all"))
  fireEvent.changeText(view.getByTestId("card-search-input"), "f:mod")
  expect(view.getByTestId("card-search-suggestion-f:modern")).toBeTruthy()
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  expect(view.queryByTestId("card-search-input")).toBeNull()
  expect(view.queryByTestId("card-search-suggestion-f:modern")).toBeNull()
  expect(view.getByTestId("collection-buy-total")).toBeTruthy()
})

it("stores, updates, and clears desired condition on To buy entries", () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "cmm-410",
    condition: "LP",
    quantity: 1,
    priceCents: 200,
  })
  const [entry] = listToBuy("mtg")
  expect(entry.condition).toBe("LP")

  setToBuyCondition("mtg", entry.id, "MP", 136)
  expect(listToBuy("mtg")[0]).toMatchObject({ condition: "MP", priceCents: 136 })

  setToBuyCondition("mtg", entry.id, undefined, 200)
  expect(listToBuy("mtg")[0].condition).toBeUndefined()
  expect("condition" in listToBuy("mtg")[0]).toBe(false)
  expect(listToBuy("mtg")[0].priceCents).toBe(200)

  setToBuyCondition("mtg", entry.id, "HP")
  setToBuyDone("mtg", entry.id, true)
  addToToBuy("mtg", { name: "Sol Ring", printingId: "cmm-410", quantity: 1 })
  expect(listToBuy("mtg")[0].done).toBe(false)
  expect(listToBuy("mtg")[0].condition).toBeUndefined()
})

it("shares a store pull list from the To buy tab and requires sign-in when signed out", async () => {
  addToToBuy("mtg", {
    name: "Sol Ring",
    printingId: "cmm-410",
    setCode: "cmm",
    quantity: 2,
    condition: "LP",
  })

  const onRequestSignIn = jest.fn()
  const signedOutView = renderCards("mtg", { canSharePullList: false, onRequestSignIn })
  fireEvent.press(signedOutView.getByTestId("collection-tabs-buy"))
  fireEvent.press(signedOutView.getByTestId("collection-share-pull-list"))
  expect(signedOutView.getByTestId("collection-pull-list-error")).toBeTruthy()
  expect(onRequestSignIn).toHaveBeenCalledTimes(1)
  expect(mockConvexMutation).not.toHaveBeenCalled()
  signedOutView.unmount()

  const token = "toBuyPullListToken1234567890123456789012345"
  mockConvexMutation.mockResolvedValueOnce({ token, itemCount: 1 })
  const shareSpy = jest.spyOn(Share, "share").mockResolvedValueOnce({ action: Share.sharedAction })
  const onOpenPullList = jest.fn()

  const view = renderCards("mtg", { canSharePullList: true, onOpenPullList })
  fireEvent.press(view.getByTestId("collection-tabs-buy"))
  fireEvent.press(view.getByTestId("collection-share-pull-list"))

  await waitFor(() => {
    expect(view.getByTestId("collection-pull-list-notice")).toBeTruthy()
  })
  expect(mockConvexMutation).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      game: "mtg",
      items: [expect.objectContaining({ name: "Sol Ring", quantity: 2, condition: "LP" })],
    }),
  )
  fireEvent.press(view.getByTestId("collection-open-pull-list"))
  expect(onOpenPullList).toHaveBeenCalledWith(token)

  shareSpy.mockRestore()
})

it("scopes To buy pull list creation under All to a single game directly or via picker when multiple games remain", async () => {
  addToToBuy("mtg", { name: "Sol Ring", printingId: "cmm-410", quantity: 1 })
  const [boughtSol] = listToBuy("mtg")
  setToBuyDone("mtg", boughtSol.id, true)
  addToToBuy("pokemon", { name: "Pikachu", printingId: "base1-58", quantity: 2 })

  const singleToken = "singleGamePullListToken12345678901234567890"
  mockConvexMutation.mockResolvedValueOnce({ token: singleToken, itemCount: 1 })
  const shareSpy = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction })
  const onOpenPullList = jest.fn()

  const singleView = renderCards("all", { canSharePullList: true, onOpenPullList })
  fireEvent.press(singleView.getByTestId("collection-tabs-buy"))
  fireEvent.press(singleView.getByTestId("collection-share-pull-list"))

  await waitFor(() => {
    expect(singleView.getByTestId("collection-pull-list-notice")).toBeTruthy()
  })
  expect(singleView.queryByTestId("deck-action-pull-list-game-pokemon")).toBeNull()
  expect(mockConvexMutation).toHaveBeenCalledTimes(1)
  expect(mockConvexMutation).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      game: "pokemon",
      items: [expect.objectContaining({ name: "Pikachu", quantity: 2 })],
    }),
  )
  singleView.unmount()

  mockConvexMutation.mockReset()
  addToToBuy("mtg", { name: "Arcane Signet", printingId: "cmm-367", quantity: 1 })

  const multiToken = "multiGamePullListToken123456789012345678901"
  mockConvexMutation.mockResolvedValueOnce({ token: multiToken, itemCount: 1 })

  const multiView = renderCards("all", { canSharePullList: true, onOpenPullList })
  fireEvent.press(multiView.getByTestId("collection-tabs-buy"))
  fireEvent.press(multiView.getByTestId("collection-share-pull-list"))

  expect(mockConvexMutation).not.toHaveBeenCalled()
  expect(multiView.getByTestId("deck-action-pull-list-game-mtg")).toBeTruthy()
  expect(multiView.getByTestId("deck-action-pull-list-game-pokemon")).toBeTruthy()

  fireEvent.press(multiView.getByTestId("deck-action-pull-list-game-pokemon"))

  await waitFor(() => {
    expect(multiView.getByTestId("collection-pull-list-notice")).toBeTruthy()
  })
  expect(mockConvexMutation).toHaveBeenCalledTimes(1)
  expect(mockConvexMutation).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      game: "pokemon",
      items: [expect.objectContaining({ name: "Pikachu", quantity: 2 })],
    }),
  )
  fireEvent.press(multiView.getByTestId("collection-open-pull-list"))
  expect(onOpenPullList).toHaveBeenCalledWith(multiToken)

  shareSpy.mockRestore()
})
