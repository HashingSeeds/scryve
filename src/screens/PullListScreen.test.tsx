import { Share } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import {
  createBinder,
  deckPlace,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { addToToBuy, listToBuy } from "@/features/collection/toBuyStore"
import type { ScanMatchFeedback, ScannedPrintingPayload } from "@/features/decks/CardScanner"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { PullListScreen, type PullListView } from "./PullListScreen"

const token = "p".repeat(43)
let mockPullList: PullListView | null | undefined
let mockSetPulled: jest.Mock
let mockRevoke: jest.Mock
let lastScanHandler: ((scan: ScannedPrintingPayload) => ScanMatchFeedback) | undefined

jest.mock("convex/react", () => ({
  useQuery: () => mockPullList,
  useMutation: (reference: string) => {
    if (reference === "pullLists.revoke") return mockRevoke
    return mockSetPulled
  },
  useConvex: () => undefined,
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

jest.mock("../../convex/_generated/api", () => ({
  api: {
    pullLists: {
      byToken: "pullLists.byToken",
      setPulled: "pullLists.setPulled",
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

function renderScreen(onBack = jest.fn()) {
  return render(
    <ThemeProvider initialContext="light">
      <PullListScreen token={token} onBack={onBack} />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  clear()
  lastScanHandler = undefined
  mockPullList = basePullList
  mockSetPulled = jest.fn(async (_args: { itemId: string; pulled: number }) => ({
    itemId: _args.itemId,
    pulled: _args.pulled,
  }))
  mockRevoke = jest.fn(async () => null)
})

it("shows unavailable state when the pull list is missing or revoked", () => {
  mockPullList = null
  const view = renderScreen()
  expect(view.getByTestId("pull-list-unavailable")).toBeTruthy()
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

it("checks off single-copy items, unchecks pulled items, and steps multi-copy quantities", () => {
  const view = renderScreen()

  fireEvent.press(view.getByTestId("pull-list-check-item-sol"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-sol", pulled: 1 })
  expect(view.getByTestId("pull-list-progress")).toHaveTextContent(/3 of 6 pulled/)

  fireEvent.press(view.getByTestId("pull-list-check-item-signet"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-signet", pulled: 0 })

  fireEvent.press(view.getByTestId("pull-list-plus-item-bolt"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-bolt", pulled: 2 })
  expect(view.getByTestId("pull-list-count-item-bolt")).toHaveTextContent("2/4")

  fireEvent.press(view.getByTestId("pull-list-minus-item-bolt"))
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-bolt", pulled: 1 })
})

it("filters cards by name and opens read-only card details on info tap", () => {
  const view = renderScreen()
  fireEvent.changeText(view.getByTestId("pull-list-search"), "bolt")
  expect(view.getByTestId("pull-list-row-item-bolt")).toBeTruthy()
  expect(view.queryByTestId("pull-list-row-item-sol")).toBeNull()

  fireEvent.changeText(view.getByTestId("pull-list-search"), "not-a-card")
  expect(view.getByText("No matching cards")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-search-clear"))
  expect(view.getByTestId("pull-list-row-item-sol")).toBeTruthy()

  fireEvent.press(view.getByTestId("pull-list-info-item-sol"))
  expect(view.getByTestId("card-focus-dialog")).toBeTruthy()
})

it("matches scanned cards on the pull list and returns non-blocking feedback for already pulled or unlisted cards", () => {
  const view = renderScreen()
  fireEvent.press(view.getByTestId("pull-list-scan-button"))
  expect(view.getByTestId("mock-pull-scanner")).toBeTruthy()
  expect(lastScanHandler).toBeDefined()

  let result: ScanMatchFeedback | undefined
  act(() => {
    result = lastScanHandler?.({
      id: 1,
      name: "Sol Ring",
      printingId: "cmm-410",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "matched", message: "Pulled: Sol Ring (1/1)" })
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-sol", pulled: 1 })

  mockSetPulled.mockClear()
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
  expect(result).toEqual({ kind: "already", message: "Already pulled: Sol Ring" })
  expect(mockSetPulled).not.toHaveBeenCalled()

  act(() => {
    result = lastScanHandler?.({
      id: 3,
      name: "lightning bolt",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "matched", message: "Pulled: Lightning Bolt (2/4)" })
  expect(mockSetPulled).toHaveBeenCalledWith({ token, itemId: "item-bolt", pulled: 2 })

  mockSetPulled.mockClear()
  act(() => {
    result = lastScanHandler?.({
      id: 4,
      name: "Black Lotus",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
    })
  })
  expect(result).toEqual({ kind: "notFound", message: "Not on this list: Black Lotus" })
  expect(mockSetPulled).not.toHaveBeenCalled()
})

it("hides the scan button for game systems without card scanning", () => {
  mockPullList = { ...basePullList, game: "fab" }
  const view = renderScreen()
  expect(view.queryByTestId("pull-list-scan-button")).toBeNull()
})

it("lets the owner confirm pulled cards into their collection, uncheck skipped cards, and mark To buy entries done", async () => {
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

  const entries = listCollectionEntries({ game: "mtg" })
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    name: "Lightning Bolt",
    quantity: 1,
    binderId: binder.id,
  })
  expect(deckPlace("deck-key-42")).toBeUndefined()

  const toBuy = listToBuy("mtg")
  expect(toBuy.find((entry) => entry.name === "Lightning Bolt")?.done).toBe(true)
  expect(toBuy.find((entry) => entry.name === "Arcane Signet")?.done).toBe(false)
})

it("lets the owner add found cards into the source built deck by default", () => {
  mockPullList = {
    ...basePullList,
    isOwner: true,
    sourceDeckKey: "deck-key-built",
  }
  const view = renderScreen()
  fireEvent.press(view.getByTestId("pull-list-add-found"))
  fireEvent.press(view.getByTestId("pull-list-confirm-submit"))

  const built = deckPlace("deck-key-built")
  expect(built).toBeDefined()
  const entries = listCollectionEntries({ game: "mtg" })
  expect(entries).toHaveLength(2)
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
