// why: the mean of the last three reads steadies one blurred or glary frame.
const READS_KEPT = 3
const SAME_CARD = 0.6

export type PictureReads = { recent: Float32Array[] }

export const newPictureReads = (): PictureReads => ({ recent: [] })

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

function encode(values: Float32Array) {
  const largest = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  let hex = ""
  for (const value of values)
    hex += (Math.round((value / largest) * 127) & 255).toString(16).padStart(2, "0")
  return hex
}

/** Takes the model's numbers for this frame (signed bytes, as hex) and returns the card's numbers averaged over its latest frames. */
export function addPictureRead(reads: PictureReads, picture: string | undefined) {
  const values = picture ? decode(picture) : undefined
  if (!values) return undefined
  const last = reads.recent.at(-1)
  const likeness = last ? last.reduce((sum, value, i) => sum + value * values[i], 0) : 1
  reads.recent = likeness < SAME_CARD ? [values] : [...reads.recent.slice(1 - READS_KEPT), values]
  return encode(values.map((_, i) => reads.recent.reduce((sum, read) => sum + read[i], 0)))
}
