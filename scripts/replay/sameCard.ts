// why: mirrors CardSameCard.swift and CardSameCard.kt. Older recordings have no art thumbnail, so they use the picture fingerprint fallback.
const SAME_CARD_ART_SAME = 0.82
const SAME_CARD_ART_DIFFERENT = 0.3
const SAME_CARD_PICTURE = 0.5

export type SameCardReference = { picture?: string; art?: string }

function pictureSimilarity(a: string | undefined, b: string | undefined) {
  if (!a || !b || a.length !== 512 || b.length !== 512) return 0
  let dot = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < 256; i += 1) {
    const x = Number.parseInt(a.slice(i * 2, i * 2 + 2), 16)
    const y = Number.parseInt(b.slice(i * 2, i * 2 + 2), 16)
    const sx = x > 127 ? x - 256 : x
    const sy = y > 127 ? y - 256 : y
    dot += sx * sy
    aa += sx * sx
    bb += sy * sy
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0
}

function artSimilarity(a: string | undefined, b: string | undefined) {
  if (!a || !b || a.length !== b.length || a.length !== 16 * 12 * 3 * 2) return undefined
  const values = (hex: string) =>
    Array.from({ length: hex.length / 2 }, (_, index) =>
      Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
    )
  const x = values(a)
  const y = values(b)
  const cells = x.length / 3
  const meanX = [0, 0, 0]
  const meanY = [0, 0, 0]
  for (let cell = 0; cell < cells; cell += 1)
    for (let channel = 0; channel < 3; channel += 1) {
      meanX[channel] += x[cell * 3 + channel]
      meanY[channel] += y[cell * 3 + channel]
    }
  for (let channel = 0; channel < 3; channel += 1) {
    meanX[channel] /= cells
    meanY[channel] /= cells
  }
  let dot = 0
  let aa = 0
  let bb = 0
  for (let cell = 0; cell < cells; cell += 1)
    for (let channel = 0; channel < 3; channel += 1) {
      const dx = x[cell * 3 + channel] - meanX[channel]
      const dy = y[cell * 3 + channel] - meanY[channel]
      dot += dx * dy
      aa += dx * dx
      bb += dy * dy
    }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0
}

export function isSameCardFrame(reference: SameCardReference, frame: SameCardReference) {
  if (reference.art && frame.art) {
    const art = artSimilarity(reference.art, frame.art)
    if (art !== undefined) {
      if (art >= SAME_CARD_ART_SAME) return true
      if (art <= SAME_CARD_ART_DIFFERENT) return false
    }
  }
  return pictureSimilarity(reference.picture, frame.picture) >= SAME_CARD_PICTURE
}

export type HeldSameCard = { key: string | undefined; value: SameCardReference }

export function nextSameCardReference(
  current: HeldSameCard | undefined,
  stepKind: string,
  heldKey: string | undefined,
  frame: { picture?: string; art?: string },
): HeldSameCard | undefined {
  if (stepKind === "held" && heldKey && frame.picture)
    return {
      key: heldKey,
      value: { picture: frame.picture, ...(frame.art ? { art: frame.art } : {}) },
    }
  return current?.key === heldKey ? current : undefined
}
