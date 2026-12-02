import Svg, { G, Path, Rect } from "react-native-svg"

export const SWORD_VIEW_BOX = 24
/** why: half of it shows past the sword's edge, about 1pt at flight size, and it lets the card show through so it traces the shape without outshining it. */
const OUTLINE_WIDTH = 1.8
const OUTLINE_OPACITY = 0.4

export function SwordShapes({ color, outline }: { color: string; outline?: string }) {
  const edge = outline
    ? ({
        stroke: outline,
        strokeWidth: OUTLINE_WIDTH,
        strokeLinejoin: "round",
      } as const)
    : undefined
  return (
    <>
      <Path d="M12 2.5 L14.1 6.4 V14.4 H9.9 V6.4 Z" fill={color} {...edge} />
      <Rect x={6.8} y={14.6} width={10.4} height={1.9} rx={0.9} fill={color} {...edge} />
      <Rect x={11.05} y={16.9} width={1.9} height={4.6} rx={0.9} fill={color} {...edge} />
    </>
  )
}

/** why: `outline` traces the sword in a second color so it stays visible over a card of its own color. */
export function Sword({ size, color, outline }: { size: number; color: string; outline?: string }) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${SWORD_VIEW_BOX} ${SWORD_VIEW_BOX}`}>
      {outline ? (
        // why: faded as one layer, so the strokes where the guard meets the blade don't stack darker.
        <G opacity={OUTLINE_OPACITY}>
          <SwordShapes color="none" outline={outline} />
        </G>
      ) : null}
      <SwordShapes color={color} />
    </Svg>
  )
}
