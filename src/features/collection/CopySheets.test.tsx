import { useState } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { CardFocusDialog } from "@/components/CardFocusDialog"
import { saveCardDetails } from "@/features/decks/cardDetailsCache"
import { catalogDb } from "@/storage/catalogDb"
import { ThemeProvider } from "@/theme/context"

import { CopySheets, type OpenCopy } from "./CopySheets"

const mockAction = jest.fn().mockResolvedValue([])
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockAction }),
  useAction: () => mockAction,
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}))

const mockCatalogSync = jest.fn((_game: string, _enabled?: boolean) => ({
  version: 1,
  syncing: false,
}))
jest.mock("./catalogSync", () => ({
  useCatalogSync: (game: string, enabled?: boolean) => mockCatalogSync(game, enabled),
}))

const printing = (printingId: string, setCode: string, finishes: string[]) => ({
  game: "pokemon",
  printingId,
  cardId: printingId,
  name: "Snorlax",
  nameNormalized: "snorlax",
  setCode,
  collectorNumber: "10",
  finishes,
})

const copy = {
  game: "pokemon",
  name: "Snorlax",
  cardId: "df-10",
  printingId: "df-10",
  setCode: "df",
  collectorNumber: "10",
  finish: "foil",
  condition: "LP",
  quantity: 1,
}

function renderCopy(overrides: Partial<typeof copy> & { printingUnconfirmed?: boolean } = {}) {
  const onSave = jest.fn()
  function Harness() {
    const [open, setOpen] = useState<OpenCopy<typeof copy> | undefined>({
      copy: { ...copy, ...overrides },
      sheet: "card",
    })
    return <CopySheets open={open} onOpen={setOpen} onSave={onSave} />
  }
  render(
    <ThemeProvider initialContext="dark">
      <Harness />
    </ThemeProvider>,
  )
  return onSave
}

describe("CopySheets", () => {
  beforeEach(() => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "pokemon",
      [printing("df-10", "df", ["foil"]), printing("b2-30", "b2", ["nonfoil"])],
      "v1",
    )
  })

  it("previews another printing without changing the copy until the player uses it", () => {
    const onSave = renderCopy()
    expect(screen.getByLabelText(/^DF.*Foil.*LP/)).toBeTruthy()
    expect(screen.queryByTestId("card-focus-use-printing")).toBeNull()

    fireEvent.press(screen.getByTestId("card-focus-printing-next"))
    expect(screen.getByLabelText(/^B2.*Nonfoil.*LP/)).toBeTruthy()
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.press(screen.getByTestId("card-focus-use-printing"))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ printingId: "df-10" }),
      expect.objectContaining({
        printing: expect.objectContaining({ printingId: "b2-30" }),
        finish: "nonfoil",
        condition: "LP",
      }),
    )
  })

  it("offers a guessed printing so the player can confirm it", () => {
    renderCopy({ printingUnconfirmed: true })
    expect(screen.getByTestId("card-focus-use-printing")).toBeTruthy()
  })

  it("opens the printing list from the details under the image", async () => {
    renderCopy()
    await act(async () => fireEvent.press(screen.getByTestId("card-focus-printing-bar")))
    expect(await screen.findByTestId("printing-picker-confirm")).toBeTruthy()
  })

  it("shows a Magic copy the details of its own printing, not another with the same card", async () => {
    saveCardDetails({
      "mtg:delver:": { typeLine: "Other printing" },
      "delver-isd": { typeLine: "Own printing" },
    })
    renderCopy({ game: "mtg", name: "Delver", cardId: "delver", printingId: "delver-isd" })
    expect(await screen.findByText("Own printing")).toBeTruthy()
    expect(screen.queryByText("Other printing")).toBeNull()
  })
})

it("opens a deck card without starting a catalog download", () => {
  mockCatalogSync.mockClear()
  render(
    <ThemeProvider initialContext="dark">
      <CardFocusDialog
        card={{ ...copy, boardLabel: "Main deck" }}
        visible
        onChangePrinting={jest.fn()}
        onClose={jest.fn()}
        onDismissed={jest.fn()}
      />
    </ThemeProvider>,
  )
  expect(mockCatalogSync).toHaveBeenCalledWith("pokemon", false)
  expect(mockCatalogSync).not.toHaveBeenCalledWith("pokemon", true)
})
