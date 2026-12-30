import { BORDER_REGIONS } from "./cardBorder"

type Rgb = readonly [number, number, number]

const hex = (value: number) => Math.round(value).toString(16).padStart(2, "0")

const yCbCrHex = ([r, g, b]: Rgb) =>
  hex(0.299 * r + 0.587 * g + 0.114 * b) +
  hex(128 - 0.1687 * r - 0.3313 * g + 0.5 * b) +
  hex(128 + 0.5 * r - 0.4187 * g - 0.0813 * b)

const BORDER = 0.048

export function borderSamples({
  border,
  mat,
  frame = [120, 110, 100],
  art = [190, 210, 220],
  detectedOutline = "card",
}: {
  border: Rgb
  mat: Rgb
  frame?: Rgb
  art?: Rgb
  detectedOutline?: "card" | "frame"
}): Record<string, string> {
  const inset = detectedOutline === "card" ? 0 : BORDER
  const colorAt = (depth: number) => {
    const fromCardEdge = depth + inset
    if (fromCardEdge < 0) return mat
    if (fromCardEdge < BORDER) return border
    return fromCardEdge < BORDER * 2 ? frame : art
  }
  return Object.fromEntries(
    BORDER_REGIONS.map((region) => {
      let cells = ""
      for (let row = 0; row < region.rows; row += 1) {
        for (let col = 0; col < region.cols; col += 1) {
          const u = region.left + ((region.right - region.left) * (col + 0.5)) / region.cols
          const v = region.top + ((region.bottom - region.top) * (row + 0.5)) / region.rows
          const down = 88 / 63
          const depths = {
            borderLeft: u,
            borderRight: 1 - u,
            borderTop: v * down,
            borderBottom: (1 - v) * down,
          }
          cells += yCbCrHex(colorAt(depths[region.key]))
        }
      }
      return [region.key, cells]
    }),
  )
}
