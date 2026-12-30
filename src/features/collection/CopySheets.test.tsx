import { useState } from "react"
import { AccessibilityInfo, StyleSheet } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"
import { State } from "react-native-gesture-handler"
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils"
import type { ReactTestInstance } from "react-test-renderer"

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

  it("turns to the next printing only on a flick or a long enough drag", async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false)
    renderCopy()
    await act(async () => {})
    const strip = screen.getByTestId("card-focus-printing-strip")
    fireEvent(strip, "layout", { nativeEvent: { layout: { width: 400, height: 500 } } })
    const swipe = (translationX: number, velocityX = 0, end: State = State.END) =>
      act(() =>
        fireGestureHandler(getByGestureTestId("card-focus-printing-pan"), [
          { state: State.BEGAN, translationX: 0, velocityX: 0 },
          { state: State.ACTIVE, translationX, velocityX },
          { state: end, translationX, velocityX },
        ]),
      )

    swipe(-60)
    expect(screen.getByLabelText(/^DF/)).toBeTruthy()
    swipe(-60, -900)
    expect(screen.getByLabelText(/^B2/)).toBeTruthy()
    swipe(-200)
    expect(screen.getByLabelText(/^DF/)).toBeTruthy()
    swipe(-200, 0, State.CANCELLED)
    expect(screen.getByLabelText(/^DF/)).toBeTruthy()
    swipe(-200, 900)
    expect(screen.getByLabelText(/^DF/)).toBeTruthy()
  })

  it("hides the arrows and never turns the page when a card has only one printing", async () => {
    catalogDb.replacePrintings("pokemon", [printing("df-10", "df", ["foil"])], "v2")
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false)
    renderCopy()
    await act(async () => {})
    expect(screen.queryByTestId("card-focus-printing-prev")).toBeNull()
    expect(screen.queryByTestId("card-focus-printing-next")).toBeNull()

    const strip = screen.getByTestId("card-focus-printing-strip")
    fireEvent(strip, "layout", { nativeEvent: { layout: { width: 400, height: 500 } } })
    act(() =>
      fireGestureHandler(getByGestureTestId("card-focus-printing-pan"), [
        { state: State.BEGAN, translationX: 0, velocityX: 0 },
        { state: State.ACTIVE, translationX: -200, velocityX: -900 },
        { state: State.END, translationX: -200, velocityX: -900 },
      ]),
    )
    const pages = strip.children as ReactTestInstance[]
    expect(pages.map((page) => StyleSheet.flatten(page.props.style).start)).toEqual(["0%"])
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
