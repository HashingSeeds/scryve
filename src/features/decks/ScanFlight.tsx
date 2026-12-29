import { useEffect } from "react"
import { StyleSheet, View, type LayoutRectangle, type ViewStyle } from "react-native"
import { Image } from "expo-image"
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated"

import { Icon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { radius } from "@/theme/radius"

import { currentScryfallImageUrl } from "../../../convex/lib/scryfallImages"

export const SCAN_FLIGHT_MS = 500
// why: Reanimated 4 changed the default mass from 1 to 4, which overshoots enough to shrink the landing card to half size.
const FLIGHT_SPRING = { damping: 18, stiffness: 140, mass: 1 }

export function ScanFlight({
  imageUrl,
  name,
  from,
  to,
}: {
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
      opacity: interpolate(across, [0, 0.12, 1], [0, 1, 1], Extrapolation.CLAMP),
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
      <View style={$back}>
        <Icon icon="cards" size={24} color="white" />
        <Text size="xs" weight="medium" numberOfLines={2} style={$name} text={name} />
      </View>
      {imageUrl ? (
        <Image
          source={currentScryfallImageUrl(imageUrl)}
          style={$art}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={120}
        />
      ) : null}
    </Animated.View>
  )
}

const $back: ViewStyle = {
  flex: 1,
  justifyContent: "center",
  alignItems: "center",
  gap: 6,
  padding: 6,
  borderRadius: radius.lg,
  borderWidth: 1.5,
  borderColor: "rgba(255,255,255,0.8)",
  backgroundColor: "#20242C",
}
const $name = { color: "white", textAlign: "center" } as const
const $art = { ...StyleSheet.absoluteFill, borderRadius: radius.lg }
