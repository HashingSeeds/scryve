import type { PresentationDetent } from "@expo/ui/swift-ui/modifiers"

export function sheetDetents(
  contentHeight: number | undefined,
  screenHeight: number,
  parentOwnsExpanded: boolean,
): PresentationDetent[] {
  const tallStops: PresentationDetent[] = parentOwnsExpanded ? ["medium", "large"] : ["large"]
  if (contentHeight === undefined) return tallStops
  if (contentHeight === 0) return ["medium"]
  return contentHeight > screenHeight / 2 ? tallStops : [{ height: contentHeight }]
}
