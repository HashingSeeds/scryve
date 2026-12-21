import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { I18nManager, Pressable, View, type ViewStyle } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { Icon, type IconTypes } from "@/components/Icon"
import { Text } from "@/components/Text"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

const DEFAULT_ACTION_WIDTH = 88
const ICON_ACTION_WIDTH = 72
const REVEAL_THRESHOLD = 0.3
const REVEAL_VELOCITY = 250
const SNAP_DURATION_MS = 180

export type SwipeActionRowProps = {
  resetKey: string | number
  enabled?: boolean
  isOpen?: boolean
  onOpenChange?: (open: boolean) => void
  actionLabel: string
  actionAccessibilityLabel?: string
  actionIcon?: IconTypes
  actionWidth?: number
  backgroundColor?: string
  onAction: () => void
  testID?: string
  children: ReactNode
}

export function SwipeActionRow({
  resetKey,
  enabled = true,
  isOpen,
  onOpenChange,
  actionLabel,
  actionAccessibilityLabel,
  actionIcon,
  actionWidth,
  backgroundColor,
  onAction,
  testID,
  children,
}: SwipeActionRowProps) {
  const effectiveActionWidth =
    actionWidth ?? (actionIcon ? ICON_ACTION_WIDTH : DEFAULT_ACTION_WIDTH)
  const { themed, theme } = useAppTheme()
  const reducedMotion = useReducedMotion()
  const isRTL = I18nManager.isRTL
  const towardEnd = isRTL ? -1 : 1

  const reveal = useSharedValue(0)
  const dragStart = useRef(0)
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  const [open, setOpen] = useState(false)

  function snapTo(nextOpen: boolean, immediate = false) {
    const target = nextOpen ? effectiveActionWidth : 0
    setOpen(nextOpen)
    onOpenChangeRef.current?.(nextOpen)
    if (immediate || reducedMotion) {
      reveal.set(target)
    } else {
      reveal.set(withTiming(target, { duration: SNAP_DURATION_MS }))
    }
  }

  useEffect(() => {
    reveal.set(0)
    dragStart.current = 0
    setOpen(false)
  }, [resetKey, reveal])

  useEffect(() => {
    if (!enabled) {
      reveal.set(0)
      dragStart.current = 0
      setOpen(false)
      return
    }
    if (isOpen === false && open) {
      setOpen(false)
      if (reducedMotion) reveal.set(0)
      else reveal.set(withTiming(0, { duration: SNAP_DURATION_MS }))
    }
  }, [enabled, isOpen, open, reducedMotion, reveal])

  const pan = useMemo(() => {
    const gesture = Gesture.Pan()
      .enabled(enabled)
      .activeOffsetX([-12, 12])
      .failOffsetY([-20, 20])
      .runOnJS(true)
      .onStart(() => {
        dragStart.current = reveal.get()
      })
      .onUpdate((event) => {
        const next = Math.min(
          Math.max(dragStart.current - towardEnd * event.translationX, 0),
          effectiveActionWidth,
        )
        reveal.set(next)
      })
      .onEnd((event) => {
        const current = Math.min(
          Math.max(dragStart.current - towardEnd * event.translationX, 0),
          effectiveActionWidth,
        )
        const shouldOpen =
          current >= effectiveActionWidth * REVEAL_THRESHOLD ||
          -towardEnd * event.velocityX > REVEAL_VELOCITY
        snapTo(shouldOpen)
      })
    if (testID) gesture.withTestId(`${testID}-pan`)
    return gesture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, effectiveActionWidth, towardEnd, testID, reducedMotion])

  const $foreground = useAnimatedStyle(() => ({
    transform: [{ translateX: -towardEnd * reveal.get() }],
  }))

  return (
    <View testID={testID} style={$container}>
      {enabled ? (
        <View
          style={[
            themed($actionSlot),
            actionIcon ? $actionSlotCentered : undefined,
            { width: effectiveActionWidth },
          ]}
          pointerEvents={open ? "auto" : "none"}
          importantForAccessibility={open ? "yes" : "no-hide-descendants"}
        >
          <Pressable
            testID={testID ? `${testID}-action` : undefined}
            accessibilityRole="button"
            accessibilityLabel={actionAccessibilityLabel ?? actionLabel}
            accessible={open}
            style={[
              actionIcon ? $actionCircle : $actionButton,
              { backgroundColor: theme.colors.error },
            ]}
            onPress={() => {
              snapTo(false, true)
              onAction()
            }}
          >
            {actionIcon ? (
              <Icon icon={actionIcon} size={20} color="#FFFFFF" />
            ) : (
              <Text size="sm" weight="medium" style={$actionText} text={actionLabel} />
            )}
          </Pressable>
        </View>
      ) : null}
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[themed($content), backgroundColor ? { backgroundColor } : undefined, $foreground]}
        >
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const $container: ViewStyle = {
  overflow: "hidden",
  position: "relative",
}

const $actionSlot: ThemedStyle<ViewStyle> = () => ({
  position: "absolute",
  top: 0,
  bottom: 0,
  end: 0,
  justifyContent: "center",
  alignItems: "stretch",
})

const $actionSlotCentered: ViewStyle = {
  alignItems: "center",
  paddingStart: 12,
}

const $actionCircle: ViewStyle = {
  width: 40,
  height: 40,
  borderRadius: radius.full,
  justifyContent: "center",
  alignItems: "center",
}

const $actionButton: ViewStyle = {
  flex: 1,
  marginStart: 8,
  borderRadius: radius.sm,
  justifyContent: "center",
  alignItems: "center",
  paddingHorizontal: 12,
}

const $actionText = {
  color: "#FFFFFF",
}

const $content: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.background,
})
