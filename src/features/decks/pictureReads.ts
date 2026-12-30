// why: the mean of the three clearest views settles copies that differ by one small symbol, which a blurred or glary view gets wrong.
const VIEWS_KEPT = 3
const VIEW_LASTS_MS = 3_000
const SAME_CARD = 0.45

type View = { at: number; clarity: number; values: Float32Array }
export type PictureReads = { views: View[] }

export const newPictureReads = (): PictureReads => ({ views: [] })

function decode(hex: string) {
  const values = new Float32Array(hex.length / 2)
  let squares = 0
  for (let i = 0; i < values.length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    values[i] = byte > 127 ? byte - 256 : byte
    squares += values[i] ** 2
  }
  const length = Math.sqrt(squares)
  return length > 0 ? values.map((value) => value / length) : undefined
}

function likeness(a: Float32Array, b: Float32Array) {
  let dot = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]
    aa += a[i] * a[i]
    bb += b[i] * b[i]
  }
  return dot / Math.sqrt(aa * bb)
}

function encode(values: Float32Array) {
  const largest = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  let hex = ""
  for (const value of values)
    hex += (Math.round((value / largest) * 127) & 255).toString(16).padStart(2, "0")
  return hex
}

function average(views: readonly View[]) {
  const [first] = views
  return first.values.map((_, i) => views.reduce((sum, { values }) => sum + values[i], 0))
}

/** Takes the model's numbers for this frame (signed bytes, as hex) and how closely they match any card, and returns the card's numbers averaged over its clearest recent views. */
export function addPictureRead(
  reads: PictureReads,
  picture: string | undefined,
  clarity: number,
  now: number,
) {
  const values = picture ? decode(picture) : undefined
  if (!values) return undefined
  const view = { at: now, clarity, values }
  const seen = reads.views.filter(({ at }) => now - at <= VIEW_LASTS_MS)
  const sameCard = seen.length > 0 && likeness(average(seen), values) >= SAME_CARD
  reads.views = [...(sameCard ? seen : []), view]
    .sort((a, b) => b.clarity - a.clarity)
    .slice(0, VIEWS_KEPT)
  return encode(average(reads.views))
}
