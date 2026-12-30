import { sheetHeights } from "./sheetDetents"

const iphone = {
  windowWidth: 402,
  windowHeight: 956,
  presentedWidth: 402,
  presentedHeight: 860,
  presentedMaxHeight: 860,
  presentedBottom: 922,
  top: 62,
  bottom: 34,
  keyboard: 0,
  selectedHeight: undefined,
}

const ipad = {
  windowWidth: 1032,
  windowHeight: 1376,
  presentedWidth: 580,
  presentedHeight: 650,
  presentedMaxHeight: 650,
  presentedBottom: 1008,
  top: 0,
  bottom: 20,
  keyboard: 0,
  selectedHeight: undefined,
}

describe("sheetHeights", () => {
  it("keeps the iPhone large detent at the window's usable height", () => {
    expect(sheetHeights(iphone)).toEqual({
      fullHeight: 860,
      fullMaxHeight: 836,
      mediumMaxHeight: 444,
    })
  })

  it("keeps subtracting the iPhone keyboard from fitted sheets", () => {
    expect(sheetHeights({ ...iphone, keyboard: 336 }).fullMaxHeight).toBe(534)
  })

  it("keeps the iPhone medium detent at half the window", () => {
    expect(
      sheetHeights({ ...iphone, presentedHeight: 320, presentedMaxHeight: 320 }).mediumMaxHeight,
    ).toBe(444)
  })

  it("keeps an iPhone sheet at its keyboard inset when raised above the window bottom", () => {
    expect(
      sheetHeights({
        ...iphone,
        presentedHeight: 400,
        presentedMaxHeight: 400,
        presentedBottom: 620,
        keyboard: 336,
        selectedHeight: 400,
      }),
    ).toEqual({
      fullHeight: 860,
      fullMaxHeight: 534,
      mediumMaxHeight: 444,
    })
  })

  it("never caps a short iPhone sheet's content at the height iOS gave the sheet", () => {
    expect(
      sheetHeights({
        ...iphone,
        windowWidth: 440,
        presentedWidth: 384,
        presentedHeight: 63,
        presentedMaxHeight: 63,
        presentedBottom: 928,
        selectedHeight: 72,
      }).fullMaxHeight,
    ).toBe(836)
  })

  it("fits both sheet sizes inside an iPad page sheet", () => {
    expect(sheetHeights(ipad)).toEqual({
      fullHeight: 650,
      fullMaxHeight: 626,
      mediumMaxHeight: 650,
    })
  })

  it("subtracts a keyboard only where it covers an iPad page sheet", () => {
    expect(sheetHeights({ ...ipad, keyboard: 336 }).fullMaxHeight).toBe(626)
    expect(sheetHeights({ ...ipad, keyboard: 400 }).fullMaxHeight).toBe(594)
  })

  it("lets an explicit-height iPad sheet grow to the page sheet's tallest seen height", () => {
    expect(
      sheetHeights({
        ...ipad,
        presentedHeight: 337,
        presentedMaxHeight: 650,
        selectedHeight: 336.5,
      }),
    ).toEqual({
      fullHeight: 337,
      fullMaxHeight: 650,
      mediumMaxHeight: 337,
    })
  })

  it("keeps an explicit iPhone height detent clear of the keyboard", () => {
    expect(
      sheetHeights({
        ...iphone,
        presentedHeight: 580,
        presentedMaxHeight: 580,
        keyboard: 336,
        selectedHeight: 580,
      }).fullMaxHeight,
    ).toBe(534)
  })
})
