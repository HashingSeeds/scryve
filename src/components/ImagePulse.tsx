import { useEffect } from "react"
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  makeMutable,
  useAnimatedStyle,
  withRepeat,
  withTiming,
} from "react-native-reanimated"

import { useAppTheme } from "@/theme/context"
import { useReducedMotion } from "@/utils/useReducedMotion"

const PULSE_MS = 900
const REST = 0.5

// why: one clock for every image on screen, so a list doesn't start an animation per row.
const pulse = makeMutable(REST)
let running = 0

export function ImagePulse({ moving }: { moving: boolean }) {
  const { theme } = useAppTheme()
  const fill = [StyleSheet.absoluteFill, { backgroundColor: theme.colors.separator, opacity: REST }]
  return moving ? <MovingFill style={fill} /> : <View style={fill} />
}

function MovingFill({ style }: { style: StyleProp<ViewStyle> }) {
  const animated = useReducedMotion() === false
  useEffect(() => {
    if (!animated) return
    running += 1
    if (running === 1)
      pulse.value = withRepeat(
        withTiming(1, { duration: PULSE_MS, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      )
    return () => {
      running -= 1
      if (running > 0) return
      cancelAnimation(pulse)
      pulse.value = REST
    }
  }, [animated])
  const opacity = useAnimatedStyle(() => ({ opacity: animated ? pulse.value : REST }), [animated])
  return <Animated.View style={[style, opacity]} />
}
