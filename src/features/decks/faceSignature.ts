export const FACE_SIGNATURE_COLS = 24
export const FACE_SIGNATURE_ROWS = 32
export const FACE_SIGNATURE_CELLS = 48

const FACE_SIGNATURE_CELL_COUNT = FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS
const NORMALIZED_CLIP = 3
const QUANTIZED_MAX = 15
const MIN_CELL_SPREAD = 2
const MAX_CELL_INDEX = FACE_SIGNATURE_CELL_COUNT - 1

export const FACE_SIGNATURE_MAX_SCORE = 6
export const FACE_SIGNATURE_MIN_MARGIN = 0.6
export const FACE_SIGNATURE_PAIR_MIN_MARGIN = 0.25

export function faceGridFromLuma(
  width: number,
  height: number,
  lumaAt: (x: number, y: number) => number,
  cols = FACE_SIGNATURE_COLS,
  rows = FACE_SIGNATURE_ROWS,
): number[] {
  const cells = new Array<number>(cols * rows).fill(0)
  if (width < 2 || height < 2) return cells
  for (let row = 0; row < rows; row += 1) {
    const v = (row + 0.5) / rows
    for (let col = 0; col < cols; col += 1) {
      const u = (col + 0.5) / cols
      const x = Math.min(width - 1, Math.max(0, Math.round(u * (width - 1))))
      const y = Math.min(height - 1, Math.max(0, Math.round(v * (height - 1))))
      cells[row * cols + col] = lumaAt(x, y)
    }
  }
  return cells
}

export function quantizeFaceGrid(cells: readonly number[]): number[] {
  if (cells.length !== FACE_SIGNATURE_CELL_COUNT) return []
  let mean = 0
  for (const value of cells) mean += value
  mean /= cells.length
  let variance = 0
  for (const value of cells) variance += (value - mean) ** 2
  const std = Math.sqrt(variance / cells.length)
  if (!Number.isFinite(std) || std < 0.001) return new Array<number>(cells.length).fill(8)
  return cells.map((value) => {
    const z = Math.max(-NORMALIZED_CLIP, Math.min(NORMALIZED_CLIP, (value - mean) / std))
    return Math.round(((z + NORMALIZED_CLIP) / (NORMALIZED_CLIP * 2)) * QUANTIZED_MAX)
  })
}

export function encodeFaceSignature(
  cells: readonly number[],
  values: readonly number[],
): string | undefined {
  if (cells.length !== values.length || cells.length === 0) return undefined
  let indices = ""
  let quantized = ""
  for (let i = 0; i < cells.length; i += 1) {
    const index = cells[i] ?? -1
    const value = values[i] ?? -1
    if (!Number.isInteger(index) || index < 0 || index > MAX_CELL_INDEX) return undefined
    if (!Number.isInteger(value) || value < 0 || value > QUANTIZED_MAX) return undefined
    indices += index.toString(36).padStart(2, "0")
    quantized += value.toString(16)
  }
  return `${indices}${quantized}`
}

export function decodeFaceSignature(
  descriptor: string | undefined,
): { cells: number[]; values: number[] } | undefined {
  if (!descriptor || descriptor.length % 3 !== 0) return undefined
  const count = descriptor.length / 3
  if (count === 0 || count > FACE_SIGNATURE_CELL_COUNT) return undefined
  const cells: number[] = []
  const values: number[] = []
  for (let i = 0; i < count; i += 1) {
    const indexText = descriptor.slice(i * 2, i * 2 + 2)
    const valueText = descriptor[count * 2 + i] ?? ""
    if (!/^[0-9a-z]{2}$/.test(indexText) || !/^[0-9a-f]$/.test(valueText)) return undefined
    const index = Number.parseInt(indexText, 36)
    if (!Number.isInteger(index) || index < 0 || index > MAX_CELL_INDEX) return undefined
    cells.push(index)
    values.push(Number.parseInt(valueText, 16))
  }
  return { cells, values }
}

export function faceGridFromHex(
  signature: string | undefined,
  cols = FACE_SIGNATURE_COLS,
  rows = FACE_SIGNATURE_ROWS,
): number[] | undefined {
  if (!signature || cols <= 0 || rows <= 0) return undefined
  if (signature.length !== cols * rows * 2 || !/^[0-9a-f]+$/i.test(signature)) return undefined
  const cells = new Array<number>(cols * rows)
  for (let i = 0; i < cells.length; i += 1) {
    cells[i] = Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16)
  }
  return cells
}

function rotateFaceGrid180(cells: readonly number[], cols: number, rows: number): number[] {
  const out = new Array<number>(cells.length)
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      out[row * cols + col] = cells[(rows - 1 - row) * cols + (cols - 1 - col)] ?? 0
    }
  }
  return out
}

export function buildFaceSignatureDescriptors(
  rawGrids: readonly (readonly number[] | undefined)[],
): (string | undefined)[] {
  const quantized = rawGrids.map((grid) =>
    grid && grid.length === FACE_SIGNATURE_CELL_COUNT ? quantizeFaceGrid(grid) : undefined,
  )
  const valid = quantized.filter((grid): grid is number[] => grid !== undefined)
  if (valid.length < 2) return rawGrids.map(() => undefined)

  const candidates: { index: number; spread: number }[] = []
  for (let index = 0; index < FACE_SIGNATURE_CELL_COUNT; index += 1) {
    let min = QUANTIZED_MAX
    let max = 0
    for (const grid of valid) {
      const value = grid[index] ?? 0
      if (value < min) min = value
      if (value > max) max = value
    }
    const spread = max - min
    if (spread >= MIN_CELL_SPREAD) candidates.push({ index, spread })
  }
  candidates.sort((a, b) => b.spread - a.spread || a.index - b.index)
  const selected = candidates
    .slice(0, FACE_SIGNATURE_CELLS)
    .map((candidate) => candidate.index)
    .sort((a, b) => a - b)
  if (selected.length < 4) return rawGrids.map(() => undefined)
  return quantized.map((grid) =>
    grid
      ? encodeFaceSignature(
          selected,
          selected.map((index) => grid[index] ?? 0),
        )
      : undefined,
  )
}

export interface FaceSignatureMatch<T> {
  printing: T
  score: number
  margin: number
}

export function pickClosestFaceSignature<T extends { faceSignature?: string }>(
  candidates: readonly T[],
  liveSignature: string | undefined,
): FaceSignatureMatch<T> | undefined {
  const live = faceGridFromHex(liveSignature)
  if (!live) return undefined
  const normal = quantizeFaceGrid(live)
  if (normal.length === 0) return undefined
  const rotated = rotateFaceGrid180(normal, FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS)

  const decoded: {
    printing: T
    descriptor: { cells: number[]; values: number[] }
  }[] = []
  for (const printing of candidates) {
    const descriptor = decodeFaceSignature(printing.faceSignature)
    if (!descriptor) return undefined
    decoded.push({ printing, descriptor })
  }
  if (decoded.length < 2) return undefined
  const firstCells = decoded[0]?.descriptor.cells ?? []
  for (const { descriptor } of decoded) {
    if (
      descriptor.cells.length !== firstCells.length ||
      descriptor.cells.some((cell, i) => cell !== firstCells[i])
    ) {
      return undefined
    }
  }

  const scores = decoded.map(({ printing, descriptor }) => {
    let normalScore = 0
    let rotatedScore = 0
    for (let i = 0; i < descriptor.cells.length; i += 1) {
      const cell = descriptor.cells[i] ?? 0
      const value = descriptor.values[i] ?? 0
      normalScore += Math.abs((normal[cell] ?? 0) - value)
      rotatedScore += Math.abs((rotated[cell] ?? 0) - value)
    }
    const scale = descriptor.cells.length
    return { printing, normal: normalScore / scale, rotated: rotatedScore / scale }
  })
  const normalBest = scores.reduce((best, entry) => (entry.normal < best.normal ? entry : best))
  const rotatedBest = scores.reduce((best, entry) => (entry.rotated < best.rotated ? entry : best))
  if (
    normalBest.printing !== rotatedBest.printing &&
    Math.abs(normalBest.normal - rotatedBest.rotated) < 1e-9
  ) {
    return undefined
  }
  const useRotated = rotatedBest.rotated < normalBest.normal
  const scored = scores
    .map(({ printing, normal: normalScore, rotated: rotatedScore }) => ({
      printing,
      score: useRotated ? rotatedScore : normalScore,
    }))
    .sort((a, b) => a.score - b.score)
  const best = scored[0]
  const next = scored[1]
  if (!best || !next) return undefined
  const margin = next.score - best.score
  const minMargin = scored.length === 2 ? FACE_SIGNATURE_PAIR_MIN_MARGIN : FACE_SIGNATURE_MIN_MARGIN
  if (best.score > FACE_SIGNATURE_MAX_SCORE || margin < minMargin) return undefined
  return { printing: best.printing, score: best.score, margin }
}
