import { createContext } from "react"
import type { ViewStyle } from "react-native"
import { Easing, FadeIn, FadeOut, Keyframe, ReduceMotion } from "react-native-reanimated"

import { EDGE_TAB } from "./playerGridLayout"

export type BoardEdge = "left" | "right" | "top" | "bottom"

export interface EdgeTab {
  edge: BoardEdge
  at: number
  facing: number
  /** why: lifts a tab riding the active home-bar edge into a floating capsule clear of the indicator. */
  inset?: number
}

const { depth: TAB_DEPTH, border: TAB_BORDER } = EDGE_TAB
/** why: seats beside a tab step their corner chrome past it only while the tabs show, then slide back. */
export const EdgeTabsShownContext = createContext(false)
const TAB_ENTER_DELAY_MS = 260
const TAB_SLIDE_MS = 200

/** why: Reanimated reads reduced motion only at startup, so the live preference gates these animations instead. */
function edgeSlides(edge: BoardEdge) {
  const tuckedBy = (share: number) => ({
    transform: [
      { translateX: (edge === "left" ? -TAB_DEPTH : edge === "right" ? TAB_DEPTH : 0) * share },
      { translateY: (edge === "top" ? -TAB_DEPTH : edge === "bottom" ? TAB_DEPTH : 0) * share },
    ],
  })
  return {
    // why: web keyframes only take named ease-in curves, so the ease-out is drawn as a midpoint: an ease-out quad has three quarters of the way behind it halfway through.
    entering: new Keyframe({ 0: tuckedBy(1), 50: tuckedBy(0.25), 100: tuckedBy(0) })
      .delay(TAB_ENTER_DELAY_MS)
      .duration(TAB_SLIDE_MS)
      .reduceMotion(ReduceMotion.Never),
    exiting: new Keyframe({ 0: tuckedBy(0), 100: { ...tuckedBy(1), easing: Easing.quad } })
      .duration(TAB_SLIDE_MS)
      .reduceMotion(ReduceMotion.Never),
  }
}

export const EDGE_SLIDES = {
  left: edgeSlides("left"),
  right: edgeSlides("right"),
  top: edgeSlides("top"),
  bottom: edgeSlides("bottom"),
} satisfies Record<BoardEdge, ReturnType<typeof edgeSlides>>

/** why: a floating capsule would slide across the home-bar band if tucked outward by TAB_DEPTH, so fade it in place. */
export const FLOATING_TAB_FADE = {
  entering: FadeIn.delay(TAB_ENTER_DELAY_MS)
    .duration(TAB_SLIDE_MS)
    .reduceMotion(ReduceMotion.Never),
  exiting: FadeOut.duration(TAB_SLIDE_MS).reduceMotion(ReduceMotion.Never),
}

export function edgeTabMotion(tab: Pick<EdgeTab, "edge" | "inset">) {
  return (tab.inset ?? 0) > 0 ? FLOATING_TAB_FADE : EDGE_SLIDES[tab.edge]
}

export function edgeStyle(
  { edge, at, inset = 0 }: EdgeTab,
  {
    length: tabLength,
    depth: tabDepth,
    border = TAB_BORDER,
  }: { length: number; depth: number; border?: number },
): ViewStyle {
  // why: floating capsules draw borders on both sides of their depth, so add one border width to keep the inner readout width identical to an attached tab (36pt fits "50:00" on one line).
  const depth = inset > 0 ? tabDepth + border : tabDepth
  const radius = depth / 2
  const along = `${at * 100}%` as const
  const pill = inset > 0 ? { borderRadius: radius } : undefined
  switch (edge) {
    case "left":
      return {
        left: inset,
        top: along,
        marginTop: -tabLength / 2,
        width: depth,
        height: tabLength,
        ...(pill ?? {
          borderLeftWidth: 0,
          borderTopRightRadius: radius,
          borderBottomRightRadius: radius,
        }),
      }
    case "right":
      return {
        right: inset,
        top: along,
        marginTop: -tabLength / 2,
        width: depth,
        height: tabLength,
        ...(pill ?? {
          borderRightWidth: 0,
          borderTopLeftRadius: radius,
          borderBottomLeftRadius: radius,
        }),
      }
    case "top":
      return {
        top: inset,
        left: along,
        marginLeft: -tabLength / 2,
        width: tabLength,
        height: depth,
        ...(pill ?? {
          borderTopWidth: 0,
          borderBottomLeftRadius: radius,
          borderBottomRightRadius: radius,
        }),
      }
    case "bottom":
      return {
        bottom: inset,
        left: along,
        marginLeft: -tabLength / 2,
        width: tabLength,
        height: depth,
        ...(pill ?? {
          borderBottomWidth: 0,
          borderTopLeftRadius: radius,
          borderTopRightRadius: radius,
        }),
      }
  }
}
