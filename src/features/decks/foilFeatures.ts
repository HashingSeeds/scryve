import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { matchesVariantHint } from "./cardScan"
import { FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS, faceGridFromHex } from "./faceSignature"
import type { CardFinish } from "../../../convex/lib/cardPricing"

export type AutoFinishLabelSource = "foil_star" | "variant_tag" | "single_finish"

export type AutoFinishLabel = {
  source: AutoFinishLabelSource
  printingId?: string
  finish: CardFinish
  hasVariant: boolean
}

export function resolveAutoFinishLabel({
  printing,
  finish,
  hasVariant,
  foilStarSeen,
  variantHint,
  finishChoiceCount,
  printingConfirmed,
}: {
  printing?: Pick<CatalogPrinting, "printingId" | "finishes" | "variant">
  finish: CardFinish
  hasVariant: boolean
  foilStarSeen: boolean
  variantHint?: string
  finishChoiceCount: number
  printingConfirmed: boolean
}): AutoFinishLabel | undefined {
  const source: AutoFinishLabelSource | undefined =
    foilStarSeen && finish === "foil"
      ? "foil_star"
      : variantHint &&
          printing &&
          matchesVariantHint(printing.variant, variantHint) &&
          finish === "foil"
        ? "variant_tag"
        : printing && printing.finishes.length === 1 && finishChoiceCount === 1 && printingConfirmed
          ? "single_finish"
          : undefined
  return source
    ? {
        source,
        printingId: printing?.printingId,
        finish,
        hasVariant,
      }
    : undefined
}

const COLS = FACE_SIGNATURE_COLS
const ROWS = FACE_SIGNATURE_ROWS
const CELL_COUNT = COLS * ROWS
export const MAX_FOIL_SAMPLE_FRAMES = 16
const MAX_CORNER_DISPLACEMENT_PCT = 25
const GLARE_ABS_LUMA = 235
const GLARE_REL_DELTA = 55

type Point = { x: number; y: number }

const ART_CELLS: number[] = []
const BODY_CELLS: number[] = []
const BORDER_CELLS: number[] = []
const BADGE_CELLS: number[] = []
const BADGE_REF_CELLS: number[] = []

for (let row = 0; row < ROWS; row += 1) {
  for (let col = 0; col < COLS; col += 1) {
    const index = row * COLS + col
    if (row <= 1 || row >= ROWS - 2 || col <= 1 || col >= COLS - 2) {
      BORDER_CELLS.push(index)
    }
    if (row >= 4 && row <= 15 && col >= 2 && col <= 21) {
      ART_CELLS.push(index)
    } else if (row >= 17 && row <= 28 && col >= 2 && col <= 21) {
      BODY_CELLS.push(index)
    }
    if (row >= 29 && row <= 30 && col >= 1 && col <= 4) {
      BADGE_CELLS.push(index)
    } else if (row >= 29 && row <= 30 && col >= 5 && col <= 11) {
      BADGE_REF_CELLS.push(index)
    }
  }
}

export type FoilFeatureSummary = {
  sample_frames: number
  card_tilt_x10: number
  art_luma_mean: number
  body_luma_mean: number
  border_luma_mean: number
  art_luma_std: number
  body_luma_std: number
  art_glare_permille: number
  body_glare_permille: number
  border_glare_permille: number
  art_p95_p50: number
  body_p95_p50: number
  art_grad_mean: number
  body_grad_mean: number
  art_flicker_x10: number
  body_flicker_x10: number
  border_flicker_x10: number
  art_flicker_p90_x10: number
  body_flicker_p90_x10: number
  badge_luma: number
  badge_ref_luma: number
  used_torch: boolean
}

export type FoilFeatureAccumulator = {
  frames: number
  usedTorch: boolean
  prevCentered?: Float32Array
  prevCorners?: readonly Point[]
  minCentered?: Float32Array
  maxCentered?: Float32Array
  artLumaMeans: number[]
  bodyLumaMeans: number[]
  borderLumaMeans: number[]
  artLumaStds: number[]
  bodyLumaStds: number[]
  artGlareMax: number
  bodyGlareMax: number
  borderGlareMax: number
  artP95P50Max: number
  bodyP95P50Max: number
  artGradMeans: number[]
  bodyGradMeans: number[]
  badgeLumas: number[]
  badgeRefLumas: number[]
  pairCount: number
  tiltPctSum: number
  tiltPairCount: number
  artFlickerSum: number
  bodyFlickerSum: number
  borderFlickerSum: number
}

export function newFoilFeatureAccumulator(): FoilFeatureAccumulator {
  return {
    frames: 0,
    usedTorch: false,
    artLumaMeans: [],
    bodyLumaMeans: [],
    borderLumaMeans: [],
    artLumaStds: [],
    bodyLumaStds: [],
    artGlareMax: 0,
    bodyGlareMax: 0,
    borderGlareMax: 0,
    artP95P50Max: 0,
    bodyP95P50Max: 0,
    artGradMeans: [],
    bodyGradMeans: [],
    badgeLumas: [],
    badgeRefLumas: [],
    pairCount: 0,
    tiltPctSum: 0,
    tiltPairCount: 0,
    artFlickerSum: 0,
    bodyFlickerSum: 0,
    borderFlickerSum: 0,
  }
}

function uprightGrid(signature: string, upsideDown: boolean): number[] | undefined {
  const cells = faceGridFromHex(signature)
  if (!cells || cells.length !== CELL_COUNT) return undefined
  if (!upsideDown) return cells
  const rotated = new Array<number>(CELL_COUNT)
  for (let i = 0; i < CELL_COUNT; i += 1) {
    rotated[i] = cells[CELL_COUNT - 1 - i] ?? 0
  }
  return rotated
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[index] ?? 0
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

function zoneStats(grid: readonly number[], indices: readonly number[]) {
  const n = indices.length
  if (n === 0) return { mean: 0, std: 0, glarePermille: 0, p95P50: 0 }
  let sum = 0
  const values = new Array<number>(n)
  for (let i = 0; i < n; i += 1) {
    const value = grid[indices[i]!] ?? 0
    values[i] = value
    sum += value
  }
  const mean = sum / n
  let variance = 0
  let glareCount = 0
  const relThreshold = mean + GLARE_REL_DELTA
  for (let i = 0; i < n; i += 1) {
    const value = values[i]!
    const diff = value - mean
    variance += diff * diff
    if (value >= GLARE_ABS_LUMA || value >= relThreshold) glareCount += 1
  }
  values.sort((a, b) => a - b)
  return {
    mean,
    std: Math.sqrt(variance / n),
    glarePermille: (glareCount / n) * 1000,
    p95P50: Math.max(0, percentile(values, 0.95) - percentile(values, 0.5)),
  }
}

function boxGradientMean(
  grid: readonly number[],
  rowStart: number,
  rowEnd: number,
  colStart: number,
  colEnd: number,
): number {
  let sum = 0
  let count = 0
  for (let row = rowStart; row < rowEnd; row += 1) {
    for (let col = colStart; col < colEnd; col += 1) {
      const idx = row * COLS + col
      const curr = grid[idx] ?? 0
      const right = grid[idx + 1] ?? curr
      const down = grid[idx + COLS] ?? curr
      sum += (Math.abs(right - curr) + Math.abs(down - curr)) * 0.5
      count += 1
    }
  }
  return count > 0 ? sum / count : 0
}

function cornerDisplacementPct(prev: readonly Point[], curr: readonly Point[]): number | undefined {
  if (prev.length !== 4 || curr.length !== 4) return undefined
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  const cardWidth = (dist(curr[0]!, curr[1]!) + dist(curr[3]!, curr[2]!)) * 0.5
  if (!Number.isFinite(cardWidth) || cardWidth <= 1) return undefined
  let moveSum = 0
  for (let i = 0; i < 4; i += 1) {
    moveSum += dist(prev[i]!, curr[i]!)
  }
  return (moveSum / 4 / cardWidth) * 100
}

function meanZoneDelta(prev: Float32Array, curr: Float32Array, indices: readonly number[]): number {
  if (indices.length === 0) return 0
  let sum = 0
  for (let i = 0; i < indices.length; i += 1) {
    const idx = indices[i]!
    sum += Math.abs((curr[idx] ?? 0) - (prev[idx] ?? 0))
  }
  return sum / indices.length
}

function zoneRangeP90(
  minCentered: Float32Array | undefined,
  maxCentered: Float32Array | undefined,
  indices: readonly number[],
): number {
  if (!minCentered || !maxCentered || indices.length === 0) return 0
  const ranges = new Array<number>(indices.length)
  for (let i = 0; i < indices.length; i += 1) {
    const idx = indices[i]!
    ranges[i] = Math.max(0, (maxCentered[idx] ?? 0) - (minCentered[idx] ?? 0))
  }
  ranges.sort((a, b) => a - b)
  return percentile(ranges, 0.9)
}

export function observeFoilFrame(
  acc: FoilFeatureAccumulator,
  input: {
    signature?: string
    upsideDown: boolean
    cardCorners?: readonly Point[]
    usedTorch?: boolean
  },
): boolean {
  if (acc.frames >= MAX_FOIL_SAMPLE_FRAMES || !input.signature) return false
  const grid = uprightGrid(input.signature, input.upsideDown)
  if (!grid) return false

  acc.frames += 1
  if (input.usedTorch) acc.usedTorch = true

  const art = zoneStats(grid, ART_CELLS)
  const body = zoneStats(grid, BODY_CELLS)
  const border = zoneStats(grid, BORDER_CELLS)
  const badge = zoneStats(grid, BADGE_CELLS)
  const badgeRef = zoneStats(grid, BADGE_REF_CELLS)

  acc.artLumaMeans.push(art.mean)
  acc.bodyLumaMeans.push(body.mean)
  acc.borderLumaMeans.push(border.mean)
  acc.artLumaStds.push(art.std)
  acc.bodyLumaStds.push(body.std)
  if (art.glarePermille > acc.artGlareMax) acc.artGlareMax = art.glarePermille
  if (body.glarePermille > acc.bodyGlareMax) acc.bodyGlareMax = body.glarePermille
  if (border.glarePermille > acc.borderGlareMax) acc.borderGlareMax = border.glarePermille
  if (art.p95P50 > acc.artP95P50Max) acc.artP95P50Max = art.p95P50
  if (body.p95P50 > acc.bodyP95P50Max) acc.bodyP95P50Max = body.p95P50
  acc.artGradMeans.push(boxGradientMean(grid, 4, 15, 2, 21))
  acc.bodyGradMeans.push(boxGradientMean(grid, 17, 28, 2, 21))
  acc.badgeLumas.push(badge.mean)
  acc.badgeRefLumas.push(badgeRef.mean)

  let globalSum = 0
  for (let i = 0; i < CELL_COUNT; i += 1) globalSum += grid[i] ?? 0
  const globalMean = globalSum / CELL_COUNT
  const centered = new Float32Array(CELL_COUNT)
  for (let i = 0; i < CELL_COUNT; i += 1) centered[i] = (grid[i] ?? 0) - globalMean

  const displacement =
    acc.prevCorners && input.cardCorners
      ? cornerDisplacementPct(acc.prevCorners, input.cardCorners)
      : undefined
  const hugeJump = displacement !== undefined && displacement > MAX_CORNER_DISPLACEMENT_PCT

  if (!acc.minCentered || !acc.maxCentered) {
    acc.minCentered = new Float32Array(centered)
    acc.maxCentered = new Float32Array(centered)
  } else if (!hugeJump) {
    for (let i = 0; i < CELL_COUNT; i += 1) {
      const value = centered[i]!
      if (value < acc.minCentered[i]!) acc.minCentered[i] = value
      if (value > acc.maxCentered[i]!) acc.maxCentered[i] = value
    }
  }

  if (acc.prevCentered && !hugeJump) {
    acc.pairCount += 1
    acc.artFlickerSum += meanZoneDelta(acc.prevCentered, centered, ART_CELLS)
    acc.bodyFlickerSum += meanZoneDelta(acc.prevCentered, centered, BODY_CELLS)
    acc.borderFlickerSum += meanZoneDelta(acc.prevCentered, centered, BORDER_CELLS)
    if (displacement !== undefined) {
      acc.tiltPctSum += displacement
      acc.tiltPairCount += 1
    }
  }

  acc.prevCentered = centered
  acc.prevCorners = input.cardCorners
  return true
}

const roundNonNeg = (value: number) => Math.max(0, Math.round(value))

export function summarizeFoilFeatures(acc: FoilFeatureAccumulator): FoilFeatureSummary | undefined {
  if (acc.frames === 0) return undefined
  const pairs = acc.pairCount
  return {
    sample_frames: acc.frames,
    card_tilt_x10:
      acc.tiltPairCount > 0 ? roundNonNeg((acc.tiltPctSum / acc.tiltPairCount) * 10) : 0,
    art_luma_mean: roundNonNeg(median(acc.artLumaMeans)),
    body_luma_mean: roundNonNeg(median(acc.bodyLumaMeans)),
    border_luma_mean: roundNonNeg(median(acc.borderLumaMeans)),
    art_luma_std: roundNonNeg(median(acc.artLumaStds)),
    body_luma_std: roundNonNeg(median(acc.bodyLumaStds)),
    art_glare_permille: roundNonNeg(acc.artGlareMax),
    body_glare_permille: roundNonNeg(acc.bodyGlareMax),
    border_glare_permille: roundNonNeg(acc.borderGlareMax),
    art_p95_p50: roundNonNeg(acc.artP95P50Max),
    body_p95_p50: roundNonNeg(acc.bodyP95P50Max),
    art_grad_mean: roundNonNeg(median(acc.artGradMeans)),
    body_grad_mean: roundNonNeg(median(acc.bodyGradMeans)),
    art_flicker_x10: pairs > 0 ? roundNonNeg((acc.artFlickerSum / pairs) * 10) : 0,
    body_flicker_x10: pairs > 0 ? roundNonNeg((acc.bodyFlickerSum / pairs) * 10) : 0,
    border_flicker_x10: pairs > 0 ? roundNonNeg((acc.borderFlickerSum / pairs) * 10) : 0,
    art_flicker_p90_x10:
      pairs > 0 ? roundNonNeg(zoneRangeP90(acc.minCentered, acc.maxCentered, ART_CELLS) * 10) : 0,
    body_flicker_p90_x10:
      pairs > 0 ? roundNonNeg(zoneRangeP90(acc.minCentered, acc.maxCentered, BODY_CELLS) * 10) : 0,
    badge_luma: roundNonNeg(median(acc.badgeLumas)),
    badge_ref_luma: roundNonNeg(median(acc.badgeRefLumas)),
    used_torch: acc.usedTorch,
  }
}
