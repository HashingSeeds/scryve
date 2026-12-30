import { readFileSync } from "node:fs"

import type { CardPicture } from "../../src/features/collection/pictureMatch"

const SIZE = 256

/** Reads the same card files the app downloads, so a replay scores pictures as a phone would. */
export function openCardPictures(path: string) {
  const file = readFileSync(path)
  const count = file.readInt32LE(0)
  const idBytes = file.readInt32LE(4)
  const ids = file.toString("utf8", 8, 8 + idBytes).split("\n")
  const rows = new Int8Array(file.buffer, file.byteOffset + 8 + idBytes, count * SIZE)
  const rowOf = new Map(ids.map((id, row) => [id, row]))
  return (hex: string): CardPicture["score"] => {
    const picture = new Int8Array(Buffer.from(hex, "hex"))
    return (printingIds) =>
      printingIds.map((id) => {
        const row = rowOf.get(id)
        if (row === undefined) return undefined
        let dot = 0
        let a = 0
        let b = 0
        for (let i = 0; i < SIZE; i += 1) {
          const x = picture[i]
          const y = rows[row * SIZE + i]
          dot += x * y
          a += x * x
          b += y * y
        }
        return dot / Math.sqrt(a * b)
      })
  }
}
