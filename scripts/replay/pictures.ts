import { readFileSync } from "node:fs"

import type { CardPicture } from "../../src/features/collection/pictureMatch"

const SIZE = 256

export function openCardPictures(path: string) {
  const file = readFileSync(path)
  const int = (index: number) => file.readInt32LE(index * 4)
  const count = int(0)
  const idsAt = (2 * count + 3) * 4
  const rows = new Int8Array(file.buffer, file.byteOffset + idsAt + int(count + 2), int(1) * SIZE)
  const rowOf = new Map(
    Array.from({ length: count }, (_, index) => [
      file.toString("utf8", idsAt + int(index + 2), idsAt + int(index + 3)),
      int(count + 3 + index),
    ]),
  )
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
