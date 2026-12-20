import { Share } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import {
  createBinder,
  deckPlace,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { addToToBuy, deductToBuyQuantities, listToBuy } from "@/features/collection/toBuyStore"
import type { ScanMatchFeedback, ScannedPrintingPayload } from "@/features/decks/CardScanner"
import {
  buildDeckPullListItems,
  buildToBuyPullListItems,
  flushPendingPullListAcks,
  importPullListFinds,
  matchPullListScan,
  readPullListImportLedger,
  resolvePullListCollectionInputs,
  type ServerImportedCount,
} from "@/features/decks/pullList"
import { PullListConfirmSheet } from "@/features/decks/PullListConfirmSheet"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { PullListScreen, type PullListView } from "./PullListScreen"
import {
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
} from "../../convex/lib/pullLists"

const token = "p".repeat(43)
let mockPullList: PullListView
let mockServerImportState: { imported: ServerImportedCount[] } | undefined
let mockSetPulled: jest.Mock
let mockAdjustItemPulled: jest.Mock
let mockClaimImport: jest.Mock
let mockAckImport: jest.Mock
let mockRevoke: jest.Mock
let lastScanHandler: ((scan: ScannedPrintingPayload) => ScanMatchFeedback) | undefined

jest.mock("convex/react", () => ({
  useQuery: (reference: string, args: unknown) => {
    if (args === "skip") return undefined
    if (reference === "pullLists.myImportState") return mockServerImportState
    return undefined
  },
  useMutation: (reference: string) => {
    if (reference === "pullLists.revoke") return mockRevoke
    if (reference === "pullLists.adjustItemPulled") return mockAdjustItemPulled
    if (reference === "pullLists.claimImport") return mockClaimImport
    if (reference === "pullLists.ackImport") return mockAckImport
    return mockSetPulled
  },
  useConvex: () => undefined,
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

jest.mock("../../convex/_generated/api", () => ({
  api: {
    pullLists: {
      myImportState: "pullLists.myImportState",
      setPulled: "pullLists.setPulled",
      adjustItemPulled: "pullLists.adjustItemPulled",
      claimImport: "pullLists.claimImport",
      ackImport: "pullLists.ackImport",
      revoke: "pullLists.revoke",
    },
  },
}))

jest.mock("@/features/decks/useCardNameIndex", () => ({
  useCardNameIndex: () => undefined,
}))

jest.mock("@/features/decks/CardScanner", () => {
  const { Pressable, Text } = jest.requireActual("react-native")
  function CardScanner({
    onMatchScan,
    onClose,
  }: {
    onMatchScan?: (scan: ScannedPrintingPayload) => ScanMatchFeedback
    onClose: () => void
  }) {
    lastScanHandler = onMatchScan
    return (
      <>
        <Text testID="mock-pull-scanner">Scanner</Text>
        <Pressable testID="mock-pull-scanner-close" onPress={onClose} />
      </>
    )
  }
  return { CardScanner }
})

const basePullList: PullListView = {
  token,
  title: "Friday LGS Run",
  game: "mtg",
  isOwner: false,
  items: [
    {
      id: "item-sol",
      name: "Sol Ring",
      quantity: 1,
      pulled: 0,
      cardId: "ora-sol",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      condition: "NM",
    },
    {
      id: "item-bolt",
      name: "Lightning Bolt",
      quantity: 4,
      pulled: 1,
      cardId: "ora-bolt",
      printingId: "fdn-123",
      setCode: "fdn",
      collectorNumber: "123",
    },
    {
      id: "item-signet",
      name: "Arcane Signet",
      quantity: 1,
      pulled: 1,
      cardId: "ora-signet",
      printingId: "cmm-367",
      setCode: "cmm",
      collectorNumber: "367",
    },
  ],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
}

function renderScreen(onBack = jest.fn(), pullList: PullListView = mockPullList) {
  return render(
    <ThemeProvider initialContext="light">
      <PullListScreen pullList={pullList} onBack={onBack} />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  clear()
  lastScanHandler = undefined
  mockPullList = basePullList
  mockServerImportState = { imported: [] }
  mockSetPulled = jest.fn(async (_args: { itemId: string; pulled: number }) => ({
    itemId: _args.itemId,
    pulled: _args.pulled,
  }))
  mockAdjustItemPulled = jest.fn(async (_args: { itemId: string; delta: number }) => ({
    itemId: _args.itemId,
    pulled: Math.max(0, _args.delta),
  }))
  const claimedByItem = new Map<string, number>()
  const ops = new Map<string, ServerImportedCount[]>()
  mockClaimImport = jest.fn(
    async (args: {
      token: string
      operationId: string
      requests: Array<{ itemId: string; upToPulled: number }>
    }) => {
      const replay = ops.get(args.operationId)
      if (replay) {
        return {
          operationId: args.operationId,
          granted: replay,
          imported: [...claimedByItem.entries()].map(([itemId, quantity]) => ({
            itemId,
            quantity,
          })),
        }
      }
      const granted: ServerImportedCount[] = []
      for (const req of args.requests) {
        const prev = claimedByItem.get(req.itemId) ?? 0
        const delta = Math.max(0, req.upToPulled - prev)
        if (delta > 0) {
          claimedByItem.set(req.itemId, prev + delta)
          granted.push({ itemId: req.itemId, quantity: delta })
        }
      }
      ops.set(args.operationId, granted)
      const imported = [...claimedByItem.entries()].map(([itemId, quantity]) => ({
        itemId,
        quantity,
      }))
      mockServerImportState = { imported }
      return { operationId: args.operationId, granted, imported }
    },
  )
  mockAckImport = jest.fn(async (args: { token: string; operationId: string }) => {
    ops.delete(args.operationId)
    return null
  })
  mockRevoke = jest.fn(async () => null)
})

it("shows progress, splits remaining and pulled sections, and hides owner controls for guests", () => {
  const view = renderScreen()
  expect(view.getByTestId("pull-list-title").props.children).toBe("Friday LGS Run")
  expect(view.getByTestId("pull-list-progress")).toHaveTextContent(/2 of 6 pulled/)
  expect(view.getByTestId("pull-list-progress")).toHaveTextContent(/4 left/)
  expect(view.getByText("Remaining")).toBeTruthy()
  expect(view.getByText("Pulled")).toBeTruthy()
  expect(view.queryByTestId("pull-list-more")).toBeNull()
  expect(view.queryByTestId("pull-list-add-found")).toBeNull()
})

it("checks off single-copy items, unchecks pulled items, and steps multi-copy quantities", async () => {
  const view = renderScreen()

  fireEvent.press(view.getByTestId("pull-list-check-item-sol"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-sol", pulled: 1 })
  expect(view.getByTestId("pull-list-progress")).toHaveTextContent(/3 of 6 pulled/)

  fireEvent.press(view.getByTestId("pull-list-check-item-signet"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-signet", pulled: 0 })

  fireEvent.press(view.getByTestId("pull-list-plus-item-bolt"))
  expect(mockAdjustItemPulled).toHaveBeenCalledWith({ token, itemId: "item-bolt", delta: 1 })
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("2/4")

  fireEvent.press(view.getByTestId("pull-list-minus-item-bolt"))
  expect(mockAdjustItemPulled).toHaveBeenCalledWith({ token, itemId: "item-bolt", delta: -1 })

  await act(async () => {})
})

it("keeps later overlapping optimistic adjustments intact when an earlier mutation settles", async () => {
  const resolvers: Array<() => void> = []
  mockAdjustItemPulled = jest.fn(
    (_args: { itemId: string; delta: number }) =>
      new Promise((resolve) => {
        resolvers.push(() => resolve({ itemId: _args.itemId, pulled: 2 }))
      }),
  )
  const view = renderScreen()

  fireEvent.press(view.getByTestId("pull-list-plus-item-bolt"))
  fireEvent.press(view.getByTestId("pull-list-plus-item-bolt"))
  expect(mockAdjustItemPulled).toHaveBeenCalledTimes(2)
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("3/4")

  await act(async () => {
    resolvers[0]()
  })
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("2/4")

  await act(async () => {
    resolvers[1]()
  })
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("1/4")
})

it("filters cards by Latin and non-Latin names and opens read-only card details on info tap", () => {
  mockPullList = {
    ...basePullList,
    items: [
      ...basePullList.items,
      { id: "item-jp", name: "ピカチュウ", quantity: 2, pulled: 0 },
      { id: "item-ko", name: "피카츄", quantity: 1, pulled: 0 },
    ],
  }
  const view = renderScreen()
  fireEvent.changeText(view.getByTestId("pull-list-search"), "bolt")
  expect(view.getByTestId("pull-list-row-item-bolt")).toBeTruthy()
  expect(view.queryByTestId("pull-list-row-item-sol")).toBeNull()

  fireEvent.changeText(view.getByTestId("pull-list-search"), "ぴかちゅう")
  expect(view.getByTestId("pull-list-row-item-jp")).toBeTruthy()
  expect(view.queryByTestId("pull-list-row-item-bolt")).toBeNull()

  fireEvent.changeText(view.getByTestId("pull-list-search"), "피카츄")
  expect(view.getByTestId("pull-list-row-item-ko")).toBeTruthy()
  expect(view.queryByTestId("pull-list-row-item-jp")).toBeNull()

  fireEvent.changeText(view.getByTestId("pull-list-search"), "not-a-card")
  expect(view.getByText("No matching cards")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-search-clear"))
  expect(view.getByTestId("pull-list-row-item-sol")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-info-item-sol"))
  expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
})

it("matches exact printings strictly and only falls back by name for any-printing rows", async () => {
  mockPullList = {
    ...basePullList,
    items: [
      ...basePullList.items,
      {
        id: "item-any-bolt",
        name: "Lightning Bolt",
        quantity: 2,
        pulled: 0,
        cardId: "ora-bolt",
      },
    ],
  }
  const view = renderScreen()
  fireEvent.press(view.getByTestId("pull-list-scan-button"))
  expect(view.getByTestId("mock-pull-scanner")).toBeTruthy()
  expect(lastScanHandler).toBeDefined()

  let result: ScanMatchFeedback | undefined
  act(() => {
    result = lastScanHandler?.({
      id: 1,
      name: "Sol Ring",
      printingId: "c21-263",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "notFound", message: "Not on this list: Sol Ring" })
  expect(mockAdjustItemPulled).not.toHaveBeenCalled()

  act(() => {
    result = lastScanHandler?.({
      id: 2,
      name: "Sol Ring",
      printingId: "cmm-410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "matched", message: "Pulled: Sol Ring (1/1)" })
  expect(mockAdjustItemPulled).toHaveBeenCalledWith({ token, itemId: "item-sol", delta: 1 })

  mockAdjustItemPulled.mockClear()
  act(() => {
    result = lastScanHandler?.({
      id: 3,
      name: "Sol Ring",
      printingId: "cmm-410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "already", message: "Already pulled: Sol Ring" })
  expect(mockAdjustItemPulled).not.toHaveBeenCalled()

  act(() => {
    result = lastScanHandler?.({
      id: 4,
      name: "lightning bolt",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "matched", message: "Pulled: Lightning Bolt (1/2)" })
  expect(mockAdjustItemPulled).toHaveBeenCalledWith({
    token,
    itemId: "item-any-bolt",
    delta: 1,
  })

  mockAdjustItemPulled.mockClear()
  act(() => {
    result = lastScanHandler?.({
      id: 5,
      name: "Black Lotus",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "notFound", message: "Not on this list: Black Lotus" })
  expect(mockAdjustItemPulled).not.toHaveBeenCalled()

  expect(
    matchPullListScan(basePullList.items, {
      name: "Lightning Bolt",
      cardId: "ora-bolt",
      printingId: "lea-161",
    }),
  ).toEqual({ kind: "notFound" })
  await act(async () => {})
})

it("hides the scan button for game systems without card scanning", () => {
  mockPullList = { ...basePullList, game: "fab" }
  const view = renderScreen()
  expect(view.queryByTestId("pull-list-scan-button")).toBeNull()
})

it("deducts only imported quantities from To buy, removes fulfilled rows, and imports only newly pulled deltas later", async () => {
  const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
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

  mockPullList = {
    ...basePullList,
    isOwner: true,
    sourceDeckKey: "deck-key-42",
  }

  const view = renderScreen()
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("Add 2 found to collection")
  fireEvent.press(view.getByTestId("pull-list-add-found"))
  expect(view.getByTestId("pull-list-confirm-sheet")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-confirm-card-item-signet"))
  fireEvent.press(view.getByTestId(`pull-list-confirm-place-${binder.id}`))
  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))

  await waitFor(() => expect(listCollectionEntries({ game: "mtg" })).toHaveLength(1))
  const entriesAfterFirst = listCollectionEntries({ game: "mtg" })
  expect(entriesAfterFirst[0]).toMatchObject({
    name: "Lightning Bolt",
    quantity: 1,
    binderId: binder.id,
  })
  expect(deckPlace("deck-key-42")).toBeUndefined()

  const toBuyAfterFirst = listToBuy("mtg")
  expect(toBuyAfterFirst.find((entry) => entry.name === "Lightning Bolt")).toMatchObject({
    quantity: 3,
    done: false,
  })
  expect(toBuyAfterFirst.find((entry) => entry.name === "Arcane Signet")).toMatchObject({
    quantity: 1,
    done: false,
  })

  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("Add 1 found to collection")
  fireEvent.press(view.getByTestId("pull-list-add-found"))
  expect(view.queryByTestId("pull-list-confirm-card-item-bolt")).toBeNull()
  expect(view.getByTestId("pull-list-confirm-card-item-signet")).toBeTruthy()
  fireEvent.press(view.getByTestId(`pull-list-confirm-place-${binder.id}`))
  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))

  await waitFor(() =>
    expect(listToBuy("mtg").find((entry) => entry.name === "Arcane Signet")).toBeUndefined(),
  )
  const toBuyAfterSecond = listToBuy("mtg")
  expect(toBuyAfterSecond.find((entry) => entry.name === "Lightning Bolt")).toMatchObject({
    quantity: 3,
    done: false,
  })
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("All found cards added")
  expect(view.getByTestId("pull-list-add-found").props.accessibilityState).toMatchObject({
    disabled: true,
  })

  const updatedList: PullListView = {
    ...mockPullList,
    items: mockPullList.items.map((item) =>
      item.id === "item-bolt" ? { ...item, pulled: 3 } : item,
    ),
  }
  view.rerender(
    <ThemeProvider initialContext="light">
      <PullListScreen pullList={updatedList} onBack={jest.fn()} />
    </ThemeProvider>,
  )
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("Add 2 found to collection")
  fireEvent.press(view.getByTestId("pull-list-add-found"))
  fireEvent.press(view.getByTestId(`pull-list-confirm-place-${binder.id}`))
  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))

  await waitFor(() =>
    expect(
      listCollectionEntries({ game: "mtg" }).find((entry) => entry.name === "Lightning Bolt")
        ?.quantity,
    ).toBe(3),
  )
  expect(listToBuy("mtg").find((entry) => entry.name === "Lightning Bolt")).toMatchObject({
    quantity: 1,
    done: false,
  })
})

it("prevents a second device from re-importing cards already recorded in synced myImportState", () => {
  mockPullList = {
    ...basePullList,
    isOwner: true,
  }
  mockServerImportState = {
    imported: [
      { itemId: "item-bolt", quantity: 1 },
      { itemId: "item-signet", quantity: 1 },
    ],
  }

  const view = renderScreen()
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("All found cards added")
  expect(view.getByTestId("pull-list-add-found").props.accessibilityState).toMatchObject({
    disabled: true,
  })
  expect(mockClaimImport).not.toHaveBeenCalled()
})

it("gates confirmation until pending optimistic pull mutations settle and never imports unconfirmed counts", async () => {
  let resolveAdjust: (() => void) | undefined
  mockAdjustItemPulled = jest.fn(
    (_args: { itemId: string; delta: number }) =>
      new Promise((resolve) => {
        resolveAdjust = () => resolve({ itemId: _args.itemId, pulled: 2 })
      }),
  )
  mockPullList = {
    ...basePullList,
    isOwner: true,
  }

  const view = renderScreen()
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("Add 2 found to collection")
  expect(view.getByTestId("pull-list-add-found").props.accessibilityState).toMatchObject({
    disabled: false,
  })

  fireEvent.press(view.getByTestId("pull-list-plus-item-bolt"))
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("2/4")
  expect(view.getByTestId("pull-list-add-found")).toHaveTextContent("Add 2 found to collection")
  expect(view.getByTestId("pull-list-add-found").props.accessibilityState).toMatchObject({
    disabled: true,
  })

  await act(async () => {
    resolveAdjust?.()
  })
  expect(view.getByTestId("pull-list-add-found").props.accessibilityState).toMatchObject({
    disabled: false,
  })
})

it("does not write to collection when claimImport fails and retries with the same operationId", async () => {
  let failOnce = true
  const seenOperationIds: string[] = []
  const claimImport = jest.fn(
    async (args: {
      operationId: string
      requests: Array<{ itemId: string; upToPulled: number }>
    }) => {
      seenOperationIds.push(args.operationId)
      if (failOnce) {
        failOnce = false
        throw new Error("network unavailable")
      }
      return {
        operationId: args.operationId,
        granted: [{ itemId: "item-bolt", quantity: 1 }],
        imported: [{ itemId: "item-bolt", quantity: 1 }],
      }
    },
  )
  const onClose = jest.fn()
  const view = render(
    <ThemeProvider initialContext="light">
      <PullListConfirmSheet
        visible
        token={token}
        title="Friday LGS Run"
        game="mtg"
        items={[basePullList.items[1]]}
        claimImport={claimImport}
        onClose={onClose}
      />
    </ThemeProvider>,
  )

  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
  await waitFor(() => expect(view.getByTestId("pull-list-confirm-error")).toBeTruthy())
  expect(listCollectionEntries({ game: "mtg" })).toHaveLength(0)
  expect(onClose).not.toHaveBeenCalled()
  expect(view.getByTestId("pull-list-confirm-retry-claim")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-confirm-retry-claim"))
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(seenOperationIds).toHaveLength(2)
  expect(seenOperationIds[0]).toBe(seenOperationIds[1])
  expect(listCollectionEntries({ game: "mtg" })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
  ])
})

it("retries failed To buy reconciliation without duplicating collection entries", async () => {
  addToToBuy("mtg", {
    name: "Lightning Bolt",
    cardId: "ora-bolt",
    printingId: "fdn-123",
    quantity: 4,
  })
  let failOnce = true
  const reconcile = jest.fn(
    (
      game: Parameters<typeof deductToBuyQuantities>[0],
      deductions: Parameters<typeof deductToBuyQuantities>[1],
      batchId?: string,
    ) => {
      if (failOnce) {
        failOnce = false
        throw new Error("storage busy")
      }
      deductToBuyQuantities(game, deductions, batchId)
    },
  )
  const onClose = jest.fn()
  const view = render(
    <ThemeProvider initialContext="light">
      <PullListConfirmSheet
        visible
        token={token}
        title="Friday LGS Run"
        game="mtg"
        items={[basePullList.items[1]]}
        reconcileToBuy={reconcile}
        onClose={onClose}
      />
    </ThemeProvider>,
  )

  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
  await waitFor(() => expect(view.getByTestId("pull-list-confirm-error")).toBeTruthy())
  expect(onClose).not.toHaveBeenCalled()
  expect(view.getByTestId("pull-list-confirm-retry-to-buy")).toBeTruthy()
  expect(listCollectionEntries({ game: "mtg" })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
  ])
  expect(listToBuy("mtg")[0].quantity).toBe(4)

  fireEvent.press(view.getByTestId("pull-list-confirm-retry-to-buy"))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(listCollectionEntries({ game: "mtg" })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
  ])
  expect(listToBuy("mtg")[0].quantity).toBe(3)
})

it("builds a printing-agnostic pull item when a deck mixes multiple printings of the same card", () => {
  const built = buildDeckPullListItems("mtg", [
    {
      name: "Sol Ring",
      quantity: 1,
      section: "main",
      oracleId: "ora-sol",
      scryfallId: "cmm-410",
    },
    {
      name: "Sol Ring",
      quantity: 1,
      section: "main",
      oracleId: "ora-sol",
      scryfallId: "c21-263",
    },
  ])
  expect(built.ok).toBe(true)
  if (!built.ok) return
  expect(built.items).toHaveLength(1)
  expect(built.items[0]).toMatchObject({
    name: "Sol Ring",
    quantity: 2,
    cardId: "ora-sol",
  })
  expect(built.items[0].printingId).toBeUndefined()
  expect(built.items[0].setCode).toBeUndefined()
  expect(built.items[0].collectorNumber).toBeUndefined()

  const pullListItems = built.items.map((item) => ({ ...item, pulled: 0 }))
  expect(
    matchPullListScan(pullListItems, {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "cmm-410",
    }),
  ).toMatchObject({ kind: "match", item: { name: "Sol Ring" } })
  expect(
    matchPullListScan(pullListItems, {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "c21-263",
    }),
  ).toMatchObject({ kind: "match", item: { name: "Sol Ring" } })
})

it("resolves exact setCode and collectorNumber printings and preserves them when no catalog match exists", () => {
  const catalogSpy = jest.spyOn(catalogDb, "findPrintingsByNamesBatch").mockReturnValue(
    new Map([
      [
        "sol ring",
        [
          {
            game: "mtg",
            cardId: "ora-sol",
            printingId: "cmm-410",
            name: "Sol Ring",
            nameNormalized: "sol ring",
            setCode: "cmm",
            collectorNumber: "410",
            finishes: ["nonfoil"],
          },
          {
            game: "mtg",
            cardId: "ora-sol",
            printingId: "c21-263",
            name: "Sol Ring",
            nameNormalized: "sol ring",
            setCode: "c21",
            collectorNumber: "263",
            finishes: ["nonfoil"],
          },
        ],
      ],
    ]),
  )

  try {
    const resolved = resolvePullListCollectionInputs("mtg", [
      {
        item: {
          id: "row-exact",
          name: "Sol Ring",
          quantity: 1,
          pulled: 1,
          setCode: "c21",
          collectorNumber: "263",
        },
        quantity: 1,
      },
      {
        item: {
          id: "row-unmatched",
          name: "Sol Ring",
          quantity: 1,
          pulled: 1,
          cardId: "ora-sol",
          setCode: "lea",
          collectorNumber: "270",
        },
        quantity: 1,
      },
    ])

    expect(resolved[0]).toMatchObject({
      printingId: "c21-263",
      setCode: "c21",
      collectorNumber: "263",
      cardId: "ora-sol",
    })
    expect(resolved[1]).toMatchObject({
      setCode: "lea",
      collectorNumber: "270",
      cardId: "ora-sol",
      name: "Sol Ring",
    })
    expect(resolved[1].printingId).not.toBe("cmm-410")
    expect(resolved[1].printingId).not.toBe("c21-263")
  } finally {
    catalogSpy.mockRestore()
  }
})

it("rejects pull lists that exceed item count, quantity, or byte limits without truncating", () => {
  const highQtyResult = buildDeckPullListItems("mtg", [
    { name: "Island", quantity: 250, section: "main" },
  ])
  expect(highQtyResult).toEqual({
    ok: true,
    items: [expect.objectContaining({ name: "Island", quantity: 250 })],
  })

  const tooHighQty = buildDeckPullListItems("mtg", [
    { name: "Island", quantity: MAX_PULL_LIST_QUANTITY + 1, section: "main" },
  ])
  expect(tooHighQty).toEqual({
    ok: false,
    reason: "quantityTooHigh",
    name: "Island",
    quantity: MAX_PULL_LIST_QUANTITY + 1,
    max: MAX_PULL_LIST_QUANTITY,
  })

  const tooManyRows = buildToBuyPullListItems(
    "mtg",
    Array.from({ length: MAX_PULL_LIST_ITEMS + 1 }, (_, index) => ({
      id: `row-${index}`,
      name: `Card ${index}`,
      quantity: 1,
      done: false,
      addedAt: index + 1,
    })),
  )
  expect(tooManyRows).toEqual({
    ok: false,
    reason: "tooManyItems",
    count: MAX_PULL_LIST_ITEMS + 1,
    max: MAX_PULL_LIST_ITEMS,
  })

  const tooLargePayload = buildDeckPullListItems(
    "mtg",
    Array.from({ length: 120 }, (_, index) => ({
      name: `${"Long Card Title ".repeat(15)}${index}`,
      quantity: 1,
      section: "main",
      oracleId: `${"o".repeat(120)}${index}`,
      scryfallId: `${"s".repeat(120)}${index}`,
      imageUrl: `https://cards.scryfall.io/normal/${"x".repeat(400)}/${index}.jpg`,
      smallImageUrl: `https://cards.scryfall.io/small/${"y".repeat(400)}/${index}.jpg`,
    })),
  )
  expect(tooLargePayload).toMatchObject({
    ok: false,
    reason: "tooLarge",
    maxBytes: MAX_PULL_LIST_BYTES,
  })
})

it("lets the owner add found cards into the source built deck by default", async () => {
  mockPullList = {
    ...basePullList,
    isOwner: true,
    sourceDeckKey: "deck-key-built",
  }
  const view = renderScreen()
  fireEvent.press(view.getByTestId("pull-list-add-found"))
  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))

  await waitFor(() => expect(listCollectionEntries({ game: "mtg" })).toHaveLength(2))
  const built = deckPlace("deck-key-built")
  expect(built).toBeDefined()
  const entries = listCollectionEntries({ game: "mtg" })
  expect(entries.every((entry) => entry.binderId === built?.id)).toBe(true)
})

it("lets the owner share or revoke the pull list", async () => {
  const shareSpy = jest
    .spyOn(Share, "share")
    .mockResolvedValue({ action: Share.sharedAction } as never)
  const onBack = jest.fn()
  mockPullList = { ...basePullList, isOwner: true }

  const view = renderScreen(onBack)
  fireEvent.press(view.getByTestId("pull-list-more"))
  fireEvent.press(view.getByTestId("deck-action-revoke"))
  await waitFor(() => expect(view.getByTestId("pull-list-revoke-dialog")).toBeTruthy())

  fireEvent.press(view.getByTestId("pull-list-revoke-confirm"))
  await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith({ token }))
  expect(onBack).toHaveBeenCalled()
  shareSpy.mockRestore()
})

it("acknowledges committed import receipts and retries failed acks when reopening the sheet", async () => {
  let failAckOnce = true
  const ackedIds: string[] = []
  const ackImport = jest.fn(async ({ operationId }: { operationId: string }) => {
    if (failAckOnce) {
      failAckOnce = false
      throw new Error("offline")
    }
    ackedIds.push(operationId)
    return null
  })
  const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
    operationId,
    granted: [{ itemId: "item-bolt", quantity: 1 }],
    imported: [{ itemId: "item-bolt", quantity: 1 }],
  }))
  const onClose = jest.fn()

  const view = render(
    <ThemeProvider initialContext="light">
      <PullListConfirmSheet
        visible
        token={token}
        title="Friday LGS Run"
        game="mtg"
        items={[basePullList.items[1]]}
        claimImport={claimImport}
        ackImport={ackImport}
        onClose={onClose}
      />
    </ThemeProvider>,
  )

  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(listCollectionEntries({ game: "mtg" })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
  ])
  const claimedOpId = claimImport.mock.calls[0][0].operationId
  expect(readPullListImportLedger(token).pendingAckOpIds).toEqual([claimedOpId])

  view.rerender(
    <ThemeProvider initialContext="light">
      <PullListConfirmSheet
        visible={false}
        token={token}
        title="Friday LGS Run"
        game="mtg"
        items={[basePullList.items[1]]}
        claimImport={claimImport}
        ackImport={ackImport}
        onClose={onClose}
      />
    </ThemeProvider>,
  )
  view.rerender(
    <ThemeProvider initialContext="light">
      <PullListConfirmSheet
        visible
        token={token}
        title="Friday LGS Run"
        game="mtg"
        items={[basePullList.items[1]]}
        claimImport={claimImport}
        ackImport={ackImport}
        onClose={onClose}
      />
    </ThemeProvider>,
  )

  await waitFor(() => expect(ackedIds).toEqual([claimedOpId]))
  expect(readPullListImportLedger(token).pendingAckOpIds).toEqual([])
})

it("matches an open generic row when a printing-specific row of the same card is already pulled", () => {
  const items = [
    {
      id: "sol-cmm",
      name: "Sol Ring",
      quantity: 1,
      pulled: 1,
      cardId: "ora-sol",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
    },
    {
      id: "sol-generic",
      name: "Sol Ring",
      quantity: 1,
      pulled: 0,
      cardId: "ora-sol",
    },
  ]

  expect(
    matchPullListScan(items, {
      name: "Sol Ring",
      cardId: "ora-sol",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
    }),
  ).toEqual({ kind: "match", item: items[1] })

  expect(
    matchPullListScan(
      items.map((item) => ({ ...item, pulled: item.quantity })),
      {
        name: "Sol Ring",
        cardId: "ora-sol",
        printingId: "cmm-410",
        setCode: "cmm",
        collectorNumber: "410",
      },
    ),
  ).toEqual({ kind: "already", item: items[0] })
})

it("assigns distinct fallback IDs to distinct non-Latin card names without catalog matches", () => {
  const resolved = resolvePullListCollectionInputs("mtg", [
    {
      item: { id: "kr-1", name: "번개", quantity: 1, pulled: 1 },
      quantity: 1,
    },
    {
      item: { id: "kr-2", name: "태양 반지", quantity: 1, pulled: 1 },
      quantity: 1,
    },
    {
      item: {
        id: "kr-3",
        name: "번개",
        quantity: 1,
        pulled: 1,
        setCode: "fdn",
        collectorNumber: "123",
      },
      quantity: 1,
    },
    {
      item: {
        id: "kr-4",
        name: "태양 반지",
        quantity: 1,
        pulled: 1,
        setCode: "fdn",
        collectorNumber: "123",
      },
      quantity: 1,
    },
  ])

  expect(resolved[0].cardId).toBe("name:번개")
  expect(resolved[0].printingId).toBe("name:번개")
  expect(resolved[1].cardId).toBe("name:태양 반지")
  expect(resolved[1].printingId).toBe("name:태양 반지")
  expect(resolved[0].cardId).not.toBe(resolved[1].cardId)
  expect(resolved[0].printingId).not.toBe(resolved[1].printingId)
  expect(resolved[2].printingId).toBe("stated:번개:fdn:123")
  expect(resolved[3].printingId).toBe("stated:태양 반지:fdn:123")
})

it("aborts cleanly without writing to the new scope if collection scope changes while claimImport is in flight", async () => {
  setCollectionScope("account-a")
  addToToBuy("mtg", {
    name: "Lightning Bolt",
    cardId: "ora-bolt",
    printingId: "fdn-123",
    quantity: 2,
  })
  setCollectionScope("account-b")
  addToToBuy("mtg", {
    name: "Lightning Bolt",
    cardId: "ora-bolt",
    printingId: "fdn-123",
    quantity: 3,
  })
  setCollectionScope("account-a")

  let resolveClaim:
    | ((value: {
        operationId: string
        granted: ServerImportedCount[]
        imported: ServerImportedCount[]
      }) => void)
    | undefined
  const claimImport = jest.fn(
    (args: { operationId: string }) =>
      new Promise<{
        operationId: string
        granted: ServerImportedCount[]
        imported: ServerImportedCount[]
      }>((resolve) => {
        resolveClaim = resolve
        void args
      }),
  )
  const ackImport = jest.fn(async () => null)

  const item = basePullList.items[1]
  const importPromise = importPullListFinds({
    token,
    title: "Friday LGS Run",
    game: "mtg",
    place: "unsorted",
    items: [item],
    selections: [{ item, quantity: 1 }],
    claimImport,
    ackImport,
  })

  await waitFor(() => expect(claimImport).toHaveBeenCalledTimes(1))
  const opId = claimImport.mock.calls[0][0].operationId

  setCollectionScope("account-b")
  resolveClaim?.({
    operationId: opId,
    granted: [{ itemId: item.id, quantity: 1 }],
    imported: [{ itemId: item.id, quantity: 1 }],
  })

  const result = await importPromise
  expect(result).toEqual({ importedCount: 0, reconciledPending: false })
  expect(ackImport).not.toHaveBeenCalled()
  expect(listCollectionEntries({ game: "mtg" })).toHaveLength(0)
  expect(listToBuy("mtg")[0].quantity).toBe(3)
  expect(readPullListImportLedger(token).pendingClaim).toBeUndefined()

  setCollectionScope("account-a")
  expect(listCollectionEntries({ game: "mtg" })).toHaveLength(0)
  expect(listToBuy("mtg")[0].quantity).toBe(2)
  expect(readPullListImportLedger(token).pendingClaim).toMatchObject({
    operationId: opId,
    place: "unsorted",
  })
})

it("keeps pending ack ids intact if collection scope changes while flushPendingPullListAcks is in flight", async () => {
  setCollectionScope("account-a")
  const item = basePullList.items[1]
  const claimImport = jest.fn(async (args: { operationId: string }) => ({
    operationId: args.operationId,
    granted: [{ itemId: item.id, quantity: 1 }],
    imported: [{ itemId: item.id, quantity: 1 }],
  }))
  const failingAck = jest.fn(async () => {
    throw new Error("offline")
  })

  await importPullListFinds({
    token,
    title: "Friday LGS Run",
    game: "mtg",
    place: "unsorted",
    items: [item],
    selections: [{ item, quantity: 1 }],
    claimImport,
    ackImport: failingAck,
  })

  const opId = claimImport.mock.calls[0][0].operationId
  expect(readPullListImportLedger(token).pendingAckOpIds).toEqual([opId])

  let resolveAck: ((value: null) => void) | undefined
  const slowAck = jest.fn(
    () =>
      new Promise<null>((resolve) => {
        resolveAck = resolve
      }),
  )

  const flushPromise = flushPendingPullListAcks(token, slowAck)
  await waitFor(() => expect(slowAck).toHaveBeenCalledWith({ operationId: opId }))

  setCollectionScope("account-b")
  resolveAck?.(null)
  await flushPromise

  setCollectionScope("account-a")
  expect(readPullListImportLedger(token).pendingAckOpIds).toEqual([opId])

  const goodAck = jest.fn(async () => null)
  await flushPendingPullListAcks(token, goodAck)
  expect(goodAck).toHaveBeenCalledWith({ operationId: opId })
  expect(readPullListImportLedger(token).pendingAckOpIds).toEqual([])
})
