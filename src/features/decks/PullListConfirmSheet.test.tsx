import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { LOCAL_COLLECTION_SCOPE, setCollectionScope } from "@/features/collection/collectionStore"
import {
  PullListConfirmSheet,
  type PullListImportOutcome,
} from "@/features/decks/PullListConfirmSheet"
import { localCardDb } from "@/storage/localDb"
import { ThemeProvider } from "@/theme/context"

import type { PullListItem } from "../../../convex/lib/pullLists"

jest.mock("expo-crypto", () => {
  let seq = 0
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` }
})

const boltOracle = "11111111-1111-1111-1111-111111111111"
const boltScryfall = "11111111-1111-1111-1111-111111111112"
const chainOracle = "33333333-3333-3333-3333-333333333331"
const chainScryfall = "33333333-3333-3333-3333-333333333332"
const brainstormOracle = "55555555-5555-5555-5555-555555555551"
const brainstormScryfall = "55555555-5555-5555-5555-555555555552"

const itemsWithDeckChanges: PullListItem[] = [
  {
    id: "req-bolt",
    name: "Lightning Bolt",
    cardId: boltOracle,
    printingId: boltScryfall,
    quantity: 1,
    pulled: 1,
    pulledCopies: [
      {
        copyId: "copy-swap",
        name: "Chain Lightning",
        cardId: chainOracle,
        printingId: chainScryfall,
        replacement: true,
      },
    ],
  },
  {
    id: "off-brainstorm",
    name: "Brainstorm",
    cardId: brainstormOracle,
    printingId: brainstormScryfall,
    quantity: 1,
    pulled: 1,
    offered: true,
    pulledCopies: [
      {
        copyId: "copy-add",
        name: "Brainstorm",
        cardId: brainstormOracle,
        printingId: brainstormScryfall,
      },
    ],
  },
]

describe("PullListConfirmSheet deck list update option", () => {
  beforeEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    localCardDb.clearAll()
  })

  it("hides the deck update checkbox without a sourceDeckKey or without swaps/additions", () => {
    const noSource = render(
      <ThemeProvider initialContext="dark">
        <PullListConfirmSheet
          visible
          token="token-no-source"
          title="Standalone"
          game="mtg"
          items={itemsWithDeckChanges}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(noSource.queryByTestId("pull-list-confirm-update-deck")).toBeNull()

    const normalOnly = render(
      <ThemeProvider initialContext="dark">
        <PullListConfirmSheet
          visible
          token="token-normal-only"
          title="Burn"
          game="mtg"
          sourceDeckKey="burn-key"
          items={[
            {
              id: "req-only",
              name: "Lightning Bolt",
              cardId: boltOracle,
              quantity: 1,
              pulled: 1,
            },
          ]}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(normalOnly.queryByTestId("pull-list-confirm-update-deck")).toBeNull()
  })

  it("defaults checked for source deck, unchecks for Unsorted, and applies deck updates on confirm", async () => {
    const applyCloudDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 2,
      skippedCount: 0,
    }))
    const onAdded = jest.fn<void, [PullListImportOutcome]>()
    const onClose = jest.fn()

    const view = render(
      <ThemeProvider initialContext="dark">
        <PullListConfirmSheet
          visible
          token="token-with-updates"
          title="Burn"
          game="mtg"
          sourceDeckKey="burn-key"
          items={itemsWithDeckChanges}
          applyCloudDeckUpdates={applyCloudDeckUpdates}
          onAdded={onAdded}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    const checkbox = view.getByTestId("pull-list-confirm-update-deck")
    expect(checkbox.props.accessibilityState).toEqual({ checked: true })

    fireEvent.press(view.getByTestId("pull-list-confirm-place-unsorted"))
    expect(view.getByTestId("pull-list-confirm-update-deck").props.accessibilityState).toEqual({
      checked: false,
    })

    fireEvent.press(view.getByTestId("pull-list-confirm-update-deck"))
    expect(view.getByTestId("pull-list-confirm-update-deck").props.accessibilityState).toEqual({
      checked: true,
    })

    await act(async () => {
      fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
    })

    await waitFor(() => {
      expect(applyCloudDeckUpdates).toHaveBeenCalledTimes(1)
    })
    expect(applyCloudDeckUpdates).toHaveBeenCalledWith({
      updates: [
        expect.objectContaining({
          kind: "swap",
          replace: { name: "Lightning Bolt", cardId: boltOracle, printingId: boltScryfall },
          withCard: expect.objectContaining({ name: "Chain Lightning", cardId: chainOracle }),
          quantity: 1,
        }),
        expect.objectContaining({
          kind: "add",
          card: expect.objectContaining({ name: "Brainstorm", cardId: brainstormOracle }),
          quantity: 1,
        }),
      ],
    })
    expect(onAdded).toHaveBeenCalledWith({
      importedCount: 2,
      deckUpdate: { status: "updated", appliedCount: 2, skippedCount: 0 },
    })
    expect(onClose).toHaveBeenCalled()
  })

  it("preserves the deck update choice when retrying a failed claim while the sheet stays open", async () => {
    let attempts = 0
    const claimImport = jest.fn(async (args: { operationId: string }) => {
      attempts += 1
      if (attempts === 1) throw new Error("network hiccup")
      return {
        operationId: args.operationId,
        granted: [
          { itemId: "req-bolt", quantity: 1 },
          { itemId: "off-brainstorm", quantity: 1 },
        ],
        imported: [
          { itemId: "req-bolt", quantity: 1 },
          { itemId: "off-brainstorm", quantity: 1 },
        ],
      }
    })
    const applyCloudDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 2,
      skippedCount: 0,
    }))
    const onAdded = jest.fn<void, [PullListImportOutcome]>()

    const view = render(
      <ThemeProvider initialContext="dark">
        <PullListConfirmSheet
          visible
          token="token-retry-claim"
          title="Burn"
          game="mtg"
          sourceDeckKey="burn-key"
          items={itemsWithDeckChanges}
          claimImport={claimImport}
          applyCloudDeckUpdates={applyCloudDeckUpdates}
          onAdded={onAdded}
          onClose={jest.fn()}
        />
      </ThemeProvider>,
    )

    await act(async () => {
      fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
    })
    await waitFor(() => {
      expect(view.getByTestId("pull-list-confirm-retry-claim")).toBeTruthy()
    })
    expect(applyCloudDeckUpdates).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.press(view.getByTestId("pull-list-confirm-retry-claim"))
    })
    await waitFor(() => {
      expect(applyCloudDeckUpdates).toHaveBeenCalledTimes(1)
    })
    expect(onAdded).toHaveBeenCalledWith({
      importedCount: 2,
      deckUpdate: { status: "updated", appliedCount: 2, skippedCount: 0 },
    })
  })

  it("still applies deck updates once when To buy reconciliation throws after commit", async () => {
    let reconcileCalls = 0
    const reconcileToBuy = jest.fn(() => {
      reconcileCalls += 1
      if (reconcileCalls === 1) throw new Error("to buy write failed")
    })
    const applyCloudDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 2,
      skippedCount: 0,
    }))
    const onAdded = jest.fn<void, [PullListImportOutcome]>()
    const onClose = jest.fn()

    const view = render(
      <ThemeProvider initialContext="dark">
        <PullListConfirmSheet
          visible
          token="token-to-buy-fail"
          title="Burn"
          game="mtg"
          sourceDeckKey="burn-key"
          items={itemsWithDeckChanges}
          reconcileToBuy={reconcileToBuy}
          applyCloudDeckUpdates={applyCloudDeckUpdates}
          onAdded={onAdded}
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    await act(async () => {
      fireEvent.press(view.getByTestId("pull-list-confirm-submit"))
    })
    await waitFor(() => {
      expect(view.getByTestId("pull-list-confirm-retry-to-buy")).toBeTruthy()
    })
    expect(applyCloudDeckUpdates).toHaveBeenCalledTimes(1)
    expect(onAdded).toHaveBeenCalledWith({
      importedCount: 2,
      deckUpdate: { status: "updated", appliedCount: 2, skippedCount: 0 },
    })
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.press(view.getByTestId("pull-list-confirm-retry-to-buy"))
    })
    expect(reconcileToBuy).toHaveBeenCalledTimes(2)
    expect(applyCloudDeckUpdates).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
