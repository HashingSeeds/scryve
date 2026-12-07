import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { offerCollectionClaim } from "./collectionClaim"
import { currentCollectionClaim, type CollectionClaim } from "./collectionClaim"
import { CollectionClaimPrompt } from "./CollectionClaimPrompt"
import {
  addMigratedSyncKeys,
  pendingSyncRecords,
  readSyncState,
  writeSyncState,
} from "./collectionOutbox"
import {
  addCollectionCard,
  createBinder,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"

const solRing = {
  game: "mtg",
  cardId: "oracle-sol",
  printingId: "fdn-259",
  name: "Sol Ring",
  setCode: "FDN",
  collectorNumber: "259",
  quantity: 2,
}

describe("CollectionClaimPrompt", () => {
  beforeEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    localCardDb.clearAll()
  })

  afterEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
  })

  it("moves signed-out cards into the account when Add is chosen", () => {
    addCollectionCard(solRing)
    setCollectionScope("scope-a")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-a", decided)
    })

    fireEvent.press(screen.getByText("Add 2 cards"))

    expect(decided).toHaveBeenCalledTimes(1)
    expect(readSyncState("scope-a")).toBeUndefined()
    expect(pendingSyncRecords("scope-a", 10)).toEqual([])
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 2 },
    ])
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    expect(screen.queryByTestId("claim-cards-dialog")).toBeNull()
  })

  it("leaves signed-out cards in local storage when Keep on device is chosen", () => {
    addCollectionCard(solRing)
    setCollectionScope("scope-b")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-b", decided)
    })

    fireEvent.press(screen.getByTestId("claim-cards-keep"))

    expect(decided).toHaveBeenCalledTimes(1)
    expect(readSyncState("scope-b")).toBeUndefined()
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 2 },
    ])
  })

  it("asks again for cards added after Keep, and adopts only the undecided ones on Add", () => {
    addCollectionCard(solRing)
    setCollectionScope("scope-c")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-c", decided)
    })
    fireEvent.press(screen.getByTestId("claim-cards-keep"))
    act(() => {
      offerCollectionClaim("scope-c", decided)
    })
    expect(screen.queryByTestId("claim-cards-dialog")).toBeNull()

    act(() => {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
      addCollectionCard({ ...solRing, cardId: "oracle-bolt", name: "Lightning Bolt", quantity: 1 })
      setCollectionScope("scope-c")
    })
    act(() => {
      offerCollectionClaim("scope-c", decided)
    })
    fireEvent.press(screen.getByText("Add 1 card"))

    // why: the second offer proceeds immediately (nothing undecided), so decided fires there too.
    expect(decided).toHaveBeenCalledTimes(3)
    expect(readSyncState("scope-c")).toBeUndefined()
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Lightning Bolt", quantity: 1 },
    ])
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 2 },
    ])
  })

  it("does not prompt for rows the migration marked unattributable", () => {
    addCollectionCard(solRing)
    act(() => {
      addMigratedSyncKeys([`collectionEntry:${listCollectionEntries()[0].id}`])
    })
    setCollectionScope("scope-e")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-e", decided)
    })

    expect(decided).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("claim-cards-dialog")).toBeNull()
    expect(readSyncState("scope-e")).toBeUndefined()
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 2 },
    ])
  })

  it("moves only the offered version when another tab changed the stack, then asks again", () => {
    writeSyncState("scope-f", { cursor: 7, uploaded: true })
    addCollectionCard({ ...solRing, quantity: 2 })
    setCollectionScope("scope-f")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    let claim: CollectionClaim | undefined
    act(() => {
      offerCollectionClaim("scope-f", decided)
      claim = currentCollectionClaim()
    })

    // why: another web tab can merge a copy into the offered stack while the prompt is open; the offer said 2, not 3.
    act(() => {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
      addCollectionCard({ ...solRing, quantity: 1 })
      setCollectionScope("scope-f")
    })
    fireEvent.press(screen.getByText("Add 2 cards"))

    // why: the prompt refreshes so the changed stack still gets its own decision at its new size.
    expect(currentCollectionClaim()).toMatchObject({ cards: 3, scope: "scope-f" })
    expect(claim?.records).toHaveLength(1)
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 3 },
    ])
  })

  it("queues adopted cards without resetting the cursor when sync state already exists", () => {
    writeSyncState("scope-d", { cursor: 41, uploaded: true })
    addCollectionCard(solRing)
    setCollectionScope("scope-d")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-d", decided)
    })
    fireEvent.press(screen.getByText("Add 2 cards"))

    expect(decided).toHaveBeenCalledTimes(1)
    expect(readSyncState("scope-d")).toEqual({ cursor: 41, uploaded: true })
    const pending = pendingSyncRecords("scope-d", 10)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ name: "Sol Ring", quantity: 2 })
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
  })

  it("does not open an Add 0 cards prompt when only empty signed-out binders exist", () => {
    createBinder({ kind: "binder", name: "Empty trade binder", game: "mtg" })
    setCollectionScope("scope-empty")
    const decided = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <CollectionClaimPrompt />
      </ThemeProvider>,
    )
    act(() => {
      offerCollectionClaim("scope-empty", decided)
    })

    expect(decided).toHaveBeenCalledTimes(1)
    expect(currentCollectionClaim()).toBeUndefined()
    expect(screen.queryByTestId("claim-cards-dialog")).toBeNull()
    expect(readSyncState("scope-empty")).toBeUndefined()
  })
})
