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
