import { StyleSheet } from "react-native"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"

import CardsRoute from "@/app/cards"
import { DialogCard } from "@/components/DialogCard"
import * as collectionStore from "@/features/collection/collectionStore"
import {
  addCollectionCard,
  buildDeck,
  createBinder,
  listCollectionEntries,
} from "@/features/collection/collectionStore"
import * as deckOwnership from "@/features/collection/deckOwnership"
import { clearCardDetails, saveCardDetails } from "@/features/decks/cardDetailsCache"
import { versionWriteOutbox } from "@/features/decks/decksVersionWrites"
import {
  loadPersistedTransfer,
  localTransferKey,
  savePersistedTransfer,
} from "@/features/decks/deckTransfer"
import type { GuestDeck } from "@/features/decks/guestDeck"
import { loadMatchSwaps } from "@/features/decks/matchSideboard"
import { createLocalGame, createNextMatchGame } from "@/features/game/domain"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { saveListSnapshot } from "@/features/stats/listSnapshots"
import { localCardDb } from "@/storage/localDb"
import { colors as darkColors } from "@/theme/colorsDark"
import { ThemeProvider } from "@/theme/context"
import * as storageUtils from "@/utils/storage"
import { clear as clearStorage } from "@/utils/storage"

import { GuestDeckDetailScreen } from "./GuestDeckDetailScreen"
import { deckStatsSummary } from "../../test/fixtures/deckStats"

const mockStatsQuery = jest.fn((..._args: unknown[]) => ({
  all: {
    games: 4,
    wins: 3,
    losses: 1,
    draws: 0,
    manualMatches: { total: 2, wins: 1, losses: 1, draws: 0 },
  },
  fingerprints: [],
}))
const mockGamesQuery = jest.fn((..._args: unknown[]) => ({ page: [] as unknown[] }))
const mockSummaryQuery = jest.fn((..._args: unknown[]) => deckStatsSummary)
const mockSearchCards = jest.fn()
const mockConvexQuery = jest.fn()
const mockConvexMutation = jest.fn()
const mockConvex: {
  action: jest.Mock
  query?: jest.Mock
  mutation?: jest.Mock
  url?: string
} = { action: mockSearchCards }
const mockConnectionState = { isWebSocketConnected: true }
const mockCloudQuery: { value: { used: number; limit: number; canCreate?: boolean } } = {
  value: { used: 1, limit: 2 },
}
jest.mock("@/features/library/LibraryTabs", () => ({ LibraryTabs: () => null }))
jest.mock("convex/react", () => ({
  useConvex: () => mockConvex,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: jest.fn() }),
  useQuery: (...args: unknown[]) =>
    require("convex/server").getFunctionName(args[0]) === "integrationManifest:list"
      ? undefined
      : require("convex/server").getFunctionName(args[0]) === "deckStats:summary"
        ? args[1] === "skip"
          ? undefined
          : mockSummaryQuery(...args)
        : JSON.stringify(args[1]) === "{}"
          ? mockCloudQuery.value
          : JSON.stringify(args[1]).includes("paginationOpts")
            ? mockGamesQuery(...args)
            : mockStatsQuery(...args),
  useConvexConnectionState: () => mockConnectionState,
  useAction: () => mockSearchCards,
}))

const mockSync = jest.fn()
const mockIsLocalDeckSyncing = jest.fn((_id?: string) => false)
jest.mock("@/features/decks/localDeckSync", () => ({
  ...jest.requireActual("@/features/decks/localDeckSync"),
  isLocalDeckSyncing: (id: string) => mockIsLocalDeckSyncing(id),
  useLocalDeckSync: () => ({ sync: mockSync, keepOnDevice: jest.fn() }),
}))

const mockStatsPush = jest.fn()
jest.mock("expo-router", () => ({
  router: {
    push: (...args: unknown[]) => mockStatsPush(...args),
    back: jest.fn(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => ({
    deckId: "guest-11111111-1111-4111-8111-111111111111",
    game: "mtg",
  }),
  useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]),
}))

const mockStored = {
  schemaVersion: 1 as const,
  localId: "11111111-1111-4111-8111-111111111111",
  createdAt: 1,
  updatedAt: 1,
  deck: {
    name: "Offline Commander",
    game: "mtg",
    format: "commander",
    note: "Keep this local",
    cards: [{ name: "Sol Ring", quantity: 2, board: "main" as const }],
  },
}
let mockCurrent: GuestDeck | undefined = mockStored
let mockOtherLocal: GuestDeck | undefined
let mockSaveFailure = false
let mockSourceSaveFailure = false
jest.mock("@/features/decks/guestDeck", () => ({
  isGuestDeckPayload: jest.requireActual("@/features/decks/guestDeck").isGuestDeckPayload,
  guestDeckRouteId: jest.requireActual("@/features/decks/guestDeck").guestDeckRouteId,
  guestDeckVersions: jest.requireActual("@/features/decks/guestDeck").guestDeckVersions,
  guestDeckBringing: jest.requireActual("@/features/decks/guestDeck").guestDeckBringing,
  hasAppliedTransferOp: jest.requireActual("@/features/decks/guestDeck").hasAppliedTransferOp,
  useGuestDeck: (localId: string) =>
    mockCurrent?.localId === localId
      ? mockCurrent
      : mockOtherLocal?.localId === localId
        ? mockOtherLocal
        : undefined,
  loadGuestDeck: (localId: string) =>
    mockCurrent?.localId === localId
      ? mockCurrent
      : mockOtherLocal?.localId === localId
        ? mockOtherLocal
        : undefined,
  loadGuestDecks: () => [mockCurrent, mockOtherLocal].filter(Boolean),
  saveGuestDeck: jest.fn(
    (
      deck: typeof mockStored.deck,
      options?: {
        localId?: string
        version?: number
        operationId?: string
        removeOperationId?: string
      },
    ) => {
      if (mockSaveFailure) throw new Error("Unable to save guest deck.")
      const nextOps = (existing?: string[]) => {
        let ops = existing ? [...existing] : []
        if (options?.removeOperationId) {
          ops = ops.filter((op) => op !== options.removeOperationId)
        }
        if (options?.operationId && !ops.includes(options.operationId)) {
          ops.push(options.operationId)
          if (ops.length > 32) ops = ops.slice(-32)
        }
        return ops.length > 0 ? ops : undefined
      }
      if (options?.localId && mockOtherLocal && options.localId === mockOtherLocal.localId) {
        if (
          options.operationId &&
          mockOtherLocal.appliedTransferOps?.includes(options.operationId)
        ) {
          return mockOtherLocal
        }
        const appliedTransferOps = nextOps(mockOtherLocal.appliedTransferOps)
        mockOtherLocal = {
          ...mockOtherLocal,
          updatedAt: mockOtherLocal.updatedAt + 1,
          deck,
          ...(appliedTransferOps ? { appliedTransferOps } : { appliedTransferOps: undefined }),
        }
        return mockOtherLocal
      }
      if (mockSourceSaveFailure) throw new Error("Source local storage full")
      const base: GuestDeck = mockCurrent ?? mockStored
      if (options?.operationId && base.appliedTransferOps?.includes(options.operationId)) {
        return base
      }
      const appliedTransferOps = nextOps(base.appliedTransferOps)
      mockCurrent = {
        ...base,
        updatedAt: base.updatedAt + 1,
        deck,
        ...(appliedTransferOps ? { appliedTransferOps } : { appliedTransferOps: undefined }),
      }
      return mockCurrent
    },
  ),
  deleteGuestDeck: jest.fn(() => {
    mockCurrent = undefined
  }),
  addGuestDeckVersion: jest.fn(),
  updateGuestDeckVersion: jest.fn(),
  deleteGuestDeckVersion: jest.fn(),
  setGuestDeckBringing: jest.fn(),
}))

const mockGuestDeck = jest.requireMock("@/features/decks/guestDeck")
const mockSaveGuestDeck = mockGuestDeck.saveGuestDeck as jest.Mock
const mockDeleteGuestDeck = jest.requireMock("@/features/decks/guestDeck")
  .deleteGuestDeck as jest.Mock

function renderScreen(onBack = jest.fn(), localId = mockStored.localId) {
  return {
    onBack,
    ...render(
      <ThemeProvider initialContext="dark">
        <GuestDeckDetailScreen localId={localId} onBack={onBack} />
      </ThemeProvider>,
    ),
  }
}

const signedIn = {
  ready: true,
  loading: false,
  signedIn: true,
  ownerId: "owner-a",
  request: jest.fn(),
}

function renderSignedIn(access: typeof signedIn & { message?: string } = signedIn) {
  const onSynced = jest.fn()
  return {
    onSynced,
    ...render(
      <ThemeProvider initialContext="dark">
        <GuestDeckDetailScreen
          localId={mockStored.localId}
          access={access}
          onBack={jest.fn()}
          onSynced={onSynced}
        />
      </ThemeProvider>,
    ),
  }
}

beforeEach(() => {
  clearStorage()
  localCardDb.clearAll()
  clearCardDetails()
  mockStatsQuery.mockClear()
  mockSummaryQuery.mockClear()
  mockSearchCards.mockReset()
  mockConvexQuery.mockReset()
  mockConvexMutation.mockReset()
  delete mockConvex.query
  delete mockConvex.mutation
  mockConnectionState.isWebSocketConnected = true
  mockCurrent = mockStored
  mockOtherLocal = undefined
  mockSaveFailure = false
  mockSourceSaveFailure = false
  mockSaveGuestDeck.mockClear()
  mockDeleteGuestDeck.mockClear()
  mockSync.mockReset()
  mockIsLocalDeckSyncing.mockReset()
  mockIsLocalDeckSyncing.mockReturnValue(false)
  mockCloudQuery.value = { used: 1, limit: 2 }
})

test("changes a cached commander offline and saves both sections without changing the card count", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Sai",
          quantity: 1,
          scryfallId: "sai",
          board: "commander",
          imageUrl: "https://cards.example/sai.jpg",
        },
        {
          name: "Talrand",
          quantity: 1,
          scryfallId: "talrand",
          board: "main",
          imageUrl: "https://cards.example/talrand.jpg",
        },
        {
          name: "Mountain",
          quantity: 1,
          scryfallId: "mountain",
          board: "main",
          imageUrl: "https://cards.example/mountain.jpg",
        },
      ],
    },
  }
  saveCardDetails({
    sai: { commanderEligibility: "eligible", commanderLegality: "legal", colorIdentity: "U" },
    talrand: { commanderEligibility: "eligible", commanderLegality: "legal", colorIdentity: "U" },
    mountain: {
      commanderEligibility: "ineligible",
      commanderLegality: "legal",
      colorIdentity: "R",
    },
  })
  mockConnectionState.isWebSocketConnected = false
  const view = renderScreen()
  fireEvent.press(view.getByTestId("choose-commander"))
  expect(view.queryByLabelText("Preview Mountain as commander")).toBeNull()
  fireEvent.press(view.getByLabelText("Preview Talrand as commander"))
  await waitFor(() => expect(view.getByTestId("set-commander")).toBeEnabled())
  fireEvent.press(view.getByTestId("set-commander"))
  expect(view.getByText("Outside this commander's color identity: Mountain.")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-card-row-main:mountain"))
  fireEvent.press(view.getByTestId("card-focus-decrement"))
  expect(view.queryByText("Outside this commander's color identity: Mountain.")).toBeNull()
  fireEvent.press(view.getByText("Undo"))
  expect(view.getByText("Outside this commander's color identity: Mountain.")).toBeTruthy()
  fireEvent.press(view.getByTestId("save-version-button"))
  expect(mockSaveGuestDeck).toHaveBeenCalledWith(
    expect.objectContaining({
      cards: expect.arrayContaining([
        expect.objectContaining({ name: "Sai", quantity: 1, board: "main", section: "main" }),
        expect.objectContaining({
          name: "Talrand",
          quantity: 1,
          board: "commander",
          section: "commander",
        }),
        expect.objectContaining({ name: "Mountain", quantity: 1 }),
      ]),
    }),
    expect.anything(),
  )
  expect(mockSearchCards).not.toHaveBeenCalled()
  view.unmount()
  const reopened = renderScreen()
  expect(reopened.getByTestId("deck-card-row-commander:talrand")).toBeTruthy()
  expect(reopened.getByTestId("deck-meta")).toHaveTextContent(/^Magic · Commander · 3\/100/)
})

function editNote(view: ReturnType<typeof renderScreen>, value: string) {
  fireEvent.changeText(view.getByTestId("deck-note-input"), value)
}

test("edits notes on the deck page and saves locally", () => {
  const view = renderScreen()
  expect(view.getByText("Offline Commander")).toBeTruthy()
  editNote(view, "New notes")
  fireEvent.press(view.getByTestId("save-version-button"))
  expect(mockSaveGuestDeck).toHaveBeenCalledWith(expect.objectContaining({ note: "New notes" }), {
    localId: mockStored.localId,
    version: 1,
  })
  view.unmount()
  const reloaded = renderScreen()
  expect(reloaded.getByDisplayValue("New notes")).toBeTruthy()
})

test("deck details edits the name without a duplicate notes field", () => {
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-details"))
  expect(view.getAllByTestId("deck-note-input")).toHaveLength(1)
  fireEvent.changeText(view.getByTestId("deck-name-input"), "Renamed")
  fireEvent.press(view.getByTestId("deck-settings-save"))
  fireEvent.press(view.getByTestId("save-version-button"))
  expect(mockSaveGuestDeck).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Renamed", note: "Keep this local" }),
    expect.anything(),
  )
})

test("cancel keeps a guest deck and confirm deletes it", () => {
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-delete"))
  fireEvent.press(view.getByTestId("confirm-dialog-cancel"))
  expect(mockDeleteGuestDeck).not.toHaveBeenCalled()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-delete"))
  fireEvent.press(view.getByTestId("guest-deck-confirm-delete"))
  expect(mockDeleteGuestDeck).toHaveBeenCalledTimes(1)
  expect(mockDeleteGuestDeck).toHaveBeenCalledWith(mockStored.localId)
})

test("syncs a device deck from the actions sheet", async () => {
  mockSync.mockResolvedValue({ status: "synced", deckId: "deck-9" })
  const view = renderSignedIn()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  const sheet = within(view.getByTestId("deck-actions-sheet"))
  expect(sheet.getAllByRole("button").map((row) => row.props.testID)).toEqual([
    "deck-action-selectCards",
    "deck-action-built",
    "deck-action-versions",
    "deck-action-details",
    "deck-action-addToCollection",
    "deck-action-sync",
    "deck-action-copyList",
    "deck-action-delete",
  ])
  expect(sheet.getByText("1 of 2 synced decks")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-action-sync"))
  await waitFor(() => expect(view.onSynced).toHaveBeenCalledWith("deck-9"))
  expect(mockSync).toHaveBeenCalledWith(mockStored.localId)
})

test("a deck from another account asks before adding it as new, after the sheet closes", async () => {
  const addAsNew = jest.fn().mockResolvedValue({ status: "synced", deckId: "deck-10" })
  mockSync.mockResolvedValue({ status: "other_account", addAsNew })
  const view = renderSignedIn()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-sync"))
  fireEvent.press(await view.findByTestId("local-deck-add-as-new"))
  await waitFor(() => expect(view.onSynced).toHaveBeenCalledWith("deck-10"))
  expect(view.queryByTestId("deck-actions-sheet")).toBeNull()
})

test("a full account explains itself and waits for the sheet to dismiss before showing the limit dialog", async () => {
  const sheets = jest.requireMock<{
    holdSheetDismissals: () => void
    finishSheetDismissals: () => void
    releaseSheetDismissals: () => void
  }>("@expo/ui/swift-ui")
  sheets.holdSheetDismissals()
  try {
    mockCloudQuery.value = { used: 2, limit: 2, canCreate: false }
    mockSync.mockResolvedValueOnce({ status: "limit_reached" })
    const view = renderSignedIn()
    fireEvent.press(view.getByTestId("deck-settings-button"))
    const sync = view.getByTestId("deck-action-sync")
    expect(sync).toBeEnabled()
    expect(within(sync).getByText("Account full.")).toBeTruthy()
    await act(async () => fireEvent.press(sync))
    expect(mockSync).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId("deck-limit-dialog")).toBeNull()
    act(() => sheets.finishSheetDismissals())
    expect(await view.findByTestId("deck-limit-dialog")).toBeTruthy()
  } finally {
    sheets.releaseSheetDismissals()
  }
})

test("offline, sync stays listed but blocked while rename and delete still work", () => {
  mockConnectionState.isWebSocketConnected = false
  const view = renderSignedIn({ ...signedIn, ready: false, message: "Reconnect to continue." })
  fireEvent.press(view.getByTestId("deck-settings-button"))
  const sync = view.getByTestId("deck-action-sync")
  expect(sync).toBeDisabled()
  expect(within(sync).getByText("Reconnect to continue.")).toBeTruthy()
  expect(view.getByTestId("deck-action-details")).toBeEnabled()
  expect(view.getByTestId("deck-action-delete")).toBeEnabled()
})

test("sync waits for unsaved edits to be saved or discarded", () => {
  const view = renderSignedIn()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-details"))
  fireEvent.changeText(view.getByTestId("deck-name-input"), "Renamed")
  fireEvent.press(view.getByTestId("deck-settings-save"))
  expect(view.getByTestId("deck-settings-button")).toBeDisabled()
})

test("shows only the deck it was opened for", () => {
  const view = renderScreen(jest.fn(), "22222222-2222-4222-8222-222222222222")
  expect(view.getByText("Local deck unavailable")).toBeTruthy()
  expect(view.queryByText("Offline Commander")).toBeNull()
})

test("retains a dirty draft on conflict and storage failure", () => {
  const view = renderScreen()
  editNote(view, "Unsaved")
  mockCurrent = { ...mockStored, updatedAt: 3 }
  fireEvent.press(view.getByTestId("save-version-button"))
  expect(view.getByTestId("guest-deck-error")).toHaveTextContent(/changed elsewhere/)
  expect(view.getByDisplayValue("Unsaved")).toBeTruthy()
  mockCurrent = mockStored
  mockSaveFailure = true
  fireEvent.press(view.getByTestId("save-version-button"))
  expect(view.getByTestId("guest-deck-error")).toHaveTextContent(/Unable to save/)
  expect(view.getByDisplayValue("Unsaved")).toBeTruthy()
})

test("supports removing the last copy, Undo, and discarding the draft", () => {
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-card-row-main:Sol Ring"))
  fireEvent.press(view.getByTestId("card-focus-decrement"))
  fireEvent.press(view.getByTestId("card-focus-decrement"))
  expect(view.queryByTestId("deck-card-row-main:Sol Ring")).toBeNull()
  fireEvent.press(view.getByText("Undo"))
  expect(view.getByTestId("deck-card-row-main:Sol Ring")).toBeTruthy()
  expect(view.getByText("1 change")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-draft-discard"))
  fireEvent.press(view.getByTestId("deck-discard-confirm"))
  expect(view.getByLabelText(/^2× Sol Ring/)).toBeTruthy()
  expect(view.queryByTestId("deck-draft-bar")).toBeNull()
  view.unmount()
  const reopened = renderScreen()
  expect(reopened.getByLabelText(/^2× Sol Ring/)).toBeTruthy()
})

test("keeps an unsaved edit after leaving and saves it from the reopened deck", () => {
  const first = renderScreen()
  editNote(first, "Unsaved")
  first.unmount()
  const reopened = renderScreen()
  expect(reopened.getByDisplayValue("Unsaved")).toBeTruthy()
  fireEvent.press(reopened.getByTestId("save-version-button"))
  expect(mockSaveGuestDeck).toHaveBeenCalledWith(
    expect.objectContaining({ note: "Unsaved" }),
    expect.anything(),
  )
  reopened.unmount()
  expect(renderScreen().queryByTestId("deck-draft-bar")).toBeNull()
})

test("adds from /cards into Main and Side, and the deck counts the changes", async () => {
  jest.useFakeTimers()
  try {
    mockSearchCards.mockResolvedValue([
      {
        name: "Island",
        scryfallId: "island",
        oracleId: "island-oracle",
        imageUrl: "https://cards.example/island.jpg",
        manaCost: "",
      },
    ])
    const view = render(
      <ThemeProvider initialContext="dark">
        <GuestDeckDetailScreen localId={mockStored.localId} onBack={jest.fn()} />
        <CardsRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("deck-add-cards"))
    expect(mockStatsPush).toHaveBeenCalledWith({
      pathname: "/cards",
      params: { deckId: `guest-${mockStored.localId}`, game: "mtg" },
    })
    fireEvent.changeText(view.getByTestId("card-search-input"), "Island")
    await waitFor(() => expect(view.getByLabelText("Add Island to deck")).toBeTruthy())
    fireEvent.press(view.getByLabelText("Add Island to deck"))
    fireEvent.press(view.getByLabelText("Add Island to deck"))
    fireEvent.press(view.getByLabelText("Add Island to Sideboard"))
    expect(view.getByText("2 in Main deck")).toBeTruthy()
    expect(view.getByText("1 in Sideboard")).toBeTruthy()
    expect(within(view.getByTestId("deck-draft-bar")).getByText("1 change")).toBeTruthy()

    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockSaveGuestDeck.mock.calls[0][0].cards).toEqual([
      expect.objectContaining({ name: "Sol Ring", quantity: 2 }),
      expect.objectContaining({ name: "Island", quantity: 2, section: "main" }),
      expect.objectContaining({ name: "Island", quantity: 1, section: "sideboard" }),
    ])
    expect(mockSaveGuestDeck.mock.calls[0][0].cards[1]).not.toHaveProperty("manaCost")
  } finally {
    jest.useRealTimers()
  }
})

test("loads rules text when opening a saved Magic card", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      name: "Doom Prevails",
      cards: [{ name: "Molecule Man", quantity: 1, scryfallId: "molecule-man" }],
    },
  }
  mockSearchCards.mockResolvedValue({ oracleText: "Molecule Man rules text", typeLine: "Creature" })
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-card-row-main:molecule-man"))
  await waitFor(() => expect(view.getByText("Molecule Man rules text")).toBeTruthy())
  expect(mockSearchCards).toHaveBeenCalledWith({
    scryfallId: "molecule-man",
    deviceId: expect.any(String),
  })
})

test("shows lookup errors and retries when the saved card is reopened", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [{ name: "Molecule Man", quantity: 1, scryfallId: "molecule-man" }],
    },
  }
  mockSearchCards.mockRejectedValue(new Error("Card lookup unavailable"))
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-card-row-main:molecule-man"))
  await waitFor(() => expect(view.getByText("Could not load card details")).toBeTruthy())
  fireEvent.press(view.getAllByLabelText("Close card details")[0])
  mockSearchCards.mockResolvedValue({ oracleText: "Molecule Man rules text" })
  fireEvent.press(view.getByTestId("deck-card-row-main:molecule-man"))
  await waitFor(() => expect(view.getByText("Molecule Man rules text")).toBeTruthy())
})

test("Play starts a game with this deck", () => {
  const view = renderScreen()
  fireEvent.press(view.getByTestId("start-game"))
  expect(mockStatsPush).toHaveBeenCalledWith({
    pathname: "/game/new",
    params: { deckId: `guest-${mockStored.localId}` },
  })
})

test("Play opens setup for a signed-out player without asking them to sign in", () => {
  mockStatsPush.mockClear()
  const request = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <GuestDeckDetailScreen
        localId={mockStored.localId}
        onBack={jest.fn()}
        access={{ ready: false, loading: false, signedIn: false, request }}
      />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("start-game"))
  expect(request).not.toHaveBeenCalled()
  expect(mockStatsPush).toHaveBeenCalledWith({
    pathname: "/game/new",
    params: { deckId: `guest-${mockStored.localId}` },
  })
})

test("shows a signed-in local deck's record, which opens its stats", () => {
  mockCurrent = { ...mockStored, deckKey: "stable-deck-key" }
  const view = render(
    <ThemeProvider initialContext="dark">
      <GuestDeckDetailScreen
        localId={mockStored.localId}
        onBack={jest.fn()}
        access={{
          ready: true,
          loading: false,
          signedIn: true,
          ownerId: "owner",
          request: jest.fn(),
        }}
      />
    </ThemeProvider>,
  )
  expect(mockStatsQuery).toHaveBeenCalledWith(expect.anything(), { deckKey: "stable-deck-key" })
  expect(view.getByTestId("deck-record")).toHaveTextContent("4-2")
  expect(mockSummaryQuery).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("deck-record"))
  expect(mockStatsPush).toHaveBeenCalledWith({
    pathname: "/connected/decks/stats",
    params: expect.objectContaining({ deckKey: "stable-deck-key" }),
  })
})

test("does not query account stats while signed out", () => {
  renderScreen()
  expect(mockStatsQuery.mock.calls.every(([, args]) => args === "skip")).toBe(true)
})

test("moving a card to the sideboard and back leaves nothing to save", () => {
  const bolt = { name: "Bolt", quantity: 1, scryfallId: "bolt", board: "main" as const }
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      format: "modern",
      cards: [
        bolt,
        { name: "Path", quantity: 1, scryfallId: "path", board: "main" },
        { ...bolt, board: "sideboard" },
      ],
    },
  }
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-card-row-main:bolt"))
  fireEvent.press(view.getByTestId("card-focus-move"))
  expect(view.getByTestId("deck-draft-bar")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-card-row-sideboard:bolt"))
  fireEvent.press(view.getByTestId("card-focus-move"))

  expect(view.queryByTestId("deck-draft-bar")).toBeNull()
})

function openVersions(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-versions"))
}

describe("versions", () => {
  const bolt = { name: "Lightning Bolt", quantity: 4, board: "main" as const }
  const versioned = (count: number): GuestDeck => ({
    ...mockStored,
    versions: Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      name: index === 0 ? "Current" : `Tuned ${index}`,
      createdAt: 1,
      updatedAt: 1,
      ...(index === count - 1 ? {} : { cards: [bolt] }),
    })),
  })

  test("Playing next lists every version and stores the pick on the device deck", () => {
    mockCurrent = versioned(2)
    const view = renderScreen()
    fireEvent.press(view.getByTestId("deck-version-button"))
    expect(view.getByTestId("bring-version-2")).toBeChecked()
    expect(view.getByText("Version 1")).toBeTruthy()
    fireEvent.press(view.getByTestId("bring-version-1"))
    expect(mockGuestDeck.setGuestDeckBringing).toHaveBeenCalledWith(mockStored.localId, 1)
  })

  test("saves into the version picked in Versions", () => {
    mockCurrent = versioned(2)
    const view = renderScreen()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-1"))
    expect(view.getByLabelText(/^4× Lightning Bolt/)).toBeTruthy()
    editNote(view, "Older list")
    fireEvent.press(view.getByTestId("save-version-button"))
    expect(mockSaveGuestDeck).toHaveBeenCalledWith(
      expect.objectContaining({ cards: [bolt], note: "Older list" }),
      { localId: mockStored.localId, version: 1 },
    )
  })

  test("New version copies the cards below the limit and explains the limit at it", () => {
    const view = renderScreen()
    openVersions(view)
    fireEvent.press(view.getByTestId("version-picker-__new__"))
    fireEvent.changeText(view.getByTestId("version-name-input"), "Tuned")
    fireEvent.press(view.getByText("Create version"))
    expect(mockGuestDeck.addGuestDeckVersion).toHaveBeenCalledWith(
      mockStored.localId,
      { name: "Tuned", note: "", cards: mockStored.deck.cards },
      2,
    )
    view.unmount()

    mockCurrent = versioned(2)
    const full = renderScreen()
    openVersions(full)
    fireEvent.press(full.getByTestId("version-picker-__new__"))
    expect(
      within(full.getByTestId("deck-versions-dialog")).getByText(
        "This deck holds up to 2 versions. Delete one to add another.",
      ),
    ).toBeTruthy()
    fireEvent.press(full.getByTestId("sheet-swipe-down"))
    expect(
      full.queryByText("This deck holds up to 2 versions. Delete one to add another."),
    ).toBeNull()
  })

  test("compares two versions from Playing next or the Versions sheet", () => {
    mockCurrent = versioned(2)
    const view = renderScreen()
    fireEvent.press(view.getByTestId("deck-version-button"))
    fireEvent.press(view.getByTestId("play-compare-versions"))
    const sheet = view.getByTestId("deck-version-compare-sheet")
    expect(within(sheet).getByTestId("version-compare-added-total")).toHaveTextContent("+2 added")
    expect(within(sheet).getByTestId("version-compare-cut-total")).toHaveTextContent("\u22124 cut")
    expect(within(sheet).getByText("Sol Ring")).toBeTruthy()
    expect(within(sheet).getByText("Lightning Bolt")).toBeTruthy()
    fireEvent.press(view.getByTestId("close-version-compare"))

    openVersions(view)
    fireEvent.press(view.getByTestId("compare-versions-button"))
    expect(view.getByTestId("deck-version-compare-sheet")).toBeTruthy()
  })

  test("sync explains when the deck has more versions than the account keeps", () => {
    mockCurrent = versioned(3)
    const view = renderSignedIn()
    fireEvent.press(view.getByTestId("deck-settings-button"))
    const sync = view.getByTestId("deck-action-sync")
    expect(sync).toBeDisabled()
    expect(
      within(sync).getByText("This deck has 3 versions. Free accounts keep 2. Delete 1 to sync."),
    ).toBeTruthy()
  })
})

test("blocks concurrent sync taps while a sync is already running", async () => {
  let resolveSync!: (value: unknown) => void
  mockSync.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveSync = resolve
      }),
  )
  const view = renderSignedIn()

  fireEvent.press(view.getByTestId("deck-settings-button"))
  const syncAction = view.getByTestId("deck-action-sync")
  fireEvent.press(syncAction)
  fireEvent.press(syncAction)
  expect(mockSync).toHaveBeenCalledTimes(1)
  expect(view.getByTestId("deck-settings-button")).toBeDisabled()
  expect(view.getByText("Syncing…")).toBeTruthy()

  await act(async () => {
    resolveSync({ status: "synced", deckId: "deck-1" })
  })
  expect(view.onSynced).toHaveBeenCalledWith("deck-1")
})

test("styles sync errors with the theme error token and handles version_limit and other_account limits", async () => {
  mockSync.mockResolvedValueOnce({
    status: "version_limit",
    versions: 3,
    limit: 2,
    premium: false,
  })
  const view = renderSignedIn()

  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-sync"))

  const syncError = await view.findByTestId("guest-deck-sync-error")
  expect(syncError.props.children).toBe(
    "This deck has 3 versions. Free accounts keep 2. Delete 1 to sync.",
  )
  expect(StyleSheet.flatten(syncError.props.style).color).toBe(darkColors.error)

  mockSync.mockResolvedValueOnce({
    status: "other_account",
    addAsNew: jest.fn().mockResolvedValue({ status: "limit_reached" }),
  })
  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-sync"))
  fireEvent.press(await view.findByTestId("local-deck-add-as-new"))
  await waitFor(() =>
    expect(
      view
        .UNSAFE_getAllByType(DialogCard)
        .some((node) => typeof node.props.onDismissed === "function"),
    ).toBe(true),
  )
  expect(view.queryByTestId("deck-limit-dialog")).toBeNull()
  await act(async () => {
    const dismissing = view
      .UNSAFE_getAllByType(DialogCard)
      .find((node) => typeof node.props.onDismissed === "function")
    dismissing?.props.onDismissed()
  })
  expect(view.getByTestId("deck-limit-dialog")).toBeTruthy()
})

test("disables Add new deck and asks to reconnect if the connection drops while the conflict prompt is open", async () => {
  const addAsNew = jest.fn().mockResolvedValue({ status: "synced", deckId: "deck-11" })
  mockSync.mockResolvedValueOnce({ status: "other_account", addAsNew })
  const view = renderSignedIn()

  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-sync"))
  expect(await view.findByTestId("local-deck-add-as-new")).toBeEnabled()

  mockConnectionState.isWebSocketConnected = false
  view.rerender(
    <ThemeProvider initialContext="dark">
      <GuestDeckDetailScreen
        localId={mockStored.localId}
        access={signedIn}
        onBack={jest.fn()}
        onSynced={view.onSynced}
      />
    </ThemeProvider>,
  )
  expect(view.getByTestId("local-deck-add-as-new")).toBeDisabled()
  expect(view.getByText("Reconnect to continue.")).toBeTruthy()
  fireEvent.press(view.getByTestId("local-deck-add-as-new"))
  expect(addAsNew).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("local-deck-add-as-new-cancel"))
  expect(view.queryByTestId("local-deck-add-as-new")).toBeNull()
})

test("sideboards a device deck between games of its local match", () => {
  const side = { name: "Negate", quantity: 1, scryfallId: "negate", board: "sideboard" as const }
  const main = { name: "Bolt", quantity: 1, scryfallId: "bolt", board: "main" as const }
  mockCurrent = {
    ...mockStored,
    deckKey: "device-key",
    deck: { ...mockStored.deck, format: "modern", cards: [main, side] },
  }
  const listFingerprint = `v1:${"a".repeat(64)}`
  saveListSnapshot("device-key", listFingerprint, [main, side])
  const first = createLocalGame({
    players: [
      { name: "Ada", color: "#41476E" },
      { name: "Grace", color: "#39755C" },
    ],
    startingLife: 20,
    system: "mtg",
    format: "modern",
    account: {
      ownerId: "owner-a",
      meSeat: 0,
      deckKey: "device-key",
      deckFingerprint: listFingerprint,
    },
    match: { bestOf: 3 },
  })
  new LocalGameRepository().saveActiveGame(
    createNextMatchGame({
      ...first,
      status: "finished",
      result: { kind: "win", winnerPlayerIds: [first.players[1].id] },
    }),
  )
  const view = renderSignedIn()
  expect(view.getByTestId("deck-match-sideboard")).toHaveTextContent(
    "This match · Main deck as built",
  )
  fireEvent.press(view.getByTestId("deck-settings-button"))
  expect(
    within(view.getByTestId("deck-actions-sheet"))
      .getAllByRole("button")
      .map((row) => row.props.testID),
  ).toEqual([
    "deck-action-selectCards",
    "deck-action-built",
    "deck-action-versions",
    "deck-action-details",
    "deck-action-addToCollection",
    "deck-action-sync",
    "deck-action-sideboard",
    "deck-action-copyList",
    "deck-action-delete",
  ])
  fireEvent.press(view.getByTestId("deck-action-sideboard"))
  fireEvent.press(view.getByLabelText("Swap one more Negate"))
  fireEvent.press(view.getByLabelText("Swap one more Bolt"))
  fireEvent.press(view.getByTestId("sideboard-apply"))
  expect(view.getByTestId("deck-match-sideboard")).toHaveTextContent("This match · 1 swap")
  expect(loadMatchSwaps(first.match?.id)).toEqual({
    in: [expect.objectContaining({ name: "Negate" })],
    out: [expect.objectContaining({ name: "Bolt" })],
  })
  expect(mockSaveGuestDeck).not.toHaveBeenCalled()
})

test("keeps the built action for an empty deck parked in the collection", () => {
  mockCurrent = {
    ...mockStored,
    deck: { ...mockStored.deck, cards: [] },
  }
  buildDeck({ deckKey: mockStored.localId, name: "Offline Commander", game: "mtg" }, [])
  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-settings-button"))
  expect(view.getByTestId("deck-action-built")).toBeTruthy()
})

test("supports multi-select bulk actions on a device deck", () => {
  const view = renderScreen()

  fireEvent.press(view.getByTestId("deck-settings-button"))
  fireEvent.press(view.getByTestId("deck-action-selectCards"))
  expect(view.getByTestId("deck-selection-done")).toBeTruthy()

  fireEvent.press(view.getByTestId("deck-card-row-main:Sol Ring"))
  expect(view.getByText("2 selected")).toBeTruthy()
  fireEvent.press(view.getByTestId("deck-selection-to-buy"))
  expect(view.getByTestId("deck-to-buy-notice")).toHaveTextContent("Saved 2 to To buy")

  fireEvent(view.getByTestId("deck-card-row-main:Sol Ring"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      "deck-action-section-sideboard",
    ),
  )
  expect(view.getByTestId("deck-card-row-sideboard:Sol Ring")).toBeTruthy()

  fireEvent(view.getByTestId("deck-card-row-sideboard:Sol Ring"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-remove"))
  expect(view.queryByTestId("deck-card-row-sideboard:Sol Ring")).toBeNull()
})

test("commits cross-deck local move without Discard resurrection", async () => {
  mockOtherLocal = {
    schemaVersion: 1,
    localId: "22222222-2222-4222-8222-222222222222",
    createdAt: 1,
    updatedAt: 1,
    deck: {
      name: "Other Local",
      game: "mtg",
      format: "modern",
      note: "",
      cards: [{ name: "Island", quantity: 4, board: "main" }],
    },
  }
  const view = renderScreen()
  fireEvent.changeText(view.getByTestId("deck-note-input"), "Draft note only")
  expect(view.getByTestId("deck-draft-bar")).toBeTruthy()

  fireEvent(view.getByTestId("deck-card-row-main:Sol Ring"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-deck-local-${mockOtherLocal.localId}`,
    ),
  )

  await waitFor(() =>
    expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Other Local"),
  )
  expect(mockCurrent?.deck.cards).toEqual([])
  expect(mockOtherLocal.deck.cards).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "Sol Ring", quantity: 2 })]),
  )

  fireEvent.press(view.getByTestId("deck-draft-discard"))
  fireEvent.press(view.getByTestId("deck-discard-confirm"))
  expect(view.queryByTestId("deck-card-row-main:Sol Ring")).toBeNull()
})

test("rolls back local destination when source deck save fails", async () => {
  mockOtherLocal = {
    schemaVersion: 1,
    localId: "22222222-2222-4222-8222-222222222222",
    createdAt: 1,
    updatedAt: 10,
    deck: {
      name: "Other Local",
      game: "mtg",
      format: "modern",
      note: "",
      cards: [{ name: "Island", quantity: 4, board: "main" }],
    },
  }
  mockSourceSaveFailure = true
  const view = renderScreen()
  fireEvent(view.getByTestId("deck-card-row-main:Sol Ring"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-deck-local-${mockOtherLocal.localId}`,
    ),
  )

  await waitFor(() =>
    expect(view.getByTestId("guest-deck-error")).toHaveTextContent("Source local storage full"),
  )
  expect(mockOtherLocal.deck.cards).toEqual([
    expect.objectContaining({ name: "Island", quantity: 4 }),
  ])
  expect(view.getByTestId("deck-card-row-main:Sol Ring")).toBeTruthy()
})

test("loads live account targets from listMine, enforces queued-write guards, and aborts on revision conflict", async () => {
  mockConvex.query = mockConvexQuery
  mockConvex.mutation = mockConvexMutation
  mockConvexQuery.mockImplementation(async (ref: unknown) => {
    const name = require("convex/server").getFunctionName(ref)
    if (name === "decks:listMine") {
      return {
        decks: [
          {
            _id: "deck-cloud-1",
            deckKey: "cloud-key-1",
            name: "Cloud Deck",
            format: "modern",
            game: "mtg",
            updatedAt: 5,
          },
          {
            _id: "deck-cloud-queued",
            deckKey: "cloud-key-2",
            name: "Syncing Cloud Deck",
            format: "modern",
            game: "mtg",
            updatedAt: 6,
          },
        ],
      }
    }
    return {
      deck: {
        _id: "deck-cloud-1",
        deckKey: "cloud-key-1",
        name: "Cloud Deck",
        game: "mtg",
        format: "modern",
      },
      version: { _id: "v-cloud-1", versionNumber: 1, syncRevision: 7 },
      cards: [],
    }
  })
  mockConvexMutation.mockResolvedValueOnce({
    status: "conflict",
    version: {
      deckId: "deck-cloud-1",
      versionId: "v-cloud-1",
      revision: 8,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "fp",
      cardCount: 1,
      cardQuantity: 1,
      deleted: false,
      updatedAt: 1,
    },
  })

  versionWriteOutbox(signedIn.ownerId).enqueue({
    schemaVersion: 1,
    ownerId: signedIn.ownerId,
    deckId: "deck-cloud-queued" as never,
    versionId: "v-queued" as never,
    operationId: "11111111-1111-4111-8111-111111111111",
    expectedRevision: 0,
    cards: [],
    queuedAt: 1,
    attempts: 0,
  })

  const view = renderSignedIn()
  fireEvent(view.getByTestId("deck-card-row-main:Sol Ring"), "longPress")
  await waitFor(() => expect(mockConvexQuery).toHaveBeenCalled())
  fireEvent.press(view.getByTestId("deck-selection-move-to"))

  const sheet = within(view.getByTestId("deck-move-selected-sheet"))
  expect(sheet.getByText("Cloud Deck")).toBeTruthy()
  expect(sheet.getByText("Syncing Cloud Deck")).toBeTruthy()
  expect(sheet.getByText("Waiting for your changes to sync.")).toBeTruthy()

  fireEvent.press(sheet.getByTestId("deck-action-deck-synced-deck-cloud-1"))
  await waitFor(() =>
    expect(view.getByTestId("guest-deck-error")).toHaveTextContent(
      "That deck changed on another device. Try again.",
    ),
  )
  expect(mockConvexMutation).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      deckId: "deck-cloud-1",
      versionId: "v-cloud-1",
      expectedRevision: 7,
      returnConflict: true,
    }),
  )
  expect(mockSaveGuestDeck).not.toHaveBeenCalled()
  expect(view.getByTestId("deck-card-row-main:Sol Ring")).toBeTruthy()
})

test("rechecks local deck syncing and catches collection storage failure on Move to place", () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Sol Ring",
          quantity: 2,
          oracleId: "ora-sol",
          scryfallId: "scry-sol",
          board: "main",
        },
      ],
    },
  }
  const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
  const solEntry = addCollectionCard({
    game: "mtg",
    cardId: "ora-sol",
    printingId: "scry-sol",
    name: "Sol Ring",
    setCode: "cmm",
    collectorNumber: "410",
    quantity: 1,
  })
  buildDeck({ deckKey: mockStored.localId, name: "Offline Commander", game: "mtg" }, [
    { id: solEntry.id, quantity: 1 },
  ])

  const view = renderScreen()
  fireEvent(view.getByTestId("deck-card-row-main:scry-sol"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))

  const moveSpy = jest.spyOn(collectionStore, "moveCollectionCopies").mockImplementationOnce(() => {
    throw new Error("Collection disk error")
  })
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-place-${binder.id}`,
    ),
  )
  expect(view.getByTestId("guest-deck-error")).toHaveTextContent(
    "Couldn’t move those copies in your collection.",
  )
  expect(mockSaveGuestDeck).not.toHaveBeenCalled()
  expect(view.getByTestId("deck-card-row-main:scry-sol")).toBeTruthy()
  moveSpy.mockRestore()

  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  mockIsLocalDeckSyncing.mockReturnValue(true)
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-place-${binder.id}`,
    ),
  )
  expect(view.getByTestId("guest-deck-error")).toHaveTextContent(
    "Waiting for your changes to sync.",
  )
  expect(mockSaveGuestDeck).not.toHaveBeenCalled()

  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  expect(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-place-${binder.id}`,
    ).props.accessibilityState?.disabled,
  ).toBe(true)
  fireEvent.press(view.getByTestId("sheet-swipe-down"))
  mockIsLocalDeckSyncing.mockReturnValue(false)

  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      `deck-action-place-${binder.id}`,
    ),
  )
  expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 1 card to Trade Binder")
  expect(view.queryByTestId("deck-card-row-main:scry-sol")).toBeNull()
  expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
    expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
  ])
})

test("blocks cross-destination moves when the device deck has unsaved card edits while keeping section moves enabled", () => {
  mockOtherLocal = {
    ...mockStored,
    localId: "local-target",
    deckKey: "deck-key-target",
    deck: { name: "Jeskai", game: "mtg", format: "modern", cards: [] },
    updatedAt: 20,
  }
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
        {
          name: "Sol Ring",
          quantity: 1,
          oracleId: "ora-sol",
          scryfallId: "scry-sol",
          board: "main",
        },
      ],
    },
  }
  const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
  const boltEntry = addCollectionCard({
    game: "mtg",
    cardId: "ora-bolt",
    printingId: "scry-bolt",
    name: "Lightning Bolt",
    setCode: "fdn",
    collectorNumber: "100",
    quantity: 2,
  })
  buildDeck({ deckKey: mockStored.localId, name: "Offline Commander", game: "mtg" }, [
    { id: boltEntry.id, quantity: 2 },
  ])

  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-card-row-main:scry-sol"))
  fireEvent.press(view.getByTestId("card-focus-increment"))
  fireEvent.press(view.getByTestId("card-focus-close"))
  expect(view.getByTestId("deck-draft-bar")).toBeTruthy()

  fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  const sheet = within(view.getByTestId("deck-move-selected-sheet"))

  const targetDeckRow = sheet.getByTestId("deck-action-deck-local-local-target")
  const targetPlaceRow = sheet.getByTestId(`deck-action-place-${binder.id}`)
  expect(targetDeckRow.props.accessibilityState?.disabled).toBe(true)
  expect(targetPlaceRow.props.accessibilityState?.disabled).toBe(true)
  expect(sheet.getAllByText("Save or discard your card changes first.").length).toBeGreaterThan(0)

  fireEvent.press(targetDeckRow)
  fireEvent.press(targetPlaceRow)
  expect(mockOtherLocal?.deck.cards).toEqual([])
  expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([])

  fireEvent.press(sheet.getByTestId("deck-action-section-sideboard"))
  expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Sideboard")
  expect(view.getByTestId("deck-card-row-sideboard:scry-bolt")).toBeTruthy()
})

test("persists device transfer recovery across remount and subtracts only moved quantities after a concurrent increase", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
        {
          name: "Sol Ring",
          quantity: 1,
          oracleId: "ora-sol",
          scryfallId: "scry-sol",
          board: "main",
        },
      ],
    },
    updatedAt: 100,
  }
  mockConvex.query = mockConvexQuery
  mockConvex.mutation = mockConvexMutation
  mockConvexQuery.mockImplementation(async (_ref, args) => {
    if (args && "deckId" in args) {
      return {
        deck: {
          _id: "deck-cloud-1",
          deckKey: "key-cloud-1",
          name: "Cloud Deck",
          game: "mtg",
          format: "modern",
        },
        version: { _id: "v-cloud-1", versionNumber: 1, syncRevision: 2 },
        cards: [],
      }
    }
    return {
      decks: [
        {
          _id: "deck-cloud-1",
          deckKey: "key-cloud-1",
          name: "Cloud Deck",
          format: "modern",
          game: "mtg",
          updatedAt: 50,
        },
      ],
    }
  })
  mockConvexMutation
    .mockImplementationOnce(async () => {
      mockCurrent = {
        ...mockCurrent!,
        deck: {
          ...mockCurrent!.deck,
          cards: [
            { name: "Lightning Bolt", quantity: 3, scryfallId: "scry-bolt", board: "main" },
            { name: "Sol Ring", quantity: 1, scryfallId: "scry-sol", board: "main" },
          ],
        },
        updatedAt: 200,
      }
      return {
        deckId: "deck-cloud-1",
        versionId: "v-cloud-1",
        revision: 3,
        versionNumber: 1,
        name: "Main",
        note: "",
        fingerprint: "fp",
        cardCount: 1,
        cardQuantity: 2,
        deleted: false,
        updatedAt: 1,
      }
    })
    .mockResolvedValueOnce({
      status: "conflict",
      version: {
        deckId: "deck-cloud-1",
        versionId: "v-cloud-1",
        revision: 4,
        versionNumber: 1,
        name: "Main",
        note: "",
        fingerprint: "fp",
        cardCount: 1,
        cardQuantity: 3,
        deleted: false,
        updatedAt: 2,
      },
    })

  const view = renderSignedIn()
  fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
  await waitFor(() => expect(mockConvexQuery).toHaveBeenCalled())
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      "deck-action-deck-synced-deck-cloud-1",
    ),
  )

  await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toMatchObject({
    stage: "source_removal",
    targetName: "Cloud Deck",
  })
  view.unmount()

  const reopened = renderSignedIn()
  expect(reopened.getByTestId("deck-transfer-recovery")).toHaveTextContent(
    "Moved to Cloud Deck, but couldn’t finish removing them from this deck.",
  )
  fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

  await waitFor(() =>
    expect(reopened.getByTestId("deck-moved-notice")).toHaveTextContent(
      "Moved 2 cards to Cloud Deck",
    ),
  )
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toBeUndefined()
  expect(mockCurrent?.deck.cards).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    expect.objectContaining({ name: "Sol Ring", quantity: 1 }),
  ])
})

test("surfaces a persisted physical-copy retry notice on device screen when built-to-built copy move fails", async () => {
  mockOtherLocal = {
    ...mockStored,
    localId: "local-built-target",
    deckKey: "deck-key-built-target",
    deck: { name: "Jeskai", game: "mtg", format: "modern", cards: [] },
    updatedAt: 20,
  }
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
      ],
    },
  }
  const boltEntry = addCollectionCard({
    game: "mtg",
    cardId: "ora-bolt",
    printingId: "scry-bolt",
    name: "Lightning Bolt",
    setCode: "fdn",
    collectorNumber: "100",
    quantity: 2,
  })
  buildDeck({ deckKey: mockStored.localId, name: "Offline Commander", game: "mtg" }, [
    { id: boltEntry.id, quantity: 2 },
  ])
  buildDeck({ deckKey: "deck-key-built-target", name: "Jeskai", game: "mtg" }, [])

  const physicalSpy = jest
    .spyOn(deckOwnership, "moveDeckCardsFromPlace")
    .mockImplementationOnce(() => {
      throw new Error("SQLite busy")
    })

  const view = renderScreen()
  fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      "deck-action-deck-local-local-built-target",
    ),
  )

  await waitFor(() =>
    expect(view.getByTestId("deck-transfer-physical-recovery")).toHaveTextContent(
      "Moved cards to Jeskai, but their physical copies are still in this deck.",
    ),
  )
  expect(view.queryByTestId("deck-moved-notice")).toBeNull()
  expect(view.getByTestId("deck-transfer-retry")).toHaveTextContent("Move copies")
  physicalSpy.mockRestore()
  view.unmount()

  const reopened = renderScreen()
  expect(reopened.getByTestId("deck-transfer-physical-recovery")).toBeTruthy()
  fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

  await waitFor(() =>
    expect(reopened.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Jeskai"),
  )
  expect(reopened.queryByTestId("deck-transfer-physical-recovery")).toBeNull()
  expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-built-target" })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
  expect(listCollectionEntries({ game: "mtg", binderId: mockStored.localId })).toEqual([])
})

test("aborts device transfer before touching any destination when journal persistence returns false", async () => {
  mockOtherLocal = {
    ...mockStored,
    localId: "local-s1a-target",
    deckKey: "deck-key-s1a-target",
    deck: { name: "Jeskai", game: "mtg", format: "modern", cards: [] },
    updatedAt: 20,
  }
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
      ],
    },
  }
  const saveSpy = jest.spyOn(storageUtils, "save").mockReturnValue(false)

  const view = renderScreen()
  fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      "deck-action-deck-local-local-s1a-target",
    ),
  )

  await waitFor(() =>
    expect(view.getByTestId("guest-deck-error")).toHaveTextContent("Couldn’t move those cards."),
  )
  expect(mockOtherLocal?.deck.cards).toEqual([])
  expect(mockCurrent?.deck.cards).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
  saveSpy.mockRestore()
})

test("advances interrupted local and place destination stages to source removal when local receipts already exist", async () => {
  const boltCard = {
    name: "Lightning Bolt",
    quantity: 2,
    oracleId: "ora-bolt",
    scryfallId: "scry-bolt",
    board: "main" as const,
  }
  mockOtherLocal = {
    ...mockStored,
    localId: "local-s1b-target",
    deckKey: "deck-key-s1b-target",
    deck: { name: "Jeskai", game: "mtg", format: "modern", cards: [boltCard] },
    appliedTransferOps: ["op-dest-local-done"],
    updatedAt: 20,
  }
  mockCurrent = {
    ...mockStored,
    deck: { ...mockStored.deck, cards: [boltCard] },
  }
  savePersistedTransfer(localTransferKey(mockStored.localId), {
    schemaVersion: 1,
    kind: "deck",
    stage: "destination",
    sourceVersionId: "1",
    sourceOperationId: "op-src-local-1",
    destinationOperationId: "op-dest-local-done",
    targetKind: "local",
    targetId: "local-s1b-target",
    targetDeckKey: "deck-key-s1b-target",
    targetName: "Jeskai",
    deltas: [{ key: "main:scry-bolt", quantity: 2 }],
    movingCards: [boltCard],
    count: 2,
    createdAt: 100,
  })

  const localView = renderScreen()
  expect(localView.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish move")
  fireEvent.press(localView.getByTestId("deck-transfer-retry"))

  await waitFor(() =>
    expect(localView.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Jeskai"),
  )
  expect(mockOtherLocal?.deck.cards).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
  expect(mockCurrent?.deck.cards).toEqual([])
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toBeUndefined()
  localView.unmount()

  const binder = createBinder({ kind: "binder", name: "Trade Binder", game: "mtg" })
  const boltEntry = addCollectionCard({
    game: "mtg",
    cardId: "ora-bolt",
    printingId: "scry-bolt",
    name: "Lightning Bolt",
    setCode: "fdn",
    collectorNumber: "100",
    quantity: 2,
  })
  buildDeck({ deckKey: mockStored.localId, name: "Offline Commander", game: "mtg" }, [
    { id: boltEntry.id, quantity: 2 },
  ])
  collectionStore.moveCollectionCopies(
    [{ id: boltEntry.id, quantity: 2 }],
    binder.id,
    100,
    "op-dest-place-done",
  )
  mockCurrent = {
    ...mockStored,
    deck: { ...mockStored.deck, cards: [boltCard] },
  }
  savePersistedTransfer(localTransferKey(mockStored.localId), {
    schemaVersion: 1,
    kind: "place",
    stage: "destination",
    sourceVersionId: "1",
    sourceOperationId: "op-src-place-1",
    destinationOperationId: "op-dest-place-done",
    targetKind: "place",
    targetId: binder.id,
    targetName: "Trade Binder",
    deltas: [{ key: "main:scry-bolt", quantity: 2 }],
    movingCards: [boltCard],
    count: 2,
    createdAt: 200,
  })

  const placeView = renderScreen()
  fireEvent.press(placeView.getByTestId("deck-transfer-retry"))
  await waitFor(() =>
    expect(placeView.getByTestId("deck-moved-notice")).toHaveTextContent(
      "Moved 2 cards to Trade Binder",
    ),
  )
  expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
  expect(mockCurrent?.deck.cards).toEqual([])
})

test("skips re-subtracting device source cards on retry when sourceOperationId is already recorded in appliedTransferOps", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
      ],
    },
    appliedTransferOps: ["op-src-already-done"],
  }
  savePersistedTransfer(localTransferKey(mockStored.localId), {
    schemaVersion: 1,
    kind: "deck",
    stage: "source_removal",
    sourceVersionId: "1",
    sourceOperationId: "op-src-already-done",
    destinationOperationId: "op-dest-already-done",
    targetKind: "local",
    targetId: "local-any",
    targetName: "Jeskai",
    deltas: [{ key: "main:scry-bolt", quantity: 2 }],
    movingCards: [
      {
        name: "Lightning Bolt",
        quantity: 2,
        oracleId: "ora-bolt",
        scryfallId: "scry-bolt",
        board: "main",
      },
    ],
    count: 2,
    createdAt: 100,
  })

  const view = renderScreen()
  fireEvent.press(view.getByTestId("deck-transfer-retry"))

  await waitFor(() =>
    expect(view.getByTestId("deck-moved-notice")).toHaveTextContent("Moved 2 cards to Jeskai"),
  )
  expect(mockCurrent?.deck.cards).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toBeUndefined()
})

test("keeps synced rollback in rolling_back across remount on lost rollback ack and replays rollback without touching local source", async () => {
  mockCurrent = {
    ...mockStored,
    deck: {
      ...mockStored.deck,
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          oracleId: "ora-bolt",
          scryfallId: "scry-bolt",
          board: "main",
        },
      ],
    },
    updatedAt: 100,
  }
  mockConvex.query = mockConvexQuery
  mockConvex.mutation = mockConvexMutation
  mockConvexQuery.mockImplementation(async (_ref, args) => {
    if (args && "deckId" in args) {
      return {
        deck: {
          _id: "deck-cloud-1",
          deckKey: "key-cloud-1",
          name: "Cloud Deck",
          game: "mtg",
          format: "modern",
        },
        version: { _id: "v-cloud-1", versionNumber: 1, syncRevision: 2 },
        cards: [],
      }
    }
    return {
      decks: [
        {
          _id: "deck-cloud-1",
          deckKey: "key-cloud-1",
          name: "Cloud Deck",
          format: "modern",
          game: "mtg",
          updatedAt: 50,
        },
      ],
    }
  })
  let firstRollbackOpId: string | undefined
  mockConvexMutation
    .mockImplementationOnce(async () => {
      mockSourceSaveFailure = true
      return {
        deckId: "deck-cloud-1",
        versionId: "v-cloud-1",
        revision: 3,
        versionNumber: 1,
        name: "Main",
        note: "",
        fingerprint: "fp",
        cardCount: 1,
        cardQuantity: 2,
        deleted: false,
        updatedAt: 1,
      }
    })
    .mockImplementationOnce(async (_ref, args) => {
      firstRollbackOpId = args.operationId
      throw new Error("Rollback ack lost")
    })

  const view = renderSignedIn()
  fireEvent(view.getByTestId("deck-card-row-main:scry-bolt"), "longPress")
  await waitFor(() => expect(mockConvexQuery).toHaveBeenCalled())
  fireEvent.press(view.getByTestId("deck-selection-move-to"))
  fireEvent.press(
    within(view.getByTestId("deck-move-selected-sheet")).getByTestId(
      "deck-action-deck-synced-deck-cloud-1",
    ),
  )

  await waitFor(() => expect(view.getByTestId("deck-transfer-retry")).toBeTruthy())
  expect(firstRollbackOpId).toBeTruthy()
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toMatchObject({
    stage: "rolling_back",
    rollbackOperationId: firstRollbackOpId,
  })
  mockSourceSaveFailure = false
  view.unmount()

  let retryRollbackOpId: string | undefined
  mockConvexMutation.mockImplementationOnce(async (_ref, args) => {
    retryRollbackOpId = args.operationId
    return {
      deckId: "deck-cloud-1",
      versionId: "v-cloud-1",
      revision: 4,
      versionNumber: 1,
      name: "Main",
      note: "",
      fingerprint: "fp",
      cardCount: 0,
      cardQuantity: 0,
      deleted: false,
      updatedAt: 2,
    }
  })

  const reopened = renderSignedIn()
  expect(reopened.getByTestId("deck-transfer-retry")).toHaveTextContent("Finish move")
  fireEvent.press(reopened.getByTestId("deck-transfer-retry"))

  await waitFor(() => expect(retryRollbackOpId).toBe(firstRollbackOpId))
  expect(loadPersistedTransfer(localTransferKey(mockStored.localId))).toBeUndefined()
  expect(reopened.queryByTestId("deck-transfer-recovery")).toBeNull()
  expect(mockCurrent?.deck.cards).toEqual([
    expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
  ])
})
