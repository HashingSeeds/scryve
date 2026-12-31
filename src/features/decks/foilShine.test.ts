import { newShineWatch, SHINE_COLUMNS, SHINE_ROWS, watchShine } from "./foilShine"

type Paint = (x: number, y: number, frame: number) => [red: number, green: number, blue: number]

const FRAMES = 14
const picture = (x: number, y: number) => 90 + 50 * Math.sin(x * 1.3) * Math.cos(y * 0.9)

function look(paint: Paint, card = 1, watch = newShineWatch(), startsAt = 0) {
  return Array.from({ length: FRAMES }, (_, frame) => {
    let hex = ""
    for (let y = 0; y < SHINE_ROWS; y += 1)
      for (let x = 0; x < SHINE_COLUMNS; x += 1)
        for (const shine of paint(x, y, frame))
          hex += Math.max(0, Math.min(255, Math.round(picture(x, y) + shine)))
            .toString(16)
            .padStart(2, "0")
    return watchShine(watch, card, hex, startsAt + frame * 300)
  }).some(Boolean)
}

const rainbow: Paint = (x, y, frame) => {
  const turn = x * 0.5 + y * 0.3 + frame
  return [60 * Math.sin(turn), 60 * Math.sin(turn + 2.1), 60 * Math.sin(turn + 4.2)]
}
const glare: Paint = (x, _y, frame) => {
  const white = Math.abs(x - frame) < 4 ? 120 : 0
  return [white, white, white]
}

it("sees a rainbow moving over the card as foil, and white glare or steady light as not", () => {
  expect(look(rainbow)).toBe(true)
  expect(look(glare)).toBe(false)
  expect(look((_x, _y, frame) => [frame * 4, frame * 3, frame * 2])).toBe(false)
})

it("starts over with each card", () => {
  const watch = newShineWatch()
  look(rainbow, 1, watch)
  expect(look(() => [0, 0, 0], 2, watch, FRAMES * 300)).toBe(false)
  expect(watch.card).toBe(2)
})
