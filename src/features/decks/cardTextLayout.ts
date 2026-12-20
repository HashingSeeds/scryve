import type { CardPhotoText, CardTextLine } from "../../../modules/card-text-reader"

type Size = { width: number; height: number }
type Point = { x: number; y: number }

export type ScanFraming = { view: Size; frame: Size & { x: number; y: number } }

const FRAME_MARGIN = 1.0

function circularMeanRadians(lines: CardPhotoText["lines"]) {
  let sin = 0
  let cos = 0
  for (const line of lines) {
    const radians = (line.angle * Math.PI) / 180
    sin += Math.sin(radians) * line.text.length
    cos += Math.cos(radians) * line.text.length
  }
  return Math.atan2(sin, cos)
}

// why: an upside-down card also returns angle-0 garbage lines at low confidence, which must not flip the bands.
const SCAN_CONFIDENCE_FLOOR = 0.75

/**
 * why: OCR angles follow the text, so a card held upside down reads ~180.
 * undefined means the frame had too little confident text to judge.
 */
export function cardIsUpsideDown(photo: CardPhotoText): boolean | undefined {
  const lines = [...photo.lines, ...(photo.bottomLines ?? [])].filter(
    (line) => line.confidence >= SCAN_CONFIDENCE_FLOOR,
  )
  if (lines.length < 2) return undefined
  return Math.cos(circularMeanRadians(lines)) < -0.5
}

function insideCard(cardCorners: Point[], point: Point) {
  const sides = cardCorners.map((corner, index) => {
    const next = cardCorners[(index + 1) % cardCorners.length] ?? corner
    return (next.x - corner.x) * (point.y - corner.y) - (next.y - corner.y) * (point.x - corner.x)
  })
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0)
}

function framedPieces(photo: CardPhotoText, framing: ScanFraming) {
  const sideways = photo.width > photo.height !== framing.view.width > framing.view.height
  const view = sideways ? { width: framing.view.height, height: framing.view.width } : framing.view
  const scale = Math.max(view.width / photo.width, view.height / photo.height)
  const frameCenterOffset = {
    x: (framing.frame.x + framing.frame.width / 2 - framing.view.width / 2) / scale,
    y: (framing.frame.y + framing.frame.height / 2 - framing.view.height / 2) / scale,
  }
  const half = sideways
    ? {
        x: (framing.frame.height / 2 / scale + Math.abs(frameCenterOffset.y)) * FRAME_MARGIN,
        y: (framing.frame.width / 2 / scale + Math.abs(frameCenterOffset.x)) * FRAME_MARGIN,
      }
    : {
        x: (framing.frame.width / 2 / scale) * FRAME_MARGIN,
        y: (framing.frame.height / 2 / scale) * FRAME_MARGIN,
      }
  const center = sideways
    ? { x: photo.width / 2, y: photo.height / 2 }
    : { x: photo.width / 2 + frameCenterOffset.x, y: photo.height / 2 + frameCenterOffset.y }
  const centered = photo.lines.map((line) => ({
    line,
    x: line.x + line.width / 2 - center.x,
    y: line.y + line.height / 2 - center.y,
  }))
  const { cardCorners } = photo
  const framed = cardCorners
    ? centered.filter(({ line }) =>
        insideCard(cardCorners, { x: line.x + line.width / 2, y: line.y + line.height / 2 }),
      )
    : centered.filter(({ x, y }) => Math.abs(x) <= half.x && Math.abs(y) <= half.y)
  const cardRotation = circularMeanRadians(framed.map(({ line }) => line))
  const downTheCard = ({ x, y }: { x: number; y: number }) =>
    -x * Math.sin(cardRotation) + y * Math.cos(cardRotation)
  const acrossTheCard = ({ x, y }: { x: number; y: number }) =>
    x * Math.cos(cardRotation) + y * Math.sin(cardRotation)
  return { framed, half, downTheCard, acrossTheCard }
}

/**
 * why: OCR can split a title into pieces, so a row reads as its joined pieces, then its
 * first piece alone. A phone lying flat can save the photo turned 90° from the locked portrait
 * preview, so sideways photos still match symmetrically around the photo's center.
 */
export function framedRowsFromCardTop(photo: CardPhotoText, framing: ScanFraming): string[][] {
  const { framed, downTheCard, acrossTheCard } = framedPieces(photo, framing)
  // why: a split name's last piece can be another card's name ("Leonardo, the" + "Balance").
  const rows: (typeof framed)[] = []
  for (const piece of framed.sort((a, b) => downTheCard(a) - downTheCard(b))) {
    const row = rows.at(-1)
    const first = row?.[0]
    if (
      row &&
      first &&
      Math.abs(downTheCard(piece) - downTheCard(first)) <
        Math.min(piece.line.height, first.line.height) / 2
    )
      row.push(piece)
    else rows.push([piece])
  }
  return rows.map((row) => {
    const texts = row
      .sort((a, b) => acrossTheCard(a) - acrossTheCard(b))
      .map(({ line }) => line.text)
    return texts.length > 1 ? [texts.join(" "), texts[0]] : texts
  })
}

/**
 * why: when card-corner detection falls back to full-frame OCR, `photo.bottomLines` is empty even
 * though the collector strip was already recognized near the bottom of the guide frame.
 */
export function framedLineObjectsFromCardBottom(
  photo: CardPhotoText,
  framing: ScanFraming,
): CardTextLine[] {
  const { framed, half, downTheCard } = framedPieces(photo, framing)
  if (framed.length === 0) return []
  const cutoff = half.y * 0.3
  const lower = framed.filter((piece) => downTheCard(piece) >= cutoff)
  const chosen = lower.length > 0 ? lower : framed.slice(-4)
  return chosen.sort((a, b) => downTheCard(a) - downTheCard(b)).map(({ line }) => line)
}

export function framedLinesFromCardBottom(photo: CardPhotoText, framing: ScanFraming): string[] {
  return framedLineObjectsFromCardBottom(photo, framing).map((line) => line.text)
}

export function outlinedCardInView(photo: CardPhotoText, view: Size) {
  const corners = photo.cardCorners
  if (corners?.length !== 4 || photo.width > photo.height !== view.width > view.height)
    return undefined
  const scale = Math.max(view.width / photo.width, view.height / photo.height)
  const points = corners.map(({ x, y }) => ({
    x: view.width / 2 + (x - photo.width / 2) * scale,
    y: view.height / 2 + (y - photo.height / 2) * scale,
  }))
  const edges = points.map((point, index) => {
    const next = points[(index + 1) % 4] ?? point
    return { dx: next.x - point.x, dy: next.y - point.y }
  })
  const lengths = edges.map(({ dx, dy }) => Math.hypot(dx, dy))
  const [a = 0, b = 0, c = 0, d = 0] = lengths
  const longFirst = a + c >= b + d
  const long = edges[longFirst ? 0 : 1] ?? { dx: 0, dy: 1 }
  const tilt = (Math.atan2(-long.dx, long.dy) * 180) / Math.PI
  const height = longFirst ? (a + c) / 2 : (b + d) / 2
  const width = longFirst ? (b + d) / 2 : (a + c) / 2
  const center = {
    x: points.reduce((sum, point) => sum + point.x, 0) / 4,
    y: points.reduce((sum, point) => sum + point.y, 0) / 4,
  }
  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    rotation: tilt > 90 ? tilt - 180 : tilt <= -90 ? tilt + 180 : tilt,
  }
}
