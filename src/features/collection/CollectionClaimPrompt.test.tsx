import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { offerCollectionClaim } from "./collectionClaim"
import { CollectionClaimPrompt } from "./CollectionClaimPrompt"
import { readSyncState } from "./collectionOutbox"
import { addCollectionCard } from "./collectionStore"

describe("CollectionClaimPrompt", () => {
  it("adds the device's cards to the account from the prompt", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "FDN",
      collectorNumber: "259",
      quantity: 2,
    })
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
    expect(screen.queryByTestId("claim-cards-dialog")).toBeNull()
  })
})
