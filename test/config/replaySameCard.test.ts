import { isSameCardFrame, nextSameCardReference } from "../../scripts/replay/sameCard"

const grid = (value: (cell: number, channel: number) => number) => {
  let out = ""
  for (let cell = 0; cell < 16 * 12; cell += 1)
    for (let channel = 0; channel < 3; channel += 1)
      out += Math.max(0, Math.min(255, value(cell, channel)))
        .toString(16)
        .padStart(2, "0")
  return out
}
const ramp = grid((cell, channel) => (cell * (channel + 3)) % 256)
const bright = grid((cell, channel) => ((cell * (channel + 3)) % 256) + 30)
const inverse = grid((cell, channel) => 255 - ((cell * (channel + 3)) % 256))
const picture = Array.from({ length: 256 }, (_, i) => (i % 2 ? 75 : 175))
  .map((value) => value.toString(16).padStart(2, "0"))
  .join("")
const otherPicture = Array.from({ length: 256 }, (_, i) => (i % 2 ? 175 : 75))
  .map((value) => value.toString(16).padStart(2, "0"))
  .join("")
const middle = grid((cell, channel) => {
  const rampValue = (cell * (channel + 3)) % 256
  const noisy = (cell * 7 + channel * 53) % 2 ? 255 : 0
  return Math.round(rampValue * 0.5 + noisy * 0.5)
})

it("accepts the same card from its art even when the picture fingerprint disagrees", () => {
  expect(isSameCardFrame({ art: ramp, picture: otherPicture }, { art: bright, picture })).toBe(true)
})

it("accepts the same card from art when the frame has no picture fingerprint", () => {
  expect(isSameCardFrame({ art: ramp, picture }, { art: bright })).toBe(true)
})

it("rejects a different card on art even when the picture fingerprint agrees", () => {
  expect(isSameCardFrame({ art: ramp, picture }, { art: inverse, picture })).toBe(false)
})

it("uses the picture fingerprint when the art thumbnail is between thresholds", () => {
  expect(isSameCardFrame({ art: ramp, picture }, { art: middle, picture })).toBe(true)
  expect(isSameCardFrame({ art: ramp, picture: otherPicture }, { art: middle, picture })).toBe(
    false,
  )
})

it("drops the same-card reference when the held card changes without a new fingerprint", () => {
  const ref = { picture }
  const first = nextSameCardReference(undefined, "held", "A", ref)
  expect(first).toEqual({ key: "A", value: ref })
  expect(nextSameCardReference(first, "held", "B", {})).toBeUndefined()
  expect(nextSameCardReference(first, "accept", "B", ref)).toBeUndefined()
  expect(nextSameCardReference(first, "held", "A", {})).toBe(first)
  expect(nextSameCardReference(first, "held", "B", ref)).toEqual({ key: "B", value: ref })
})
