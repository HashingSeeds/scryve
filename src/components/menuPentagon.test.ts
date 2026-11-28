import {
  COMPACT_MENU_BUTTON_SIZE,
  MENU_GAP,
  menuCornerStep,
  PENTAGON_RADIUS,
  PENTAGON_STROKE_WIDTH,
  PENTAGON_VIEWBOX,
} from "./menuPentagon"

describe("menuCornerStep", () => {
  const pentagon = { apex: "top", size: COMPACT_MENU_BUTTON_SIZE } as const
  const scale = COMPACT_MENU_BUTTON_SIZE / PENTAGON_VIEWBOX
  // why: a seat below the pentagon faces its flat base, cos 36° of the radius below center, with half the stroke past it.
  const baseReach = (PENTAGON_RADIUS * Math.cos(Math.PI / 5) + PENTAGON_STROKE_WIDTH / 2) * scale
  const seamHalf = 2

  it("leaves a control deeper than the drawn pentagon in its corner", () => {
    expect(menuCornerStep(pentagon, "topLeft", "left", "top", 60)).toBe(0)
    expect(menuCornerStep(pentagon, "topLeft", "top", "left", 60)).toBe(0)
  })

  it("steps a shallow control just past the drawn shape, not half the button", () => {
    const step = menuCornerStep(pentagon, "topLeft", "left", "top", 12)
    expect(step).toBeCloseTo(baseReach - seamHalf + MENU_GAP, 0)
    expect(step).toBeLessThan(12 + COMPACT_MENU_BUTTON_SIZE / 2)
  })

  it("steps further on the apex side than on the base side", () => {
    const above = menuCornerStep(pentagon, "bottomLeft", "bottom", "left", 12)
    const below = menuCornerStep(pentagon, "topLeft", "top", "left", 12)
    expect(above).toBeGreaterThan(below)
  })
})
