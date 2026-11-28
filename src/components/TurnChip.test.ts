import { COMPACT_MENU_BUTTON_SIZE } from "./menuPentagon"
import { turnChipLeft } from "./TurnChip"

describe("turnChipLeft", () => {
  const pentagon = { apex: "top", size: COMPACT_MENU_BUTTON_SIZE } as const
  const chip = { run: 300, width: 100, top: 8, pentagon }

  it("centers the chip on the card's far edge", () => {
    expect(turnChipLeft({ ...chip, rotation: 0 })).toBe(100)
    expect(turnChipLeft({ ...chip, rotation: 90, menuEdgeCenter: "left" })).toBe(100)
  })

  it("slides along the edge just clear of a pentagon centered on it, further on its apex side", () => {
    const wide = { ...chip, run: 400 }
    expect(turnChipLeft({ ...wide, rotation: 0, menuEdgeCenter: "top" })).toBeCloseTo(234.7, 0)
    expect(turnChipLeft({ ...wide, rotation: 180, menuEdgeCenter: "bottom" })).toBeCloseTo(237.7, 0)
    expect(turnChipLeft({ ...chip, rotation: 0, menuEdgeCenter: "top" })).toBeCloseTo(184.7, 0)
  })

  it("steps past a pentagon in a corner of that edge only when they would touch", () => {
    expect(turnChipLeft({ ...chip, rotation: 0, menuCorner: "topLeft" })).toBe(100)
    const short = { ...chip, run: 160 }
    expect(turnChipLeft({ ...short, rotation: 0, menuCorner: "topLeft" })).toBeCloseTo(32.7, 0)
    expect(turnChipLeft({ ...short, rotation: 90, menuCorner: "bottomRight" })).toBeCloseTo(24.1, 0)
  })
})
