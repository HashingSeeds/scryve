import { sheetDetents } from "./sheetDetents"

const screen = 800

describe("sheetDetents", () => {
  it("opens a tall sheet at large only, so one swipe down dismisses it", () => {
    expect(sheetDetents(600, screen, false)).toEqual(["large"])
    expect(sheetDetents(screen, screen, false)).toEqual(["large"])
  })

  it("sizes an opted-in tall sheet to its content", () => {
    expect(sheetDetents(600, screen, false, true)).toEqual([{ height: 600 }])
  })

  it("keeps the expandable sheet's medium stop when the parent owns the expanded state", () => {
    expect(sheetDetents(600, screen, true)).toEqual(["medium", "large"])
  })

  it("sizes a sheet that fits within half the screen to its content", () => {
    expect(sheetDetents(300, screen, false)).toEqual([{ height: 300 }])
    expect(sheetDetents(300, screen, true)).toEqual([{ height: 300 }])
  })

  it("starts at medium until the content is measured", () => {
    expect(sheetDetents(0, screen, false)).toEqual(["medium"])
  })

  it("uses large for a full-size sheet that has no measured content", () => {
    expect(sheetDetents(undefined, screen, false)).toEqual(["large"])
    expect(sheetDetents(undefined, screen, true)).toEqual(["medium", "large"])
  })
})
