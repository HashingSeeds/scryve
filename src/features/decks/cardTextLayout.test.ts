import {
  cardIsUpsideDown,
  framedLinesFromCardBottom,
  framedRowsFromCardTop,
  outlinedCardInView,
} from "./cardTextLayout"

const framing = {
  view: { width: 400, height: 600 },
  frame: { x: 50, y: 100, width: 300, height: 400 },
}

function line(text: string, centerX: number, centerY: number, angle = 0, confidence = 1) {
  return { text, x: centerX - 50, y: centerY - 10, width: 100, height: 20, angle, confidence }
}

describe("framedRowsFromCardTop", () => {
  it("drops text from neighboring cards outside the frame", () => {
    const photo = {
      width: 800,
      height: 1200,
      lines: [line("Mortify", 40, 300), line("Martial Coup", 400, 250), line("Sorcery", 400, 700)],
    }
    expect(framedRowsFromCardTop(photo, framing)).toEqual([["Martial Coup"], ["Sorcery"]])
  })

  it("reads an upside-down card from its own top", () => {
    const photo = {
      width: 800,
      height: 1200,
      lines: [
        line("157/168 R", 400, 300, 180),
        line("Legendary Artifact", 400, 700, 180),
        line("The Golden Throne", 400, 900, 180),
      ],
    }
    expect(framedRowsFromCardTop(photo, framing)).toEqual([
      ["The Golden Throne"],
      ["Legendary Artifact"],
      ["157/168 R"],
    ])
  })

  it("reads a photo saved sideways when the phone lay flat", () => {
    const photo = {
      width: 1200,
      height: 800,
      lines: [
        line("Sorcery", 500, 400, 90),
        line("Martial Coup", 900, 400, 90),
        line("Mortify", 600, 30, 90),
      ],
    }
    expect(framedRowsFromCardTop(photo, framing)).toEqual([["Martial Coup"], ["Sorcery"]])
  })

  it("never reads the end of a split name on its own", () => {
    const photo = {
      width: 800,
      height: 1200,
      lines: [
        line("Balance", 460, 300),
        line("Leonardo, the", 340, 302),
        line("Legendary Creature", 400, 700),
      ],
    }
    expect(framedRowsFromCardTop(photo, framing)).toEqual([
      ["Leonardo, the Balance", "Leonardo, the"],
      ["Legendary Creature"],
    ])
  })

  it("reads only the outlined card when the camera found one", () => {
    const photo = {
      width: 800,
      height: 1200,
      lines: [line("Rat King, Pale Piper", 400, 280), line("Escape Tunnel", 400, 360)],
      cardCorners: [
        { x: 200, y: 320 },
        { x: 600, y: 320 },
        { x: 600, y: 880 },
        { x: 200, y: 880 },
      ],
    }
    expect(framedRowsFromCardTop(photo, framing)).toEqual([["Escape Tunnel"]])
  })

  it("drops background text above an off-center guide frame when no outline is detected", () => {
    const lowerFraming = {
      view: { width: 500, height: 950 },
      frame: { x: 70, y: 340, width: 360, height: 500 },
    }
    const photo = {
      width: 500,
      height: 950,
      lines: [line("Y BOOSTER", 250, 250), line("Switch", 140, 355), line("194/198", 140, 820)],
    }
    expect(framedRowsFromCardTop(photo, lowerFraming)).toEqual([["Switch"], ["194/198"]])
    expect(framedLinesFromCardBottom(photo, lowerFraming)).toEqual(["194/198"])
  })

  it("keeps legitimate text near the edges of an off-center guide frame", () => {
    const lowerFraming = {
      view: { width: 500, height: 950 },
      frame: { x: 70, y: 340, width: 360, height: 500 },
    }
    const photo = {
      width: 500,
      height: 950,
      lines: [
        line("Top Edge", 85, 345),
        line("Right Edge", 420, 580),
        line("Bottom Edge", 250, 835),
      ],
    }
    expect(framedRowsFromCardTop(photo, lowerFraming)).toEqual([
      ["Top Edge"],
      ["Right Edge"],
      ["Bottom Edge"],
    ])
  })
})

describe("cardIsUpsideDown", () => {
  it("swaps bands only when the text reads turned around", () => {
    expect(
      cardIsUpsideDown({ width: 800, height: 1200, lines: [line("Name", 400, 300, 180)] }),
    ).toBeUndefined()
    expect(
      cardIsUpsideDown({
        width: 800,
        height: 1200,
        lines: [line("Name", 400, 300, 178)],
        bottomLines: [line("157/168 R", 400, 900, -179)],
      }),
    ).toBe(true)
    expect(
      cardIsUpsideDown({
        width: 800,
        height: 1200,
        lines: [line("Name", 400, 300, 8)],
        bottomLines: [line("157/168 R", 400, 900, -6)],
      }),
    ).toBe(false)
    // why: upside-down text can come back at angle 0 with low confidence, which must not count as upright.
    expect(
      cardIsUpsideDown({
        width: 800,
        height: 1200,
        lines: [line("Name", 400, 300, 0, 0.5), line("Other", 400, 500, 0, 0.5)],
      }),
    ).toBeUndefined()
  })
})

describe("outlinedCardInView", () => {
  it("places an upright outline in view coordinates", () => {
    const photo = {
      width: 1000,
      height: 2000,
      lines: [],
      cardCorners: [
        { x: 300, y: 600 },
        { x: 700, y: 600 },
        { x: 700, y: 1160 },
        { x: 300, y: 1160 },
      ],
    }
    expect(outlinedCardInView(photo, { width: 500, height: 1000 })).toMatchObject({
      x: 150,
      y: 300,
      width: 200,
      height: 280,
    })
    expect(outlinedCardInView(photo, { width: 500, height: 1000 })?.rotation).toBeCloseTo(0)
  })

  it("reads a card turned clockwise as a positive tilt", () => {
    const turn = (10 * Math.PI) / 180
    const corner = (x: number, y: number) => ({
      x: 500 + x * Math.cos(turn) - y * Math.sin(turn),
      y: 1000 + x * Math.sin(turn) + y * Math.cos(turn),
    })
    const photo = {
      width: 1000,
      height: 2000,
      lines: [],
      cardCorners: [corner(-200, -280), corner(200, -280), corner(200, 280), corner(-200, 280)],
    }
    expect(outlinedCardInView(photo, { width: 1000, height: 2000 })?.rotation).toBeCloseTo(10)
  })
})
