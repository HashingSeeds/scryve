export const SHINE_COLUMNS = 20
export const SHINE_ROWS = 28

const CELLS = SHINE_COLUMNS * SHINE_ROWS
const LOOK_MS = 4_000
const MS_BETWEEN_GRIDS = 240
const MIN_GRIDS = 8
const MS_BETWEEN_CHECKS = 700
const FIT_ROUNDS = 3
// why: under the phone's light, 38 Magic cards in one dark room, each seen for up to a minute or more: all 8 foils passed both and no nonfoil did.
const WIDE_SHIFT = 0.24
const RAINBOW_SHIFT = 0.05

// why: the card's edge and the table behind it change with every small slip of the outline.
const INNER_CELLS = Array.from({ length: CELLS }, (_, cell) => cell).filter((cell) => {
  const row = Math.floor(cell / SHINE_COLUMNS)
  const column = cell % SHINE_COLUMNS
  return row >= 2 && row < SHINE_ROWS - 2 && column >= 2 && column < SHINE_COLUMNS - 2
})

type Grid = { at: number; values: Float32Array }
export type ShineWatch = { card?: number; grids: Grid[]; checkedAt: number }

export const newShineWatch = (): ShineWatch => ({ grids: [], checkedAt: 0 })

function decode(hex: string) {
  if (hex.length !== CELLS * 6) return undefined
  const values = new Float32Array(INNER_CELLS.length * 3)
  INNER_CELLS.forEach((cell, index) => {
    for (let channel = 0; channel < 3; channel += 1) {
      const start = (cell * 3 + channel) * 2
      values[index * 3 + channel] = Number.parseInt(hex.slice(start, start + 2), 16) / 255
    }
  })
  return values
}

function quantile(values: Float32Array, share: number) {
  const sorted = values.slice().sort()
  return sorted[Math.round((sorted.length - 1) * share)]
}

/** Each cell's color once the usual picture, the exposure and its overall brightness are taken out, so mostly shine. */
function shineOver(usual: Float32Array, values: Float32Array) {
  const cells = values.length / 3
  const shine = new Float32Array(values.length)
  const brightness = new Float32Array(cells)
  let limit = Number.POSITIVE_INFINITY
  for (let round = 0; round < FIT_ROUNDS; round += 1) {
    const kept = brightness.map((value) => (value <= limit ? 1 : 0))
    brightness.fill(0)
    for (let channel = 0; channel < 3; channel += 1) {
      let count = 0
      let sumX = 0
      let sumY = 0
      let sumXY = 0
      let sumXX = 0
      for (let cell = 0; cell < cells; cell += 1) {
        if (!kept[cell]) continue
        const x = usual[cell * 3 + channel]
        const y = values[cell * 3 + channel]
        count += 1
        sumX += x
        sumY += y
        sumXY += x * y
        sumXX += x * x
      }
      const spread = sumXX - (sumX * sumX) / count
      const gain = spread > 0 ? (sumXY - (sumX * sumY) / count) / spread : 1
      const offset = (sumY - gain * sumX) / count
      for (let cell = 0; cell < cells; cell += 1) {
        const at = cell * 3 + channel
        shine[at] = values[at] - usual[at] * gain - offset
        brightness[cell] += shine[at] / 3
      }
    }
    // why: glare only adds light, so the brightest cells must not set the exposure.
    limit = quantile(brightness, 0.7)
  }
  const contrast = Math.max(quantile(values, 0.9) - quantile(values, 0.1), 0.08)
  for (let i = 0; i < shine.length; i += 1)
    shine[i] = (shine[i] - brightness[Math.floor(i / 3)]) / contrast
  return shine
}

/** How far the card's colors move over a look, and how much of that goes round the rainbow instead of back and forth as glare does. */
export function measureShine(grids: readonly Float32Array[]) {
  const cells = grids[0].length / 3
  const usual = new Float32Array(cells * 3)
  const moment = new Float32Array(grids.length)
  for (let i = 0; i < usual.length; i += 1) {
    for (let frame = 0; frame < grids.length; frame += 1) moment[frame] = grids[frame][i]
    moment.sort()
    usual[i] = moment[grids.length >> 1]
  }
  const frames = grids.map((grid) => shineOver(usual, grid))
  const shifts = new Float32Array(cells)
  let rainbow = 0
  for (let cell = 0; cell < cells; cell += 1) {
    // why: three color channels that sum to zero vary along two axes, so red against green and both against blue hold all of it.
    let a = 0
    let b = 0
    let aa = 0
    let bb = 0
    let ab = 0
    for (const shine of frames) {
      const red = shine[cell * 3]
      const green = shine[cell * 3 + 1]
      const across = red - green
      const along = (red + green - 2 * shine[cell * 3 + 2]) / Math.sqrt(3)
      a += across
      b += along
      aa += across * across
      bb += along * along
      ab += across * along
    }
    const n = frames.length
    const varA = aa / n - (a / n) ** 2
    const varB = bb / n - (b / n) ** 2
    const both = ab / n - (a / n) * (b / n)
    shifts[cell] = Math.sqrt((varA + varB) / 2)
    rainbow += Math.sqrt(
      Math.max((varA + varB) / 2 - Math.sqrt(((varA - varB) / 2) ** 2 + both ** 2), 0),
    )
  }
  return { shift: quantile(shifts, 0.9), rainbow: rainbow / cells }
}

/** Adds a frame that read as the given scanned card, and says whether that card has shone like a foil over the last few seconds. */
export function watchShine(
  watch: ShineWatch,
  card: number,
  colors: string | undefined,
  now: number,
): boolean {
  if (watch.card !== card) {
    watch.card = card
    watch.grids = []
    watch.checkedAt = 0
  }
  const last = watch.grids.at(-1)
  if (!colors || (last && now - last.at < MS_BETWEEN_GRIDS)) return false
  const values = decode(colors)
  if (!values) return false
  watch.grids = [...watch.grids.filter((grid) => now - grid.at <= LOOK_MS), { at: now, values }]
  if (watch.grids.length < MIN_GRIDS || now - watch.checkedAt < MS_BETWEEN_CHECKS) return false
  watch.checkedAt = now
  const { shift, rainbow } = measureShine(watch.grids.map((grid) => grid.values))
  return shift >= WIDE_SHIFT && rainbow >= RAINBOW_SHIFT
}
