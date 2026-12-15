export const ART_HASH_COLS = 9
export const ART_HASH_ROWS = 8
const ART_HASH_SAMPLES = 4

export function differenceHash(cells: readonly number[]): string {
  if (cells.length !== ART_HASH_COLS * ART_HASH_ROWS) {
    throw new Error("art hash needs 72 samples")
  }
  let hi = 0
  let lo = 0
  let index = 0
  for (let row = 0; row < ART_HASH_ROWS; row += 1) {
    const start = row * ART_HASH_COLS
    for (let col = 0; col < ART_HASH_COLS - 1; col += 1) {
      if (cells[start + col] > cells[start + col + 1]) {
        if (index < 32) hi |= 1 << (31 - index)
        else lo |= 1 << (63 - index)
      }
      index += 1
    }
  }
  return (hi >>> 0).toString(16).padStart(8, "0") + (lo >>> 0).toString(16).padStart(8, "0")
}

export function artCellsFromLuma(
  width: number,
  height: number,
  lumaAt: (x: number, y: number) => number,
): number[] {
  const cells = new Array<number>(ART_HASH_COLS * ART_HASH_ROWS).fill(0)
  if (width < 2 || height < 2) return cells
  for (let row = 0; row < ART_HASH_ROWS; row += 1) {
    for (let col = 0; col < ART_HASH_COLS; col += 1) {
      let sum = 0
      for (let j = 0; j < ART_HASH_SAMPLES; j += 1) {
        for (let i = 0; i < ART_HASH_SAMPLES; i += 1) {
          const u = (col + (i + 0.5) / ART_HASH_SAMPLES) / ART_HASH_COLS
          const v = (row + (j + 0.5) / ART_HASH_SAMPLES) / ART_HASH_ROWS
          const x = Math.min(width - 1, Math.max(0, Math.round(u * (width - 1))))
          const y = Math.min(height - 1, Math.max(0, Math.round(v * (height - 1))))
          sum += lumaAt(x, y)
        }
      }
      cells[row * ART_HASH_COLS + col] = Math.round(sum / (ART_HASH_SAMPLES * ART_HASH_SAMPLES))
    }
  }
  return cells
}

export function artHashFromLuma(
  width: number,
  height: number,
  lumaAt: (x: number, y: number) => number,
): string {
  return differenceHash(artCellsFromLuma(width, height, lumaAt))
}
