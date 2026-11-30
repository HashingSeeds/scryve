import { useEffect } from "react"
import type { LayoutRectangle, ViewStyle } from "react-native"
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { CardImage } from "@/components/CardImage"

export const SCAN_FLIGHT_MS = 250

export function ScanFlight({
  game,
  imageUrl,
  name,
  from,
  to,
}: {
  game: string
  imageUrl?: string
  name: string
  from: LayoutRectangle
  to: LayoutRectangle
}) {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.set(withTiming(1, { duration: SCAN_FLIGHT_MS, easing: Easing.out(Easing.cubic) }))
  }, [progress])
  const flying = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.85, 1], [1, 1, 0]),
    transform: [
      {
        translateX: interpolate(
          progress.value,
          [0, 1],
          [from.x + from.width / 2 - (to.x + to.width / 2), 0],
        ),
      },
      {
        translateY: interpolate(
          progress.value,
          [0, 1],
          [from.y + from.height / 2 - (to.y + to.height / 2), 0],
        ),
      },
      { scale: interpolate(progress.value, [0, 1], [from.width / to.width, 1]) },
    ],
  }))
  const landing: ViewStyle = {
    position: "absolute",
    left: to.x,
    top: to.y,
    width: to.width,
    height: to.height,
  }
  return (
    <Animated.View
      testID="card-scan-flight"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[landing, flying]}
    >
      <CardImage
        game={game}
        source={imageUrl}
        compact
        style={{ width: to.width, height: to.height }}
        accessibilityLabel={name}
      />
    </Animated.View>
  )
}
