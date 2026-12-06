import { fireEvent, render, waitFor } from "@testing-library/react-native"

import type { CloudAccess } from "@/features/auth/CloudScreen"
import { ThemeProvider } from "@/theme/context"
import { clear } from "@/utils/storage"

import { clearGuestDecks, loadGuestDecks, saveGuestDeck } from "./guestDeck"
import { DeckSyncFooter } from "./LocalDeckSyncHeader"

const mockImportGuest = jest.fn()
const mockPresentPaywall = jest.fn()
let mockCapacity:
  { used: number; limit: number; premium: boolean; canCreate: boolean } | undefined = {
  used: 1,
  limit: 2,
  premium: false,
  canCreate: true,
}

jest.mock("../../../convex/_generated/api", () => ({
  api: { decks: { capacity: "capacity", importGuest: "importGuest" } },
}))
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: jest.fn() }),
  useQuery: () => mockCapacity,
  useMutation: (reference: string) => (reference === "importGuest" ? mockImportGuest : jest.fn()),
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  useRevenueCat: () => ({ configured: true, isLoading: false, presentPaywall: mockPresentPaywall }),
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
    mockCapacity = { used: 1, limit: 2, premium: false, canCreate: true }
  })

  it("renders at once with the sync action waiting on capacity", () => {
    mockCapacity = undefined
    saveGuestDeck({ name: "Elves", format: "commander", cards: [] })
    const view = renderFooter()
    expect(view.getByTestId("local-deck-sync-choose")).toBeDisabled()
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

  it("opens the picker and syncs only as many decks as the account has free", async () => {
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
    expect(mockPresentPaywall).toHaveBeenCalled()
    fireEvent.press(view.getByTestId("local-deck-sync-confirm"))

    await waitFor(() => expect(loadGuestDecks()).toEqual([second]))
    expect(mockImportGuest).toHaveBeenCalledTimes(1)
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
