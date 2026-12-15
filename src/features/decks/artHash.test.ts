import {
  artHashDistance,
  artHashFromLuma,
  artHashRefinesPrinting,
  differenceHash,
  pickClosestArtHash,
} from "./artHash"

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

describe("pickClosestArtHash", () => {
  const base = { artHash: "0808080808080808" }
  const other = { artHash: "ffffffffffffffff" }

  it("picks the printing whose art is closest, and refuses a tie or a far hash", () => {
    expect(artHashDistance("0808080808080808", "0808080808080809")).toBe(1)
    expect(pickClosestArtHash([base, other], "0808080808080809")).toBe(base)
    expect(pickClosestArtHash([base, { artHash: "0808080808080809" }], "0808080808080808")).toBe(
      base,
    )
    expect(pickClosestArtHash([base, { ...base }], "0808080808080808")).toBeUndefined()
    expect(
      artHashRefinesPrinting(
        "base",
        { printingId: "alt", artHash: "ffffffffffffffff" },
        "fffffffffffffff0",
      ),
    ).toBe(true)
    expect(
      artHashRefinesPrinting(
        "base",
        { printingId: "base", artHash: "0808080808080808" },
        "0808080808080809",
      ),
    ).toBe(false)
    expect(pickClosestArtHash([other], "0808080808080808")).toBeUndefined()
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
