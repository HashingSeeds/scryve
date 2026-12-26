export type CardBorder = "black" | "white"

export interface CardScanColorRegion {
  readonly key: string
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  readonly cols: number
  readonly rows: number
}

type Color = { y: number; cb: number; cr: number }

const ACROSS = 20
const ALONG = 12
const REACH = 0.1
const CARD_ASPECT = 63 / 88
const WIDTH = { cols: ACROSS, rows: ALONG, top: 0.12, bottom: 0.88 }
const HEIGHT = { cols: ALONG, rows: ACROSS, left: 0.12, right: 0.88 }

// why: the detector outlines either the card's edge or the frame inside its border, so each side samples both ways from the outline. One step is 1% of the card's width.
export const BORDER_REGIONS = [
  { key: "borderLeft", left: -REACH, right: REACH, ...WIDTH },
  { key: "borderRight", left: 1 - REACH, right: 1 + REACH, ...WIDTH },
  { key: "borderTop", top: -REACH * CARD_ASPECT, bottom: REACH * CARD_ASPECT, ...HEIGHT },
  { key: "borderBottom", top: 1 - REACH * CARD_ASPECT, bottom: 1 + REACH * CARD_ASPECT, ...HEIGHT },
] as const satisfies readonly CardScanColorRegion[]

type BorderRegion = (typeof BORDER_REGIONS)[number]

function linesInward({ key }: BorderRegion, hex: string): Color[][] {
  const colorAt = (cell: number): Color => ({
    y: parseInt(hex.slice(cell * 6, cell * 6 + 2), 16),
    cb: parseInt(hex.slice(cell * 6 + 2, cell * 6 + 4), 16),
    cr: parseInt(hex.slice(cell * 6 + 4, cell * 6 + 6), 16),
  })
  const upright = key === "borderLeft" || key === "borderRight"
  const lines = Array.from({ length: ALONG }, (_, along) =>
    Array.from({ length: ACROSS }, (_unused, across) =>
      colorAt(upright ? along * ACROSS + across : across * ALONG + along),
    ),
  )
  return key === "borderRight" || key === "borderBottom"
    ? lines.map((line) => line.reverse())
    : lines
}

// why: a printed border is about 5% of the card's width, so four even steps sit inside it with a blurred step on either side.
const STRIP = 4
const FIRST_START = 3
const LAST_START = 11
const MAX_SPREAD = 0.18
const MIN_EDGE = 1.2
const MIN_EDGE_CHROMA = 24
const MAX_NEUTRAL_CHROMA = 36
const BLACK_BELOW = 0.62
const WHITE_ABOVE = 1.35
const MIN_VOTES = 8
const MIN_AGREEMENT = 0.85
const MIN_SIDES = 2
const MIN_SIDE_VOTES = 3

// why: shadow and glare move brightness more than ink does, so brightness is only compared between neighbors, and the offset keeps near-black pairs from looking far apart.
const brightnessRatio = (a: number, b: number) => (a + 12) / (b + 12)

function averageColor(cells: readonly Color[]): Color {
  const total = cells.reduce((sum, c) => ({ y: sum.y + c.y, cb: sum.cb + c.cb, cr: sum.cr + c.cr }))
  return { y: total.y / cells.length, cb: total.cb / cells.length, cr: total.cr / cells.length }
}

function* evenStripsFromOutside(line: readonly Color[]) {
  for (let start = FIRST_START; start <= LAST_START; start += 1) {
    const cells = line.slice(start, start + STRIP)
    const brightness = cells.map((cell) => cell.y)
    const strip = averageColor(cells)
    const spread = Math.max(...brightness) - Math.min(...brightness)
    if (spread > Math.max(9, strip.y * MAX_SPREAD)) continue
    const outside = line[start - 2]
    const inside = line[start + STRIP + 1]
    const edge = brightnessRatio(outside.y, strip.y)
    const edgeChroma = Math.abs(outside.cb - strip.cb) + Math.abs(outside.cr - strip.cr)
    if (edge > MIN_EDGE || edge < 1 / MIN_EDGE || edgeChroma > MIN_EDGE_CHROMA)
      yield { strip, inside }
  }
}

function lineBorder(line: readonly Color[]): CardBorder | undefined {
  for (const { strip, inside } of evenStripsFromOutside(line)) {
    if (Math.abs(strip.cb - 128) + Math.abs(strip.cr - 128) > MAX_NEUTRAL_CHROMA) continue
    const againstFrame = brightnessRatio(strip.y, inside.y)
    if (againstFrame < BLACK_BELOW) return "black"
    if (againstFrame > WHITE_ABOVE) return "white"
  }
  return undefined
}

export function readCardBorder(
  regionColors: Record<string, string> | undefined,
): CardBorder | undefined {
  const sides = BORDER_REGIONS.map((region) => {
    const hex = regionColors?.[region.key]
    if (hex?.length !== ACROSS * ALONG * 6) return []
    return linesInward(region, hex).flatMap((line) => lineBorder(line) ?? [])
  })
  const votes = sides.flat()
  const winner =
    votes.filter((vote) => vote === "black").length * 2 > votes.length ? "black" : "white"
  const agreeing = sides.map((side) => side.filter((vote) => vote === winner).length)
  const total = agreeing.reduce((sum, count) => sum + count, 0)
  const clear =
    total >= MIN_VOTES &&
    total >= votes.length * MIN_AGREEMENT &&
    agreeing.filter((count) => count >= MIN_SIDE_VOTES).length >= MIN_SIDES
  return clear ? winner : undefined
}
