import { useEffect } from "react"
import type { LayoutRectangle, ViewStyle } from "react-native"
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated"

import { CardImage } from "@/components/CardImage"

export const SCAN_FLIGHT_MS = 500
const FLIGHT_SPRING = { damping: 18, stiffness: 140 }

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
  from: LayoutRectangle & { rotation?: number }
  to: LayoutRectangle
}) {
  const progress = useSharedValue(0)
  useEffect(() => {
    progress.set(withSpring(1, FLIGHT_SPRING))
  }, [progress])
  const flying = useAnimatedStyle(() => {
    const across = progress.value
    // why: rising ahead of moving sideways bends the path into an arc instead of a straight slide.
    const up = 1 - (1 - Math.min(across, 1)) ** 2
    return {
      opacity: interpolate(across, [0, 0.12, 0.9, 1], [0, 1, 1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: (1 - across) * (from.x + from.width / 2 - (to.x + to.width / 2)) },
        { translateY: (1 - up) * (from.y + from.height / 2 - (to.y + to.height / 2)) },
        { scale: interpolate(across, [0, 1], [from.width / to.width, 1]) },
        {
          rotate: `${interpolate(across, [0, 0.5, 1], [from.rotation ?? 0, -6, 0], Extrapolation.CLAMP)}deg`,
        },
      ],
    }
  })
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
