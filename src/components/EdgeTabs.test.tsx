import { edgeTabs } from "@/features/game/GameBoardStage"

import { EDGE_SLIDES, edgeStyle, edgeTabMotion, FLOATING_TAB_FADE } from "./EdgeTabs"
import { EDGE_TAB, getPlayerGridFacings, getPlayerGridLayout } from "./playerGridLayout"

describe("edgeTabs", () => {
  it.each([
    [
      [90, -90],
      0,
      [
        { edge: "left", at: 0.4, facing: 90 },
        { edge: "right", at: 0.4, facing: -90 },
      ],
    ],
    [
      [180, 0],
      0,
      [
        { edge: "left", at: 0.4, facing: 180 },
        { edge: "right", at: 0.4, facing: 0 },
      ],
    ],
    [
      [180, 0],
      90,
      [
        { edge: "top", at: 0.6, facing: 270 },
        { edge: "bottom", at: 0.6, facing: 90 },
      ],
    ],
  ] as const)(
    "meets the side edges on the menu's row for facings %j turned %i°",
    (facings, rotation, tabs) => {
      expect(edgeTabs({ x: 0.5, y: 0.4 }, facings, rotation)).toEqual(tabs)
    },
  )

  it.each([
    [2, "auto", 390, 844, [180, 0]],
    [3, "auto", 390, 844, [90, -90]],
    [3, "even-grid", 390, 844, [90, -90]],
    [4, "auto", 390, 844, [90, -90]],
    [4, "tabletop", 390, 844, [90, -90]],
    [4, "tabletop", 844, 390, [180, 0]],
    [5, "auto", 390, 844, [90, -90]],
    [6, "tabletop", 390, 844, [90, -90]],
  ] as const)(
    "faces %i seats in the %s layout (%i×%i) in at most two lined-up directions",
    (playerCount, layoutVariant, width, height, facings) => {
      const layout = getPlayerGridLayout({ playerCount, width, height, layoutVariant })
      expect(getPlayerGridFacings(playerCount, layout)).toEqual(facings)
    },
  )
  it("lifts a tab on the active home-bar edge into a floating capsule", () => {
    const tabs = edgeTabs({ x: 0.5, y: 0.5 }, [90, -90], 0, { edge: "right", size: 21 })
    expect(tabs).toEqual([
      { edge: "left", at: 0.5, facing: 90 },
      { edge: "right", at: 0.5, facing: -90, inset: 21 },
    ])
    expect(edgeStyle(tabs[0], EDGE_TAB)).toMatchObject({
      left: 0,
      width: EDGE_TAB.depth,
      borderLeftWidth: 0,
      borderTopRightRadius: EDGE_TAB.depth / 2,
    })
    const floatingDepth = EDGE_TAB.depth + EDGE_TAB.border
    expect(edgeStyle(tabs[1], EDGE_TAB)).toMatchObject({
      right: 21,
      width: floatingDepth,
      borderRadius: floatingDepth / 2,
    })
    expect(edgeStyle(tabs[1], EDGE_TAB).borderRightWidth).toBeUndefined()
    expect(edgeTabMotion(tabs[0])).toBe(EDGE_SLIDES.left)
    expect(edgeTabMotion(tabs[1])).toBe(FLOATING_TAB_FADE)
  })
})
