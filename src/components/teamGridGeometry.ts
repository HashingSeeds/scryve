import type { LifeCardMenuCorner, LifeCardMenuEdge } from "./playerCardTypes"
import {
  CONTENT_EDGES,
  getPlayerGridLayout,
  getPlayerGridMenuAnchor,
  getPlayerGridRowFlex,
  getPlayerGridRows,
  getPlayerSlotFacings,
} from "./playerGridLayout"

type GridLayout = ReturnType<typeof getPlayerGridLayout>

export function teamGridLayout(input: Parameters<typeof getPlayerGridLayout>[0]): GridLayout {
  const layout = getPlayerGridLayout(input)
  if (input.playerCount !== 2 || layout.layout !== "two-stacked") return layout
  return { ...layout, layout: "two-side-by-side", columnCount: 2, rowCount: 1 }
}

export interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

export function panelBoxes(
  rows: readonly (readonly (number | null)[])[],
  rowFlexes: readonly number[],
) {
  const total = rowFlexes.reduce((sum, flex) => sum + flex, 0)
  const boxes = new Map<number, Box>()
  let top = 0
  rows.forEach((row, rowIndex) => {
    const bottom = top + rowFlexes[rowIndex] / total
    row.forEach((slot, column) => {
      if (slot !== null)
        boxes.set(slot, {
          x0: column / row.length,
          x1: (column + 1) / row.length,
          y0: top,
          y1: bottom,
        })
    })
    top = bottom
  })
  return boxes
}

const NEAR = 0.01
const near = (a: number, b: number) => Math.abs(a - b) < NEAR

export function menuPlacementAt(
  box: Box,
  anchor: { x: number; y: number },
): { corner?: LifeCardMenuCorner; edgeCenter?: LifeCardMenuEdge } {
  const x = near(anchor.x, box.x0) ? "Left" : near(anchor.x, box.x1) ? "Right" : undefined
  const y = near(anchor.y, box.y0) ? "top" : near(anchor.y, box.y1) ? "bottom" : undefined
  if (x && y) return { corner: `${y}${x}` }
  if (y && near(anchor.x, (box.x0 + box.x1) / 2)) return { edgeCenter: y }
  if (x && near(anchor.y, (box.y0 + box.y1) / 2))
    return { edgeCenter: x === "Left" ? "left" : "right" }
  return {}
}

/** why: mirrors LifeCard, which drops a team zone's mode control from its turn chip when the pentagon is centered on the zone's top edge; the seam carries the control exactly then, or it shows twice or not at all. */
export function teamChipCrowded(teamCount: number, layout: GridLayout, slot: number) {
  const rows = getPlayerGridRows(teamCount, layout)
  const panel = panelBoxes(
    rows,
    rows.map((row) => getPlayerGridRowFlex(row, layout)),
  ).get(slot)
  const rotation = getPlayerSlotFacings(teamCount, layout)[slot]
  if (!panel || rotation === undefined) return false
  const { edgeCenter } = menuPlacementAt(panel, getPlayerGridMenuAnchor(teamCount, layout))
  return edgeCenter === CONTENT_EDGES[rotation].top
}

export const teamPanelCompact = (layout: GridLayout, teamCount: number) =>
  layout.compact || teamCount >= 3
