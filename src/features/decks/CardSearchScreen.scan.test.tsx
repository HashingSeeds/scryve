import { act, fireEvent, render } from "@testing-library/react-native"

import {
  buildDeck,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import type { CardScanner, ScannedCardAdd } from "./CardScanner"
import { CardSearchScreen } from "./CardSearchScreen"

const mockAction = jest.fn()
const mockClient = { action: mockAction, query: jest.fn() }
const mockConnection = { isWebSocketConnected: true }
jest.mock("convex/react", () => ({
  useConvex: () => mockClient,
  useAction: () => jest.fn(),
  useQuery: () => undefined,
  useConvexConnectionState: () => mockConnection,
}))
jest.mock("../../../modules/card-text-reader", () => ({ canReadCardText: true }))
let mockPrerelease = true
jest.mock("@/features/updates/appUpdate", () => ({ prereleaseBuild: () => mockPrerelease }))
type ScannerProps = Parameters<typeof CardScanner>[0]
let mockScanner: ScannerProps | undefined
const mockAddCards = (...args: Parameters<ScannerProps["addCards"]>) =>
  mockScanner!.addCards(...args)
jest.mock("./CardScanner", () => ({
  CardScanner: (props: ScannerProps) => {
    mockScanner = props
    return null
  },
}))

const solRing = { name: "Sol Ring", scryfallId: "ring", oracleId: "ring-oracle" }

function scanInto(onAdd: () => string | undefined) {
  mockAction.mockResolvedValue({ cards: [solRing], lookupFailed: false })
  const view = render(
    <ThemeProvider initialContext="dark">
      <CardSearchScreen game="mtg" format="commander" onAdd={onAdd} onClose={jest.fn()} />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("card-scan-button"))
}

test("production builds don't offer the scanner yet", () => {
  mockPrerelease = false
  try {
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen game="mtg" format="commander" onAdd={jest.fn()} onClose={jest.fn()} />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("card-scan-button")).toBeNull()
  } finally {
    mockPrerelease = true
  }
})

test("a scanned card the deck refused while offline is retried", async () => {
  mockConnection.isWebSocketConnected = false
  scanInto(() => "You're offline.")
  let results: ScannedCardAdd[] = []
  await act(async () => {
    results = await mockAddCards(["Sol Ring"])
  })
  expect(results).toEqual([{ error: "You're offline.", retryable: true }])
})

test("a scanned card the deck refused while online is not retried", async () => {
  mockConnection.isWebSocketConnected = true
  scanInto(() => "Too many copies.")
  let results: ScannedCardAdd[] = []
  await act(async () => {
    results = await mockAddCards(["Sol Ring"])
  })
  expect(results).toEqual([{ error: "Too many copies.", retryable: false }])
})

describe("scanning into a built deck", () => {
  const copy = (scanId: number) =>
    ({ scanId, finish: "nonfoil", condition: "NM", language: "en" }) as const
  const inDeck = () =>
    listCollectionEntries({ game: "mtg", binderId: "deck-1" }).reduce(
      (total, entry) => total + entry.quantity,
      0,
    )

  function scanIntoBuilt(deckCards: { name: string; quantity: number }[]) {
    localCardDb.clearAll()
    buildDeck({ deckKey: "deck-1", name: "Atraxa", game: "mtg" }, [])
    mockConnection.isWebSocketConnected = true
    mockAction.mockResolvedValue({ cards: [solRing], lookupFailed: false })
    const onAdd = jest.fn((_card: unknown): string | undefined => undefined)
    const onRemove = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <CardSearchScreen
          game="mtg"
          format="commander"
          deckKey="deck-1"
          deckCards={deckCards}
          onAdd={onAdd}
          onRemove={onRemove}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("card-scan-button"))
    return { onAdd, onRemove }
  }

  test("fills the list's open slot, then keeps an extra in the box, and Wrong card undoes both", async () => {
    const { onAdd, onRemove } = scanIntoBuilt([{ name: "Sol Ring", quantity: 1 }])
    let results: ScannedCardAdd[] = []
    await act(async () => {
      results = await mockAddCards(["Sol Ring", "Sol Ring"], [copy(0), copy(1)])
    })
    expect(results.map((result) => "slot" in result && result.slot)).toEqual([
      { kind: "slot", section: "main", nth: 1, of: 1 },
      { kind: "extra", section: undefined },
    ])
    expect(onAdd).not.toHaveBeenCalled()
    expect(inDeck()).toBe(2)

    onAdd.mockReturnValueOnce("You're offline.")
    expect(mockScanner!.deck!.moveExtra(1, "main")).toEqual({ error: "You're offline." })
    act(() => {
      expect(mockScanner!.deck!.moveExtra(1, "sideboard")).toEqual({
        kind: "extra",
        section: "sideboard",
      })
    })
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ section: "sideboard" }))

    act(() => mockScanner!.removeCard!("Sol Ring", 1))
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ section: "sideboard" }))
    act(() => mockScanner!.removeCard!("Sol Ring", 0))
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(inDeck()).toBe(0)
  })

  test("a deck with no cards yet adds each scan to its main deck", async () => {
    const { onAdd } = scanIntoBuilt([])
    await act(async () => {
      await mockAddCards(["Sol Ring"], [copy(0)])
    })
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ section: "main" }))
    expect(inDeck()).toBe(1)
  })

  test("discards an in-flight built-deck scan if the active collection scope changes", async () => {
    setCollectionScope("scope-a")
    try {
      const { onAdd } = scanIntoBuilt([{ name: "Sol Ring", quantity: 1 }])
      let finishLookup: ((value: unknown) => void) | undefined
      mockAction.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishLookup = resolve
          }),
      )
      const pending = mockAddCards(["Sol Ring"], [copy(0)])
      setCollectionScope("scope-b")
      await act(async () => {
        finishLookup?.({ cards: [solRing], lookupFailed: false })
        await pending
      })

      expect(onAdd).not.toHaveBeenCalled()
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])
      setCollectionScope("scope-a")
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    } finally {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
    }
  })
})
