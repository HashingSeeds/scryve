import {
  buildFaceSignatureDescriptors,
  decodeFaceSignature,
  encodeFaceSignature,
  faceGridFromHex,
  FACE_SIGNATURE_CELLS,
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
  pickClosestFaceSignature,
  quantizeFaceGrid,
} from "./faceSignature"

const CELL_COUNT = FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS

function baseGrid(): number[] {
  const cells: number[] = []
  for (let row = 0; row < FACE_SIGNATURE_ROWS; row += 1) {
    for (let col = 0; col < FACE_SIGNATURE_COLS; col += 1) {
      cells.push(
        128 +
          Math.round(
            34 * Math.sin(col / 3.2) + 22 * Math.cos(row / 4.1) + ((col * 7 + row * 11) % 13),
          ),
      )
    }
  }
  return cells
}

function stampedGrid(base: number[]): number[] {
  const cells = [...base]
  for (let row = 13; row <= 18; row += 1) {
    for (let col = 16; col <= 21; col += 1) {
      cells[row * FACE_SIGNATURE_COLS + col] = Math.max(
        0,
        (cells[row * FACE_SIGNATURE_COLS + col] ?? 0) - 85,
      )
    }
  }
  return cells
}

function noisyGrid(cells: number[], delta: number): number[] {
  return cells.map((value, index) => {
    const noise = ((index * 17 + 31) % 9) - 4
    return Math.max(0, Math.min(255, value + noise * delta))
  })
}

function toHex(cells: readonly number[]): string {
  return cells
    .map((value) =>
      Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
}

function rotatedGrid180(cells: readonly number[]): number[] {
  const out = new Array<number>(cells.length).fill(0)
  for (let row = 0; row < FACE_SIGNATURE_ROWS; row += 1) {
    for (let col = 0; col < FACE_SIGNATURE_COLS; col += 1) {
      out[row * FACE_SIGNATURE_COLS + col] =
        cells[
          (FACE_SIGNATURE_ROWS - 1 - row) * FACE_SIGNATURE_COLS + (FACE_SIGNATURE_COLS - 1 - col)
        ] ?? 0
    }
  }
  return out
}

describe("faceSignature", () => {
  it("round-trips compact descriptors and rejects malformed ones", () => {
    const descriptor = encodeFaceSignature([0, 35, 767], [0, 15, 7])
    expect(descriptor).toBeTruthy()
    expect(decodeFaceSignature(descriptor)).toEqual({
      cells: [0, 35, 767],
      values: [0, 15, 7],
    })
    expect(decodeFaceSignature(undefined)).toBeUndefined()
    expect(decodeFaceSignature("a")).toBeUndefined()
    expect(decodeFaceSignature("zzz")).toBeUndefined()
    expect(encodeFaceSignature([768], [1])).toBeUndefined()
  })

  it("reads a 24x32 luma grid from the hex card face signature", () => {
    const grid = baseGrid()
    const decoded = faceGridFromHex(toHex(grid))
    expect(decoded).toHaveLength(CELL_COUNT)
    expect(decoded?.[0]).toBe(grid[0])
    expect(decoded?.[CELL_COUNT - 1]).toBe(grid[CELL_COUNT - 1])
    expect(faceGridFromHex("00")).toBeUndefined()
    expect(faceGridFromHex("zz".repeat(CELL_COUNT))).toBeUndefined()
  })

  it("selects the stamped sibling over the base and tolerates 180-degree camera orientation", () => {
    const base = baseGrid()
    const stamp = stampedGrid(base)
    const descriptors = buildFaceSignatureDescriptors([base, stamp])
    expect(descriptors[0]).toBeTruthy()
    expect(descriptors[1]).toBeTruthy()
    expect(decodeFaceSignature(descriptors[0])?.cells.length).toBe(FACE_SIGNATURE_CELLS)

    const candidates = [
      { printingId: "sv06-012", faceSignature: descriptors[0] },
      { printingId: "tcg:570363", faceSignature: descriptors[1] },
    ]
    expect(
      pickClosestFaceSignature(candidates, toHex(noisyGrid(base, 2)))?.printing.printingId,
    ).toBe("sv06-012")
    expect(
      pickClosestFaceSignature(candidates, toHex(noisyGrid(stamp, 2)))?.printing.printingId,
    ).toBe("tcg:570363")
    expect(
      pickClosestFaceSignature(candidates, toHex(rotatedGrid180(noisyGrid(stamp, 1))))?.printing
        .printingId,
    ).toBe("tcg:570363")
  })

  it("uses the pair margin only when exactly two candidates are scored", () => {
    const live = toHex(new Array(CELL_COUNT).fill(100))
    const match = {
      printingId: "match",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    const near = {
      printingId: "near",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 10]),
    }
    const farther = {
      printingId: "farther",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 10, 10]),
    }
    expect(pickClosestFaceSignature([match, near], live)?.printing.printingId).toBe("match")
    expect(pickClosestFaceSignature([match, near, farther], live)).toBeUndefined()
  })

  it("abstains when descriptors use different cell sets and picks one orientation for all", () => {
    const live = toHex(new Array(CELL_COUNT).fill(100))
    const matching = {
      printingId: "matching",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    const otherCells = {
      printingId: "other-cells",
      faceSignature: encodeFaceSignature([4, 5, 6, 7], [1, 1, 1, 1]),
    }
    expect(pickClosestFaceSignature([matching, otherCells], live)).toBeUndefined()
  })

  it("abstains when normal and rotated orientations favor different siblings equally", () => {
    const left = Array.from({ length: CELL_COUNT }, (_, i) => (i < CELL_COUNT / 2 ? 0 : 255))
    const right = [...left].reverse()
    const descriptors = buildFaceSignatureDescriptors([left, right])
    const candidates = [
      { printingId: "left", faceSignature: descriptors[0] },
      { printingId: "right", faceSignature: descriptors[1] },
    ]
    expect(pickClosestFaceSignature(candidates, toHex(left))).toBeUndefined()
    expect(pickClosestFaceSignature(candidates, toHex(rotatedGrid180(left)))).toBeUndefined()
  })

  it("abstains when printings are visually identical or only one has a descriptor", () => {
    const base = baseGrid()
    expect(buildFaceSignatureDescriptors([base, base])).toEqual([undefined, undefined])
    expect(
      pickClosestFaceSignature(
        [
          { printingId: "a", faceSignature: undefined },
          { printingId: "b", faceSignature: encodeFaceSignature([0, 1, 2, 3], [1, 2, 3, 4]) },
        ],
        toHex(base),
      ),
    ).toBeUndefined()
    const quantized = quantizeFaceGrid(base)
    expect(quantized).toHaveLength(CELL_COUNT)
  })
})
