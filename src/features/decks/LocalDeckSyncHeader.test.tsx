import { StyleSheet } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { DialogCard } from "@/components/DialogCard"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { colors } from "@/theme/colors"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { clearGuestDecks, loadGuestDecks, saveGuestDeck } from "./guestDeck"
import { DeckSyncFooter } from "./LocalDeckSyncHeader"

const mockImportGuest = jest.fn()
const mockPresentPaywall = jest.fn(async (_options?: { showsErrorInline?: boolean }) => "cancelled")
let mockBillingError: string | undefined
let mockConnection = { isWebSocketConnected: true }
let mockCapacity:
  { used: number; limit: number; premium: boolean; canCreate: boolean } | undefined = {
  used: 1,
  limit: 2,
  premium: false,
  canCreate: true,
}

jest.mock("../../../convex/_generated/api", () => ({
  api: { decks: { capacity: "capacity", importGuest: "importGuest", listMine: "listMine" } },
}))
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: jest.fn() }),
  useQuery: (reference: string) => (reference === "listMine" ? { decks: [] } : mockCapacity),
  useMutation: (reference: string) => (reference === "importGuest" ? mockImportGuest : jest.fn()),
  useConvexConnectionState: () => mockConnection,
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  useRevenueCat: () => ({
    configured: true,
    isLoading: false,
    error: mockBillingError,
    presentPaywall: mockPresentPaywall,
  }),
}))

const access: CloudAccess = {
  ready: true,
  loading: false,
  signedIn: true,
  ownerId: "owner",
  request: jest.fn(),
}

function renderFooter(serverKeys?: ReadonlySet<string>) {
  return render(
    <ThemeProvider initialContext="light">
      <DeckSyncFooter access={access} serverKeys={serverKeys} />
    </ThemeProvider>,
  )
}

describe("deck sync footer", () => {
  beforeEach(() => {
    clear()
    clearGuestDecks()
    jest.clearAllMocks()
    mockBillingError = undefined
    mockConnection = { isWebSocketConnected: true }
    mockCapacity = { used: 1, limit: 2, premium: false, canCreate: true }
  })

  it("renders at once with the sync action waiting on capacity", () => {
    mockCapacity = undefined
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const view = renderFooter()
    expect(view.getByTestId("local-deck-sync-choose")).toBeDisabled()
  })

  it("disables sync and explains why while offline", () => {
    mockConnection = { isWebSocketConnected: false }
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const view = renderFooter()
    expect(view.getByTestId("local-deck-sync-choose")).toBeDisabled()
    expect(view.getByText("Reconnect to continue.")).toBeTruthy()
    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    expect(view.queryByTestId("local-deck-sync-picker")).toBeNull()
    expect(mockImportGuest).not.toHaveBeenCalled()
  })

  it("offers nothing for a deck that already has a copy in the account", () => {
    const deck = saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const view = renderFooter(new Set([deck.localId]))
    expect(view.queryByTestId("local-deck-sync-choose")).toBeNull()
  })

  it("ignores a deck the player moved off their account", () => {
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] }, { movedFromAccount: true })
    expect(renderFooter().queryByTestId("local-deck-sync-choose")).toBeNull()
  })

  it("opens the picker, dismisses before presenting the iOS paywall, and syncs up to free slots", async () => {
    const first = saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const second = saveGuestDeck({ name: "Goblins", format: "commander", cards: [] })
    mockImportGuest.mockResolvedValue({
      status: "imported",
      deckId: "deck-1",
      localUpdatedAt: first.updatedAt,
    })
    const view = renderFooter()
    expect(mockImportGuest).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    fireEvent.press(view.getByTestId(`local-deck-sync-choice-${first.localId}`))
    expect(view.getByTestId(`local-deck-sync-choice-${second.localId}`)).toBeDisabled()

    fireEvent.press(view.getByTestId("local-deck-sync-pro"))
    expect(mockPresentPaywall).not.toHaveBeenCalled()
    await act(async () => view.UNSAFE_getByType(DialogCard).props.onDismissed())
    expect(mockPresentPaywall).toHaveBeenCalledWith({ showsErrorInline: true })

    fireEvent.press(view.getByTestId("local-deck-sync-confirm"))

    await waitFor(() => expect(loadGuestDecks()).toEqual([second]))
    expect(mockImportGuest).toHaveBeenCalledTimes(1)
  })

  it("dismisses the picker before opening DeckLimitDialog on iOS when sync hits limit_reached", async () => {
    const first = saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    mockImportGuest.mockResolvedValue({ status: "limit_reached" })
    const view = renderFooter()

    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    fireEvent.press(view.getByTestId(`local-deck-sync-choice-${first.localId}`))
    fireEvent.press(view.getByTestId("local-deck-sync-confirm"))

    await waitFor(() =>
      expect(view.UNSAFE_getByType(DialogCard).props.onDismissed).toEqual(expect.any(Function)),
    )
    expect(view.queryByTestId("deck-limit-dialog")).toBeNull()

    await act(async () => view.UNSAFE_getByType(DialogCard).props.onDismissed())
    expect(view.getByTestId("deck-limit-dialog")).toBeTruthy()
    expect(view.queryByTestId("local-deck-sync-picker")).toBeNull()
  })

  it("keeps the picker open with full-account actions when slots fill elsewhere and preserves selection", async () => {
    const first = saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    saveGuestDeck({ name: "Goblins", format: "commander", cards: [] })
    const view = renderFooter()

    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    fireEvent.press(view.getByTestId(`local-deck-sync-choice-${first.localId}`))
    expect(view.getByTestId(`local-deck-sync-choice-${first.localId}`)).toBeChecked()

    mockCapacity = { used: 2, limit: 2, premium: false, canCreate: false }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={access} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("local-deck-sync-picker")).toBeTruthy()
    expect(view.getByText("Synced decks are full")).toBeTruthy()
    expect(view.getByText("No free deck slots. The deck stays on this device.")).toBeTruthy()
    expect(view.getByText("Free a slot")).toBeTruthy()

    mockCapacity = { used: 1, limit: 2, premium: false, canCreate: true }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={access} />
      </ThemeProvider>,
    )
    expect(view.getByTestId(`local-deck-sync-choice-${first.localId}`)).toBeChecked()

    mockCapacity = { used: 2, limit: 2, premium: false, canCreate: false }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={access} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByText("Cancel"))
    expect(view.queryByTestId("local-deck-sync-picker")).toBeNull()

    mockCapacity = { used: 1, limit: 2, premium: false, canCreate: true }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={access} />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("local-deck-sync-picker")).toBeNull()

    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    mockCapacity = { used: 2, limit: 2, premium: false, canCreate: false }
    view.rerender(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={access} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("local-deck-sync-confirm"))
    expect(view.queryByTestId("deck-limit-dialog")).toBeNull()
    await act(async () => view.UNSAFE_getByType(DialogCard).props.onDismissed())
    expect(view.getByTestId("deck-limit-dialog")).toBeTruthy()
  })

  it("shows the detailed version_limit message in error color in the picker", async () => {
    const first = saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    mockImportGuest.mockResolvedValue({
      status: "version_limit",
      capacity: { used: 3, limit: 2, premium: false, canCreate: false },
    })
    const view = renderFooter()

    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    fireEvent.press(view.getByTestId(`local-deck-sync-choice-${first.localId}`))
    fireEvent.press(view.getByTestId("local-deck-sync-confirm"))

    const alert = await view.findByText(
      "This deck has 3 versions. Free accounts keep 2. Delete 1 to sync.",
    )
    expect(StyleSheet.flatten(alert.props.style).color).toBe(colors.error)
  })

  it("asks to make room instead of syncing when synced decks are full", () => {
    mockCapacity = { used: 2, limit: 2, premium: false, canCreate: false }
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const view = renderFooter()
    fireEvent.press(view.getByTestId("local-deck-sync-choose"))
    expect(view.getByTestId("deck-limit-dialog")).toBeTruthy()
    expect(view.queryByTestId("local-deck-sync-picker")).toBeNull()
    expect(mockImportGuest).not.toHaveBeenCalled()
  })

  it("offers no sync without an account", () => {
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const signedOut = { ...access, ready: false, signedIn: false, ownerId: undefined }
    const view = render(
      <ThemeProvider initialContext="light">
        <DeckSyncFooter access={signedOut} />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("local-deck-sync-choose")).toBeNull()
  })
})
