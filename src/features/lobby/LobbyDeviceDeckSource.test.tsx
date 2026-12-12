import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { LobbySeatList } from "@/features/connected/LobbySeatList"
import type { LocalDeckSyncResult } from "@/features/decks/localDeckSync"
import { ThemeProvider } from "@/theme/context"

import { LobbyDeviceDeckSource } from "./LobbyDeviceDeckSource"

const mockSync = jest.fn<Promise<LocalDeckSyncResult>, [string]>()
const mockQuery = jest.fn()

jest.mock("@clerk/expo", () => ({ useUser: () => ({ user: { id: "owner" } }) }))
const mockEntitlements: { value?: { deckVersions: boolean }; error?: Error } = {}
const mockUseQuery = jest.fn((..._args: unknown[]) => {
  if (mockEntitlements.error) throw mockEntitlements.error
  return mockEntitlements.value
})
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: mockQuery }),
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: { decks: { detail: "decks.detail" }, entitlements: { current: "entitlements.current" } },
}))
jest.mock("@/features/decks/localDeckSync", () => ({
  ...jest.requireActual("@/features/decks/localDeckSync"),
  useLocalDeckSync: () => ({ sync: mockSync }),
}))
const angels = {
  localId: "local-angels",
  deck: {
    name: "Calling All Angels",
    game: "mtg",
    format: "commander",
    cards: [{ quantity: 1 }, { quantity: 98 }],
  },
}
let mockGuestDecks: Array<typeof angels & { versions?: readonly { number: number }[] }> = [angels]
jest.mock("@/features/decks/guestDeck", () => ({ useGuestDecks: () => mockGuestDecks }))

function renderSeat({
  online = true,
  canCreate = true,
  onUse = jest.fn().mockResolvedValue(undefined),
} = {}) {
  render(
    <ThemeProvider initialContext="dark">
      <LobbyDeviceDeckSource online={online} capacity={{ canCreate }} onUse={onUse}>
        {(deviceDecks) => (
          <LobbySeatList
            seats={[{ seat: 1, displayName: "Ada", color: "#7C3AED", controlledByMe: true }]}
            openSeats={0}
            system="mtg"
            format="commander"
            deckState={{ status: "ready", value: [] }}
            deviceDecks={deviceDecks}
            versionLabel={() => "Current"}
            onSelectVersion={jest.fn()}
            onManageDecks={jest.fn()}
          />
        )}
      </LobbyDeviceDeckSource>
    </ThemeProvider>,
  )
  return { onUse }
}

beforeEach(() => {
  mockGuestDecks = [angels]
  mockEntitlements.value = undefined
  mockEntitlements.error = undefined
  mockUseQuery.mockClear()
  mockSync.mockReset()
  mockQuery.mockReset()
})

it("syncs a device deck and picks its version for the seat in one step", async () => {
  mockSync.mockResolvedValue({ status: "synced", deckId: "deck-1" as never })
  mockQuery.mockResolvedValue({ version: { _id: "version-1" } })
  const { onUse } = renderSeat()
  expect(screen.getByText("99 cards")).toBeTruthy()
  await act(async () => fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-angels")))
  expect(mockSync).toHaveBeenCalledWith("local-angels")
  expect(mockQuery).toHaveBeenCalledWith("decks.detail", { deckId: "deck-1" })
  expect(onUse).toHaveBeenCalledWith(1, "version-1")
})

it("says why a deck can't sync when offline or when the account is full", () => {
  renderSeat({ online: false })
  expect(screen.getByText("Reconnect to continue.")).toBeTruthy()
  expect(screen.getByTestId("seat-1-sync-and-use-local-angels")).toBeDisabled()
  screen.unmount()
  renderSeat({ canCreate: false })
  expect(screen.getByText("Account full.")).toBeTruthy()
  expect(screen.getByText("Free a slot")).toBeTruthy()
})

it("says a deck is over the account's version limit before the tap", () => {
  mockEntitlements.value = { deckVersions: false }
  mockGuestDecks = [{ ...angels, versions: [{ number: 1 }, { number: 2 }, { number: 3 }] }]
  renderSeat()
  expect(
    screen.getByText("This deck has 3 versions. Free accounts keep 2. Delete 1 to sync."),
  ).toBeTruthy()
  expect(screen.getByTestId("seat-1-sync-and-use-local-angels")).toBeDisabled()
  fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-angels"))
  expect(mockSync).not.toHaveBeenCalled()
})

it("keeps rendering when entitlements fail before the account profile is ready", () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {})
  mockEntitlements.error = new Error("Unauthorized")
  mockGuestDecks = [{ ...angels, versions: [{ number: 1 }, { number: 2 }, { number: 3 }] }]
  renderSeat()
  expect(screen.getByText("Calling All Angels")).toBeTruthy()
  expect(screen.getByTestId("seat-1-sync-and-use-local-angels")).toBeEnabled()
  spy.mockRestore()
})

it("skips the entitlement subscription when no local deck has versions", () => {
  mockGuestDecks = [angels]
  renderSeat()
  expect(mockUseQuery).not.toHaveBeenCalled()
})

it("keeps the counts when the server refuses a version limit", async () => {
  mockSync.mockResolvedValue({
    status: "version_limit",
    versions: 3,
    limit: 2,
    premium: false,
  })
  renderSeat()
  await act(async () => fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-angels")))
  expect(
    screen.getByText("This deck has 3 versions. Free accounts keep 2. Delete 1 to sync."),
  ).toBeTruthy()
  expect(screen.getByText("Calling All Angels")).toBeTruthy()
})

it("keeps the row and shows the reason when the server refuses at the limit", async () => {
  mockSync.mockResolvedValue({ status: "limit_reached" })
  const { onUse } = renderSeat()
  await act(async () => fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-angels")))
  expect(screen.getByText("Account full.")).toBeTruthy()
  expect(screen.getByText("Calling All Angels")).toBeTruthy()
  expect(onUse).not.toHaveBeenCalled()
})

it("drops an earlier failure once another deck starts to sync", async () => {
  mockGuestDecks = [
    angels,
    {
      localId: "local-burn",
      deck: { name: "Burn", game: "mtg", format: "commander", cards: [{ quantity: 60 }] },
    },
  ]
  mockSync.mockResolvedValueOnce({ status: "limit_reached" })
  mockSync.mockReturnValueOnce(new Promise(() => {}))
  renderSeat()
  await act(async () => fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-angels")))
  expect(screen.getByText("Account full.")).toBeTruthy()
  await act(async () => fireEvent.press(screen.getByTestId("seat-1-sync-and-use-local-burn")))
  expect(screen.queryByText("Account full.")).toBeNull()
  expect(screen.getByText("Syncing…")).toBeTruthy()
})
