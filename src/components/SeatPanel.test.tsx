import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { asPlayerId } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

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

function grid(contentFor: (seat: number) => SeatPanelContent | undefined, hint = "shown" as const) {
  const onOpen = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <PlayerGrid
        players={seats}
        seatPanel={{ hint, onOpen, contentFor: (player) => contentFor(player.seat) }}
        onChange={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent(view.getByTestId("player-grid"), "layout", {
    nativeEvent: { layout: { width: 393, height: 852, x: 0, y: 0 } },
  })
  return { view, onOpen }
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

  it("leaves a seat with nothing to offer a plain name", () => {
    const { view } = grid(() => undefined)
    expect(view.queryByTestId("seat-name-seat-1")).toBeNull()
    expect(view.getByTestId("player-name-seat-1")).toBeTruthy()
  })
})
