import {
  benchChipMetrics,
  menuClearance,
  CHIP_BAR_HEIGHT,
  contentInsetsFor,
  heroFontSize,
  knockoutMessage,
  parseHp,
} from "./pokemonCardLayout"
import { COMPACT_MENU_BUTTON_SIZE } from "../menuPentagon"
import type {
  LifeCardContentRotation,
  LifeCardMenuCorner,
  LifeCardMenuEdge,
} from "../playerCardTypes"

describe("pokemonCardLayout", () => {
  it("keeps a bench chip's HP number above its bar at every text size", () => {
    const topPadding = 2
    const focusedBorder = 2
    for (const compact of [false, true])
      for (const fontScale of [0.82, 1, 1.12, 1.3, 2]) {
        const chip = benchChipMetrics(compact, fontScale)
        expect(focusedBorder + topPadding + chip.nameLine + chip.hpLine).toBeLessThanOrEqual(
          chip.height - focusedBorder - CHIP_BAR_HEIGHT,
        )
      }
  })

  it("maps screen insets onto the turned seat so the bench stays on the inner edge", () => {
    const insets = { top: 50, right: 0, bottom: 34, left: 0 }
    expect(contentInsetsFor(0, insets)).toEqual(insets)
    expect(contentInsetsFor(180, insets)).toEqual({ top: 34, right: 0, bottom: 50, left: 0 })
    expect(contentInsetsFor(90, insets)).toEqual({ top: 0, right: 34, bottom: 0, left: 50 })
    expect(contentInsetsFor(-90, insets)).toEqual({ top: 0, right: 50, bottom: 0, left: 34 })
  })

  it("clears a menu centered on the top edge or in a top corner", () => {
    const pentagon = { apex: "top", size: COMPACT_MENU_BUTTON_SIZE } as const
    const cleared = (
      rotation: LifeCardContentRotation,
      corner?: LifeCardMenuCorner,
      edge?: LifeCardMenuEdge,
    ) =>
      Object.entries(menuClearance(rotation, corner, edge, pentagon)).flatMap(([side, room]) =>
        room > 0 ? [side] : [],
      )
    expect(cleared(0, undefined, "top")).toEqual(["top", "middle"])
    expect(cleared(180, undefined, "bottom")).toEqual(["top", "middle"])
    expect(cleared(180, undefined, "top")).toEqual([])
    expect(cleared(0, "topLeft")).toEqual(["left"])
    expect(cleared(0, "topRight")).toEqual(["right"])
    expect(cleared(0, "bottomLeft")).toEqual([])
    expect(cleared(90, "topRight")).toEqual(["left"])
    expect(cleared(90, "bottomRight")).toEqual(["right"])
    expect(cleared(90, "topLeft")).toEqual([])
    expect(cleared(-90, "bottomLeft")).toEqual(["left"])
    expect(cleared(180, "bottomRight")).toEqual(["left"])
  })

  it("keeps the hero number legible when the seat leaves it no room", () => {
    expect(heroFontSize({ width: 420, height: -20, digits: 3, fontScale: 1 })).toBe(30)
    expect(heroFontSize({ width: 390, height: 260, digits: 3, fontScale: 1 })).toBe(96)
  })

  it("accepts only whole HP values a printed card could carry", () => {
    expect(parseHp(" 330 ")).toBe(330)
    expect(parseHp("0")).toBeUndefined()
    expect(parseHp("1000")).toBeUndefined()
    expect(parseHp("3o")).toBeUndefined()
  })

  it("leaves the taker out of the knockout message when nobody scored", () => {
    expect(
      knockoutMessage({ pokemon: { name: "Pikachu" }, takerName: "Grace", prizesTaken: 1 }),
    ).toBe("Pikachu knocked out. Grace takes 1 prize.")
    expect(knockoutMessage({ pokemon: {}, prizesTaken: 0 })).toBe("Pokémon knocked out.")
  })
})
