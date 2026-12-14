import { StyleSheet } from "react-native"
import { render } from "@testing-library/react-native"

import { CLAIM_CHIP } from "@/features/game/dice"
import { ThemeProvider } from "@/theme/context"

import { DiceChips } from "./DiceChips"
import { seatMarkArt } from "./SeatIdentity"
import { shapeForSeat } from "../../convex/lib/appearance"

describe("DiceChips", () => {
  it.each([false, true])("draws the 1st chip as tall as the seat mark (compact %s)", (compact) => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DiceChips
          seatNumber={1}
          playerName="Ada"
          foreground="#FFFFFF"
          compact={compact}
          chips={[{ kind: "first" }]}
          onPress={() => {}}
        />
      </ThemeProvider>,
    )
    const { height } = seatMarkArt(shapeForSeat(1), compact)
    expect(StyleSheet.flatten(view.getByTestId("dice-chip-1-first").props.style).height).toBe(
      height,
    )
    expect(view.getByTestId("dice-chip-1-first-dismiss")).toBeTruthy()
  })

  it("omits the dismiss icon on a claim chip", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <DiceChips
          seatNumber={1}
          playerName="Ada"
          foreground="#FFFFFF"
          chips={[CLAIM_CHIP]}
          onPress={() => {}}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("dice-chip-1-claim")).toHaveTextContent("1st")
    expect(view.queryByTestId("dice-chip-1-first-dismiss")).toBeNull()
  })
})
