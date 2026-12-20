import { useState, type ReactNode } from "react"
import { render } from "@testing-library/react-native"

import {
  MyDecksAccountSource,
  type AccountDeckSnapshot,
} from "@/features/decks/MyDecksAccountSource"

let mockSyncEnabled = true
let mockOnlineMine:
  | {
      ownerId: string
      decks: Array<{ _id: string; deckKey?: string; name: string; format: string; game?: string }>
    }
  | undefined
let mockSynced = {
  decks: [] as Array<{
    _id: string
    deckKey?: string
    name: string
    format: string
    game?: string
    updatedAt?: number
  }>,
  metadata: [] as Array<{ deckId: string; deckKey?: string; updatedAt?: number }>,
  loading: false,
}
let mockWrites = {
  metadata: [] as Array<{
    deckId: string
    name: string
    format: string
    deleted: boolean
    updatedAt: number
  }>,
}

let mockLeftoverIds = new Set<string>()

jest.mock("convex/react", () => ({
  useQuery: () => mockOnlineMine,
}))

jest.mock("@/features/async/ConvexQueryBoundary", () => ({
  ConvexQueryBoundary: ({ children }: { children: ReactNode }) => children,
}))

jest.mock("@/features/connected/useConnectedProfile", () => ({
  ConnectedProfileProvider: ({ children }: { children: ReactNode }) => children,
  useConnectedProfile: () => ({ status: "ready" }),
}))

jest.mock("@/features/decks/decksSync", () => ({
  isDeckSyncEnabled: () => mockSyncEnabled,
  useDeckSync: () => mockSynced,
}))

jest.mock("@/features/decks/decksSyncWrites", () => ({
  useDeckMetadataWrites: () => mockWrites,
}))

jest.mock("@/features/decks/localDeckSync", () => ({
  useLocalDeckLeftovers: () => ({
    localIds: new Set(mockLeftoverIds),
    error: false,
    retry: jest.fn(),
  }),
}))

describe("MyDecksAccountSource", () => {
  beforeEach(() => {
    mockSyncEnabled = true
    mockOnlineMine = undefined
    mockSynced = { decks: [], metadata: [], loading: false }
    mockWrites = { metadata: [] }
    mockLeftoverIds = new Set()
  })

  it("applies pending offline renames, hides pending deletes, and forwards reconciled leftover ids", () => {
    mockLeftoverIds = new Set(["local-reconciled"])
    mockSynced = {
      decks: [
        { _id: "d1", name: "Old Name", format: "commander", game: "mtg", updatedAt: 10 },
        { _id: "d2", name: "Deleted Offline", format: "standard", game: "mtg", updatedAt: 20 },
      ],
      metadata: [
        { deckId: "d1", deckKey: "key-1", updatedAt: 10 },
        { deckId: "d2", deckKey: "key-2", updatedAt: 20 },
      ],
      loading: false,
    }
    mockWrites = {
      metadata: [
        { deckId: "d1", name: "Renamed Offline", format: "modern", deleted: false, updatedAt: 99 },
        {
          deckId: "d2",
          name: "Deleted Offline",
          format: "standard",
          deleted: true,
          updatedAt: 100,
        },
      ],
    }

    const onChange = jest.fn<void, [AccountDeckSnapshot]>()
    render(<MyDecksAccountSource ownerId="owner-a" onChange={onChange} />)

    expect(onChange).toHaveBeenLastCalledWith({
      ownerId: "owner-a",
      hiddenLocalIds: new Set(["local-reconciled"]),
      decks: [
        expect.objectContaining({
          _id: "d1",
          deckKey: "key-1",
          name: "Renamed Offline",
          format: "modern",
          updatedAt: 99,
        }),
      ],
    })
  })

  it("drops online listMine results that belong to a different ownerId when sync is disabled", () => {
    mockSyncEnabled = false
    mockOnlineMine = {
      ownerId: "owner-a",
      decks: [{ _id: "d1", name: "Alice Deck", format: "commander", game: "mtg" }],
    }

    const onChange = jest.fn<void, [AccountDeckSnapshot]>()
    render(<MyDecksAccountSource ownerId="owner-b" onChange={onChange} />)

    expect(onChange).toHaveBeenLastCalledWith({
      ownerId: "owner-b",
      hiddenLocalIds: new Set(),
      decks: [],
    })
  })

  it("does not trigger a render loop when useLocalDeckLeftovers returns a fresh Set each render", () => {
    mockLeftoverIds = new Set(["local-1", "local-2"])
    let renders = 0
    function Parent() {
      renders += 1
      const [, setSnapshot] = useState<AccountDeckSnapshot>()
      return <MyDecksAccountSource ownerId="owner-a" onChange={setSnapshot} />
    }

    render(<Parent />)
    expect(renders).toBeLessThan(5)
  })
})
