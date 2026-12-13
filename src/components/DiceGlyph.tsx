import Svg, { Path } from "react-native-svg"

import type { BagDie, DiceTool } from "@/features/game/dice"

import { DIE_FACES, DIE_SHAPES, POUCH_PATH } from "./tableGlyphs"

/** why: the pouch's ink spans 13.9 of its 16-unit box, so the box grows until the ink is `inkHeight` tall. */
export function DiceBagGlyph({ inkHeight, color }: { inkHeight: number; color: string }) {
  const size = (inkHeight * 16) / 13.9
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Path d={POUCH_PATH} fill={color} />
    </Svg>
  )
}

export function DieFace({ tool, size, color }: { tool: DiceTool; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={DIE_FACES[tool]} fill={color} fillRule="evenodd" />
    </Svg>
  )
}

// why: subtle inner facet chords give oversized roll-off dice a sculpted polyhedral silhouette without cluttering the number in the middle.
const DIE_FACETS: Partial<Record<BagDie, string>> = {
  d20: "M12 1.2 12 4.3 M21.4 6.6 18.6 8.2 M21.4 17.4 18.6 15.8 M12 22.8 12 19.7 M2.6 17.4 5.4 15.8 M2.6 6.6 5.4 8.2 M12 4.3 18.6 8.2 18.6 15.8 12 19.7 5.4 15.8 5.4 8.2 Z",
  d12: "M12 1.8 12 4.6 M22.5 9.4 19.6 10.3 M18.5 21.8 16.8 19.4 M5.5 21.8 7.2 19.4 M1.5 9.4 4.4 10.3 M12 4.6 19.6 10.3 16.8 19.4 7.2 19.4 4.4 10.3 Z",
  d8: "M12 1.3 12 4.6 M22.7 12 19.4 12 M12 22.7 12 19.4 M1.3 12 4.6 12 M12 4.6 19.4 12 12 19.4 4.6 12 Z",
}

// why: viewBox adds a 2-unit bleed around the 0..24 polygon so thick strokes never clip at the SVG edges.
export function DieShell({
  die,
  size,
  fill = "none",
  stroke,
  strokeWidth = 1.5,
  facetColor,
}: {
  die: BagDie
  size: number
  fill?: string
  stroke?: string
  strokeWidth?: number
  facetColor?: string
}) {
  const facets = facetColor ? DIE_FACETS[die] : undefined
  return (
    <Svg width={size} height={size} viewBox="-2 -2 28 28">
      <Path
        d={DIE_SHAPES[die]}
        fill={fill}
        stroke={stroke}
        strokeWidth={stroke ? strokeWidth : 0}
        strokeLinejoin="round"
      />
      {facets ? (
        <Path
          d={facets}
          fill="none"
          stroke={facetColor}
          strokeWidth={0.75}
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  )
}
