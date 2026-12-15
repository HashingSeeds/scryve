import { artHashFromLuma, differenceHash } from "./artHash"

const brightThenDark = Array.from({ length: 8 }, () => [1, 0, 1, 0, 1, 0, 1, 0, 1]).flat()

describe("differenceHash", () => {
  it("sets a bit only when the left sample is brighter", () => {
    expect(differenceHash(new Array(72).fill(0))).toBe("0000000000000000")
    expect(differenceHash(Array.from({ length: 72 }, (_, index) => 8 - (index % 9)))).toBe(
      "ffffffffffffffff",
    )
    expect(differenceHash(brightThenDark)).toBe("aaaaaaaaaaaaaaaa")
  })
})

describe("artHashFromLuma", () => {
  it("hashes a left-bright crop the same way the native sampler does", () => {
    const width = 90
    const height = 80
    const hash = artHashFromLuma(width, height, (x) => (x < (width * 5) / 9 ? 255 : 0))
    expect(hash).toBe("0808080808080808")
  })
})
