import type { PresentationDetent } from "@expo/ui/swift-ui/modifiers"

export function sheetDetents(
  contentHeight: number | undefined,
  screenHeight: number,
  parentOwnsExpanded: boolean,
  sizeToContent = false,
): PresentationDetent[] {
  const tallStops: PresentationDetent[] = parentOwnsExpanded ? ["medium", "large"] : ["large"]
  if (contentHeight === undefined) return tallStops
  if (contentHeight === 0) return ["medium"]
  if (sizeToContent) return [{ height: contentHeight }]
  return contentHeight > screenHeight / 2 ? tallStops : [{ height: contentHeight }]
}

const FIT_TOP_GAP = 24
const PAGE_SHEET_MIN_WINDOW_WIDTH = 600

export type SheetHeights = {
  windowWidth: number
  windowHeight: number
  presentedWidth: number
  presentedHeight: number
  presentedMaxHeight: number
  presentedBottom: number
  top: number
  bottom: number
  keyboard: number
  selectedHeight: number | undefined
}

export function sheetHeights({
  windowWidth,
  windowHeight,
  presentedWidth,
  presentedHeight,
  presentedMaxHeight,
  presentedBottom,
  top,
  bottom,
  keyboard,
  selectedHeight,
}: SheetHeights): { fullHeight: number; fullMaxHeight: number; mediumMaxHeight: number } {
  const windowFullHeight = windowHeight - top - bottom
  const windowFullMaxHeight = windowHeight - top - Math.max(bottom, keyboard) - FIT_TOP_GAP
  // why: iOS insets short iPhone sheets and gives them less height than asked, so capping content there shrinks the sheet again and again.
  const floating =
    windowWidth >= PAGE_SHEET_MIN_WINDOW_WIDTH &&
    presentedHeight > 0 &&
    ((presentedWidth > 0 && presentedWidth < windowWidth - 1) ||
      (keyboard === 0 && presentedBottom < windowHeight - bottom - 1))
  const keyboardCover = floating ? Math.max(0, presentedBottom - (windowHeight - keyboard)) : 0
  const availableHeight = selectedHeight === undefined ? presentedHeight : presentedMaxHeight
  const topGap = selectedHeight === undefined ? FIT_TOP_GAP : 0
  const mediumHeight = Math.floor(windowHeight / 2) - bottom
  return {
    fullHeight: floating ? Math.min(windowFullHeight, presentedHeight) : windowFullHeight,
    fullMaxHeight: floating
      ? Math.min(windowFullMaxHeight, availableHeight - keyboardCover - topGap)
      : windowFullMaxHeight,
    // why: at the medium detent, SwiftUI clips the bottom of a full-height hosted view, hiding pinned footers until dragged up.
    mediumMaxHeight: floating ? Math.min(mediumHeight, presentedHeight) : mediumHeight,
  }
}
