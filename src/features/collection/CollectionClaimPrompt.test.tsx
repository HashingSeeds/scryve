import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import { offerCollectionClaim } from "./collectionClaim"
import { CollectionClaimPrompt } from "./CollectionClaimPrompt"
import { readSyncState } from "./collectionOutbox"
import {
  addCollectionCard,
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
    expect(readSyncState("scope-a")).toEqual({ cursor: 0, uploaded: false })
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
    expect(readSyncState("scope-b")).toEqual({ cursor: 0, uploaded: false })
    expect(listCollectionEntries({ game: "mtg" })).toEqual([])
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
      { name: "Sol Ring", quantity: 2 },
    ])
  })
})
