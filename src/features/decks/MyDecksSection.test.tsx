import { render } from "@testing-library/react-native"

import { saveGuestDeck } from "@/features/decks/guestDeck"
import type { AccountDeckSnapshot } from "@/features/decks/MyDecksAccountSource"
import { MyDecksSection } from "@/features/decks/MyDecksSection"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

let mockSnapshots = new Map<string, AccountDeckSnapshot>()

jest.mock("@/features/decks/MyDecksAccountSource", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react")
  return {
    MyDecksAccountSource: ({
      ownerId,
      onChange,
    }: {
      ownerId: string
      onChange: (snapshot: AccountDeckSnapshot) => void
    }) => {
      const snapshot = mockSnapshots.get(ownerId)
      useEffect(() => {
        if (snapshot) onChange(snapshot)
      }, [onChange, snapshot])
      return null
    },
  }
})

function renderSection(props: { system?: "all" | "mtg"; ownerId?: string }) {
  return render(
    <ThemeProvider initialContext="dark">
      <MyDecksSection
        system={props.system ?? "all"}
        ownerId={props.ownerId}
        onSelect={jest.fn()}
        onAddDeck={jest.fn()}
      />
    </ThemeProvider>,
  )
}

describe("MyDecksSection", () => {
  beforeEach(() => {
    storage.clearAll()
    mockSnapshots = new Map()
  })

  it("keeps movedFromAccount and unreconciled device copies visible while hiding reconciled leftovers", () => {
    const moved = saveGuestDeck(
      {
        name: "Moved to Device",
        game: "mtg",
        format: "commander",
        cards: [{ name: "Sol Ring", quantity: 1 }],
      },
      { movedFromAccount: true },
    )
    const liveKey = "shared-key"
    const reconciled = saveGuestDeck(
      {
        name: "Still Synced Copy",
        game: "mtg",
        format: "commander",
        cards: [{ name: "Sol Ring", quantity: 1 }],
      },
      { deckKey: liveKey, movedFromAccount: true },
    )
    saveGuestDeck(
      {
        name: "Newer Device Edits",
        game: "mtg",
        format: "commander",
        cards: [{ name: "Sol Ring", quantity: 1 }],
      },
      { deckKey: liveKey },
    )
    mockSnapshots.set("owner-a", {
      ownerId: "owner-a",
      hiddenLocalIds: new Set([reconciled.localId]),
      decks: [
        {
          _id: "deck-live" as never,
          deckKey: liveKey,
          name: "Account Version",
          game: "mtg",
          format: "commander",
          cardQuantity: 100,
          updatedAt: 200,
        },
      ],
    })

    const view = renderSection({ ownerId: "owner-a" })
    expect(view.getByText("Moved to Device")).toBeTruthy()
    expect(view.getByText("Account Version")).toBeTruthy()
    expect(view.getByText("Newer Device Edits")).toBeTruthy()
    expect(view.queryByText("Still Synced Copy")).toBeNull()
    expect(moved.movedFromAccount).toBe(true)
  })

  it("does not leak the previous account's decks when switching ownerId", () => {
    mockSnapshots.set("owner-a", {
      ownerId: "owner-a",
      hiddenLocalIds: new Set(),
      decks: [
        {
          _id: "deck-a" as never,
          deckKey: "key-a",
          name: "Alice Secret Deck",
          game: "mtg",
          format: "commander",
          cardQuantity: 100,
          updatedAt: 200,
        },
      ],
    })

    const view = renderSection({ ownerId: "owner-a" })
    expect(view.getByText("Alice Secret Deck")).toBeTruthy()

    view.rerender(
      <ThemeProvider initialContext="dark">
        <MyDecksSection system="all" ownerId="owner-b" onSelect={jest.fn()} onAddDeck={jest.fn()} />
      </ThemeProvider>,
    )
    expect(view.queryByText("Alice Secret Deck")).toBeNull()
  })
})
