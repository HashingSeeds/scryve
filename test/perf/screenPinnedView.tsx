import { View } from "react-native"
import { type render } from "@testing-library/react-native"

import type { ScreenPinnedViewProps } from "../../modules/screen-pinned-view"

export const SCREEN_PINNING_AVAILABLE = true

export function ScreenPinnedView({ onOrientationChange: _, ...props }: ScreenPinnedViewProps) {
  return <View {...props} />
}

export function expectBoardMode(view: ReturnType<typeof render>, mode: "legacy" | "pinned") {
  expect(view.getByTestId("game-menu-button")).toBeOnTheScreen()
  const cluster = view.queryByTestId("game-menu-cluster")
  if (mode === "pinned") expect(cluster).toBeOnTheScreen()
  else expect(cluster).toBeNull()
}
