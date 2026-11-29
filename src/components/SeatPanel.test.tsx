import { StyleSheet } from "react-native"
import { fireEvent, render, within } from "@testing-library/react-native"

import { asPlayerId } from "@/features/game/domain"
import type { PhoneHint } from "@/features/game/usePhoneHint"
import { ThemeProvider } from "@/theme/context"

import { CounterNameOpenContext } from "./CounterNamePanel"
import type { LifeCardContentRotation } from "./playerCardTypes"
import { PlayerGrid } from "./PlayerGrid"
import { seatPanelLayout, type SeatPanelContent } from "./SeatPanel"

const area = { x: 0, y: 0, width: 393, height: 852 }
// why: a name row 16 in from the seat's start and 25 up from its player's edge; Close (36) must land 16 in and centered 25 up, and a clockwise turn puts the sheet's start at the board's top.
const name = (rotation: LifeCardContentRotation) =>
  Math.abs(rotation) === 90 ? { x: 16, y: 195 - 25 } : { x: 16, y: 426 - 25 }

describe("seatPanelLayout", () => {
  it.each([
    ["bottom seat, upright", 0, { x: 0, y: 426, width: 195, height: 426 }],
    ["top seat, turned over", 180, { x: 198, y: 0, width: 195, height: 426 }],
    ["left seat, turned clockwise", 90, { x: 0, y: 0, width: 195, height: 426 }],
    ["right seat, turned counterclockwise", -90, { x: 198, y: 426, width: 195, height: 426 }],
  ] as const)(
    "puts Close on the %s's name, with the sheet on that player's edge",
    (_, rotation, seat) => {
      const layout = seatPanelLayout({ area, safe: area, seat, rotation, name: name(rotation) })
      const sideways = Math.abs(rotation) === 90
      expect(layout.frame.width).toBe(sideways ? 852 : 393)
      expect(layout.frame.height).toBe(sideways ? 393 : 852)
      expect(layout.close.left).toBeCloseTo(16)
      expect(layout.close.top + 18).toBeCloseTo(layout.frame.height - 25)
      expect(layout.sheet.paddingBottom).toBeCloseTo(25 + 18 + 12)
    },
  )

  it("keeps the sheet's content clear of a notch on the turned seat's side", () => {
    const safe = { x: 0, y: 59, width: 393, height: 759 }
    const layout = seatPanelLayout({
      area,
      safe,
      seat: { x: 0, y: 0, width: 195, height: 426 },
      rotation: 90,
      name: name(90),
    })
    expect(layout.sheet.paddingLeft).toBeCloseTo(59)
    expect(layout.sheet.paddingRight).toBeCloseTo(34)
  })
})

const seats = [0, 1].map((seat) => ({
  id: asPlayerId(`player-${seat}`),
  name: `Player ${seat + 1}`,
  color: "#41476E",
  life: 20,
  seat,
}))

function grid(
  contentFor: (seat: number) => SeatPanelContent | undefined,
  hint: PhoneHint = "shown",
) {
  const onOpen = jest.fn()
  const reportOpen = jest.fn()
  const board = (panelFor: typeof contentFor) => (
    <ThemeProvider initialContext="dark">
      <CounterNameOpenContext.Provider value={reportOpen}>
        <PlayerGrid
          players={seats}
          seatPanel={{ hint, onOpen, contentFor: (player) => panelFor(player.seat) }}
          onChange={jest.fn()}
        />
      </CounterNameOpenContext.Provider>
    </ThemeProvider>
  )
  const view = render(board(contentFor))
  fireEvent(view.getByTestId("player-grid"), "layout", {
    nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
  })
  return {
    view,
    onOpen,
    reportOpen,
    rerender: (next: typeof contentFor) => view.rerender(board(next)),
  }
}

describe("seat panel on the board", () => {
  it("opens from a seat's name with Close on that name, and closes from the same spot", () => {
    const { view, onOpen } = grid(() => ({ phone: { kind: "connect", onConnect: jest.fn() } }))
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    expect(onOpen).toHaveBeenCalled()
    const close = view.getByTestId("seat-panel-close-1")
    const { width, height, borderRadius } = StyleSheet.flatten(close.props.style)
    expect([width, height, borderRadius]).toEqual([36, 36, 10])
    fireEvent.press(close)
    expect(view.queryByTestId("seat-panel-1")).toBeNull()
  })

  it("stretches an open seat's name into the phone hint, and marks a seat on a phone with a check", () => {
    const { view } = grid((seat) =>
      seat === 0
        ? { phone: { kind: "connect", onConnect: jest.fn() } }
        : { phone: { kind: "held", name: "Ana" } },
    )
    expect(view.getByTestId("seat-name-seat-1")).toHaveTextContent(/Play on your phone/)
    expect(view.getByTestId("seat-name-seat-2")).not.toHaveTextContent(/Play on your phone/)
    fireEvent.press(view.getByTestId("seat-name-seat-2"))
    expect(view.getByTestId("seat-panel-phone-2")).toHaveTextContent("On Ana's phone")
  })

  it("gives way to the name where the seat squeezes the hint: words first, then the pill", () => {
    const { view } = grid(() => ({ phone: { kind: "connect", onConnect: jest.fn() } }))
    const pill = () => view.getByTestId("seat-name-seat-1")
    const layout = (width: number) => ({
      nativeEvent: { layout: { width, height: 20, x: 0, y: 0 } },
    })
    const squeeze = (natural: number) => {
      fireEvent(within(pill()).getByTestId("phone-hint-tail"), "layout", layout(natural))
      fireEvent(within(pill()).getByTestId("phone-hint"), "layout", layout(natural / 2))
    }
    squeeze(140)
    expect(pill()).not.toHaveTextContent(/Play on your phone/)
    expect(within(pill()).getByTestId("phone-hint")).toBeTruthy()
    squeeze(20)
    expect(within(pill()).queryByTestId("phone-hint")).toBeNull()
    expect(pill()).toHaveTextContent("Player 1")
  })

  it("keeps the hint folding on a seat whose Connect went with the first life change", () => {
    const edit = { name: "Player 1", takenColors: new Set<string>(), onSave: jest.fn() }
    const { view } = grid(() => ({ edit }), "folding")
    expect(view.getByTestId("seat-name-seat-1")).toHaveTextContent(/Play on your phone/)
  })

  it("closes a panel whose seat stops offering it, and gives the board its controls back", () => {
    const { view, reportOpen, rerender } = grid(() => ({
      phone: { kind: "connect", onConnect: jest.fn() },
    }))
    fireEvent.press(view.getByTestId("seat-name-seat-1"))
    expect(reportOpen).toHaveBeenLastCalledWith(true)
    rerender(() => undefined)
    expect(view.queryByTestId("seat-panel-1")).toBeNull()
    expect(reportOpen).toHaveBeenLastCalledWith(false)
  })

  it("leaves a seat with nothing to offer a plain name", () => {
    const { view } = grid(() => undefined)
    expect(view.queryByTestId("seat-name-seat-1")).toBeNull()
    expect(view.getByTestId("player-name-seat-1")).toBeTruthy()
  })
})
