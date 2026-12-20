import { ENERGY_TEMPLATE_SOURCES } from "./energySymbolTemplates"
import type { CardEnergySample } from "../../../modules/card-text-reader"

export const ENERGY_TYPES = [
  "Grass",
  "Fire",
  "Water",
  "Lightning",
  "Psychic",
  "Fighting",
  "Darkness",
  "Metal",
  "Fairy",
] as const
export type EnergyType = (typeof ENERGY_TYPES)[number]

export const ENERGY_GRIDS = {
  center: { left: 0.22, right: 0.78, top: 0.28, bottom: 0.72, cols: 20, rows: 20 },
  body: { left: 0.14, right: 0.86, top: 0.2, bottom: 0.82, cols: 12, rows: 16 },
  lower: { left: 0.14, right: 0.86, top: 0.68, bottom: 0.86, cols: 64, rows: 16 },
} as const
const GRIDS = ENERGY_GRIDS
const MAP = GRIDS.center.cols
// why: the symbol's printed size varies by era, so each template is tried at three sizes around 73% of the center box.
const TEMPLATE_BASE = Math.round(MAP * (44 / 60))
const TEMPLATE_SIZES = [38 / 44, 1, 50 / 44].map((step) => Math.round(TEMPLATE_BASE * step))
// why: the card outline is rectified, so the symbol sits within a cell of center; a wider search costs the JS thread more than it recovers.
const MAX_SHIFT = 1
// why: lighting moves lightness far more than hue; 0.35 of OpenCV's 8-bit lightness (L * 2.55) is the studied weight.
const LIGHTNESS_WEIGHT = 0.35 * 2.55

// why: one step looser reads Great Ball, Potion and Double Colorless Energy as Psychic on store recordings no unit test replays.
export const ENERGY_GATE = { combined: 0.55, shape: 0.45, margin: 0.08, lowerTexture: 0.55 }

type Lab = readonly [number, number, number]
type Maps = { dark: Float32Array; grad: Float32Array }

export type EnergyTemplateSource = { card: string; type: EnergyType; center: string; lab: Lab }

export type EnergyScore = {
  type: EnergyType
  combined: number
  shape: number
  color: number
  margin: number
}

function hexBytes(hex: unknown, length: number) {
  if (typeof hex !== "string" || hex.length !== length * 2) return undefined
  const out = new Uint8Array(length)
  const nibble = (code: number) =>
    code >= 48 && code <= 57 ? code - 48 : code >= 97 && code <= 102 ? code - 87 : -1
  for (let index = 0; index < length; index += 1) {
    const high = nibble(hex.charCodeAt(index * 2))
    const low = nibble(hex.charCodeAt(index * 2 + 1))
    if (high < 0 || low < 0) return undefined
    out[index] = (high << 4) | low
  }
  return out
}

function resample(source: Float32Array, from: number, to: number) {
  if (from === to) return source
  const out = new Float32Array(to * to)
  const ratio = from / to
  for (let y = 0; y < to; y += 1) {
    const y0 = y * ratio
    const y1 = y0 + ratio
    for (let x = 0; x < to; x += 1) {
      const x0 = x * ratio
      const x1 = x0 + ratio
      let sum = 0
      let weight = 0
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy += 1) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx += 1) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx)
          sum += source[sy * from + sx] * wx * wy
          weight += wx * wy
        }
      }
      out[y * to + x] = sum / weight
    }
  }
  return out
}

function percentile(values: Float32Array, share: number) {
  const sorted = Float32Array.from(values).sort()
  const position = (sorted.length - 1) * share
  const low = Math.floor(position)
  const high = Math.min(sorted.length - 1, low + 1)
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low)
}

function sobel(gray: Float32Array, size: number) {
  const out = new Float32Array(size * size)
  const at = (x: number, y: number) =>
    gray[Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x))]
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const gx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x - 1, y) -
        at(x - 1, y + 1)
      const gy =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x, y - 1) -
        at(x + 1, y - 1)
      out[y * size + x] = Math.sqrt(gx * gx + gy * gy)
    }
  }
  return out
}

function centerMaps(center: Uint8Array): Maps {
  const gray = Float32Array.from(center)
  const p75 = percentile(gray, 0.75)
  const dark = gray.map((value) => Math.min(1, Math.max(0, (p75 - value) / Math.max(p75, 20))))
  const grad = sobel(gray, MAP)
  const gradMax = percentile(grad, 0.98)
  if (gradMax > 1e-3)
    for (let i = 0; i < grad.length; i += 1) grad[i] = Math.min(1, grad[i] / gradMax)
  return { dark, grad }
}

function textureOverContrast(gray: Uint8Array, cols: number, rows: number) {
  let sum = 0
  let sumSq = 0
  for (const value of gray) {
    sum += value
    sumSq += value * value
  }
  const deviation = Math.sqrt(Math.max(0, sumSq / gray.length - (sum / gray.length) ** 2)) + 1e-3
  let laplacian = 0
  for (let y = 1; y < rows - 1; y += 1) {
    for (let x = 1; x < cols - 1; x += 1) {
      const at = y * cols + x
      laplacian += Math.abs(
        4 * gray[at] - gray[at - 1] - gray[at + 1] - gray[at - cols] - gray[at + cols],
      )
    }
  }
  return laplacian / ((rows - 2) * (cols - 2)) / deviation
}

function labOf(y: number, cb: number, cr: number): Lab {
  const linear = (value: number) => {
    const c = Math.min(1, Math.max(0, value / 255))
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const r = linear(y + 1.402 * (cr - 128))
  const g = linear(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128))
  const b = linear(y + 1.772 * (cb - 128))
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
  const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// why: the ring around the central orb carries the card's type color; the orb itself is mostly white and black.
function ringLab(body: Uint8Array): Lab {
  const b = GRIDS.body
  const width = (b.right - b.left) * (63 / 88)
  const height = b.bottom - b.top
  const ring: [number[], number[], number[]] = [[], [], []]
  for (let row = 0; row < b.rows; row += 1) {
    for (let col = 0; col < b.cols; col += 1) {
      const dx = ((col + 0.5) / b.cols - 0.5) * width
      const dy = ((row + 0.5) / b.rows - 0.5) * height
      if (dx * dx + dy * dy <= (0.34 * width) ** 2) continue
      const index = (row * b.cols + col) * 3
      const lab = labOf(body[index], body[index + 1], body[index + 2])
      for (let channel = 0; channel < 3; channel += 1) ring[channel].push(lab[channel])
    }
  }
  return [median(ring[0]), median(ring[1]), median(ring[2])]
}

export function energySampleParts(sample: CardEnergySample) {
  const { center: c, body: b, lower: l } = GRIDS
  const center = hexBytes(sample.center, c.cols * c.rows)
  const body = hexBytes(sample.body, b.cols * b.rows * 3)
  const lower = hexBytes(sample.lower, l.cols * l.rows)
  if (!center || !body || !lower) return undefined
  // why: Special Energy, Pokémon and Trainers print rules text below the center; a Basic Energy leaves it plain.
  return { center, lab: ringLab(body), lowerTexture: textureOverContrast(lower, l.cols, l.rows) }
}

function zeroMeanUnitNorm(map: Float32Array) {
  let mean = 0
  for (const value of map) mean += value
  mean /= map.length
  let norm = 0
  for (const value of map) norm += (value - mean) ** 2
  norm = Math.sqrt(norm)
  return map.map((value) => (norm < 1e-6 ? 0 : (value - mean) / norm))
}

type Template = { type: EnergyType; lab: Lab; scales: (Maps & { size: number })[] }

function buildTemplate(source: EnergyTemplateSource): Template {
  const center = hexBytes(source.center, MAP * MAP)
  if (!center) throw new Error(`bad ${source.type} energy template`)
  const maps = centerMaps(center)
  const offset = Math.floor((MAP - TEMPLATE_BASE) / 2)
  const crop = (map: Float32Array) => {
    const out = new Float32Array(TEMPLATE_BASE * TEMPLATE_BASE)
    for (let y = 0; y < TEMPLATE_BASE; y += 1)
      for (let x = 0; x < TEMPLATE_BASE; x += 1)
        out[y * TEMPLATE_BASE + x] = map[(y + offset) * MAP + x + offset]
    return out
  }
  const dark = crop(maps.dark)
  const grad = crop(maps.grad)
  return {
    type: source.type,
    lab: source.lab,
    scales: TEMPLATE_SIZES.map((size) => ({
      size,
      dark: zeroMeanUnitNorm(resample(dark, TEMPLATE_BASE, size)),
      grad: zeroMeanUnitNorm(resample(grad, TEMPLATE_BASE, size)),
    })),
  }
}

type Placements = { offsets: number[]; inverseSpread: Float32Array }

function placementsNearCenter(map: Float32Array, size: number): Placements {
  const middle = (MAP - size) >> 1
  const from = Math.max(0, middle - MAX_SHIFT)
  const to = Math.min(MAP - size, middle + MAX_SHIFT)
  const offsets: number[] = []
  for (let oy = from; oy <= to; oy += 1)
    for (let ox = from; ox <= to; ox += 1) offsets.push(oy * MAP + ox)
  const n = size * size
  const inverseSpread = new Float32Array(offsets.length)
  offsets.forEach((offset, index) => {
    let sum = 0
    let sumSq = 0
    for (let y = 0; y < size; y += 1) {
      const row = offset + y * MAP
      for (let x = 0; x < size; x += 1) {
        const value = map[row + x]
        sum += value
        sumSq += value * value
      }
    }
    const spread = sumSq - (sum * sum) / n
    inverseSpread[index] = spread < 1e-9 ? 0 : 1 / Math.sqrt(spread)
  })
  return { offsets, inverseSpread }
}

function bestNormalizedCorrelation(
  map: Float32Array,
  where: Placements,
  template: Float32Array,
  size: number,
) {
  let best = -1
  for (let index = 0; index < where.offsets.length; index += 1) {
    const offset = where.offsets[index]
    let cross = 0
    for (let y = 0; y < size; y += 1) {
      const row = offset + y * MAP
      const trow = y * size
      for (let x = 0; x < size; x += 1) cross += map[row + x] * template[trow + x]
    }
    const score = cross * where.inverseSpread[index]
    if (score > best) best = score
  }
  return best
}

export function scoreEnergy(
  center: Uint8Array,
  lab: Lab,
  templates: readonly EnergyTemplateSource[] = ENERGY_TEMPLATE_SOURCES,
): EnergyScore[] {
  const maps = centerMaps(center)
  const where = new Map(
    TEMPLATE_SIZES.map((size) => [
      size,
      { dark: placementsNearCenter(maps.dark, size), grad: placementsNearCenter(maps.grad, size) },
    ]),
  )
  const byType = new Map<EnergyType, Omit<EnergyScore, "type" | "margin">>()
  for (const template of builtTemplates(templates)) {
    const dL = (lab[0] - template.lab[0]) * LIGHTNESS_WEIGHT
    const da = lab[1] - template.lab[1]
    const db = lab[2] - template.lab[2]
    const color = Math.exp(-Math.sqrt(dL * dL + da * da + db * db) / 45)
    let shape = -1
    for (const scale of template.scales) {
      const placed = where.get(scale.size)!
      const dark = bestNormalizedCorrelation(maps.dark, placed.dark, scale.dark, scale.size)
      const grad = bestNormalizedCorrelation(maps.grad, placed.grad, scale.grad, scale.size)
      shape = Math.max(shape, 0.55 * dark + 0.45 * grad, 0.88 * grad)
    }
    const combined = 0.65 * shape + 0.35 * color
    const previous = byType.get(template.type)
    if (!previous || combined > previous.combined)
      byType.set(template.type, { combined, shape, color })
  }
  const ranked = [...byType].sort((a, b) => b[1].combined - a[1].combined)
  return ranked.map(([type, score], index) => ({
    type,
    ...score,
    margin: index === 0 ? score.combined - (ranked[1]?.[1].combined ?? 0) : 0,
  }))
}

const built = new WeakMap<readonly EnergyTemplateSource[], Template[]>()
function builtTemplates(sources: readonly EnergyTemplateSource[]) {
  let templates = built.get(sources)
  if (!templates) {
    templates = sources.map(buildTemplate)
    built.set(sources, templates)
  }
  return templates
}

export function basicEnergyType(
  sample: CardEnergySample,
  templates: readonly EnergyTemplateSource[] = ENERGY_TEMPLATE_SOURCES,
): EnergyType | undefined {
  const { center: c, body: b, lower: l } = GRIDS
  const lower = hexBytes(sample.lower, l.cols * l.rows)
  if (!lower || textureOverContrast(lower, l.cols, l.rows) > ENERGY_GATE.lowerTexture)
    return undefined
  const center = hexBytes(sample.center, c.cols * c.rows)
  const body = hexBytes(sample.body, b.cols * b.rows * 3)
  if (!center || !body) return undefined
  const [best] = scoreEnergy(center, ringLab(body), templates)
  return best &&
    best.combined >= ENERGY_GATE.combined &&
    best.shape >= ENERGY_GATE.shape &&
    best.margin >= ENERGY_GATE.margin
    ? best.type
    : undefined
}
