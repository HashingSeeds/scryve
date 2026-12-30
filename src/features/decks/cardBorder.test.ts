import { readCardBorder } from "./cardBorder"
import { borderSamples } from "./cardBorder.fixture"

const BLACK = [22, 20, 21] as const
const WHITE = [226, 224, 218] as const
const WOOD = [120, 78, 40] as const

describe("readCardBorder", () => {
  it.each([
    ["black", BLACK, "card"],
    ["black", BLACK, "frame"],
    ["white", WHITE, "card"],
    ["white", WHITE, "frame"],
  ] as const)(
    "names a %s border when the outline follows the %s",
    (name, border, detectedOutline) => {
      expect(readCardBorder(borderSamples({ border, mat: WOOD, detectedOutline }))).toBe(name)
    },
  )

  it("names a white border in shadow, where it is darker than a lit black one's frame", () => {
    const shaded = borderSamples({ border: [88, 87, 84], mat: [40, 28, 16], frame: [42, 38, 35] })
    expect(readCardBorder(shaded)).toBe("white")
  })

  it("says nothing about a colored border, a missing one, or an older app build", () => {
    expect(readCardBorder(borderSamples({ border: [235, 205, 60], mat: WOOD }))).toBeUndefined()
    expect(readCardBorder(borderSamples({ border: WOOD, mat: WOOD }))).toBeUndefined()
    expect(readCardBorder(undefined)).toBeUndefined()
  })
})
