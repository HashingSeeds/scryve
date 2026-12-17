import { useRef, type ReactNode } from "react"
import type {
  AccessibilityRole,
  LayoutChangeEvent,
  StyleProp,
  TextStyle,
  ViewStyle,
} from "react-native"
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { useKeyboardState } from "react-native-keyboard-controller"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { appDirection } from "@/i18n"
import { useAppTheme } from "@/theme/context"
import { $appDirection } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"
import { useReducedMotion } from "@/utils/useReducedMotion"
import { useTopEdgeBand } from "@/utils/useTopEdgeBand"

export interface DialogOrigin {
  x: number
  y: number
}

export interface DialogCardProps {
  visible: boolean
  onClose: () => void
  onDismissed?: () => void
  closeDisabled?: boolean
  backdropTestID?: string
  backdropAccessibilityLabel?: string
  dialogTestID?: string
  dialogAccessibilityRole?: AccessibilityRole
  accessibilityViewIsModal?: boolean
  wide?: boolean
  placement?: "center" | "bottom"
  origin?: DialogOrigin
  /** why: iOS presents nothing over a sheet, so a question that belongs to one renders in it. */
  embedded?: boolean
  style?: StyleProp<ViewStyle>
  children: ReactNode
}

// why: only iOS reports a Modal's fade-out, and only iOS needs it gone before a sheet can present.
export const DIALOG_FADE_REPORTED = Platform.OS === "ios"

const ENTRANCE_START_SCALE = 0.5
const ENTRANCE_SPRING = { damping: 16, stiffness: 200, mass: 0.7 } as const

export function DialogCard({
  visible,
  onClose,
  onDismissed,
  closeDisabled = false,
  backdropTestID,
  backdropAccessibilityLabel,
  dialogTestID,
  dialogAccessibilityRole,
  accessibilityViewIsModal,
  wide,
  placement = "center",
  origin,
  embedded = false,
  style,
  children,
}: DialogCardProps) {
  const { theme, themed } = useAppTheme()
  const safeAreaInsets = useSafeAreaInsets()
  const topEdgeBand = useTopEdgeBand()
  // why: Android resizes a Modal's window for the keyboard; iOS leaves the card's bottom, and its buttons, behind it.
  const keyboard = useKeyboardState((state) =>
    Platform.OS === "ios" && state.isVisible ? state.height : 0,
  )
  const safeAreaMarginStyle = {
    marginTop: safeAreaInsets.top + topEdgeBand,
    marginBottom: keyboard || (placement === "bottom" ? 0 : safeAreaInsets.bottom),
  }
  const bottomSafeAreaStyle = {
    paddingBottom: theme.spacing.lg + (keyboard ? 0 : safeAreaInsets.bottom),
  }
  const reducedMotion = useReducedMotion()
  const animateFromOrigin = Boolean(origin) && reducedMotion === false
  const entrance = useSharedValue(animateFromOrigin ? 0 : 1)
  const cardCenterX = useSharedValue(0)
  const cardCenterY = useSharedValue(0)
  const launched = useRef(false)

  function launchFromOrigin(event: LayoutChangeEvent) {
    const { x, y, width, height } = event.nativeEvent.layout
    cardCenterX.value = x + width / 2
    cardCenterY.value = y + height / 2
    if (launched.current || !animateFromOrigin) return
    launched.current = true
    entrance.value = withSpring(1, ENTRANCE_SPRING)
  }
  const entranceStyle = useAnimatedStyle(() => {
    const remaining = 1 - entrance.value
    return {
      opacity: entrance.value,
      transform: [
        { translateX: origin ? (origin.x - cardCenterX.value) * remaining : 0 },
        { translateY: origin ? (origin.y - cardCenterY.value) * remaining : 0 },
        { scale: ENTRANCE_START_SCALE + (1 - ENTRANCE_START_SCALE) * entrance.value },
      ],
    }
  })

  if (!visible && !onDismissed) return null
  if (embedded) {
    if (!visible) return null
    return (
      <View
        testID={dialogTestID}
        accessibilityRole={dialogAccessibilityRole}
        style={themed($embedded)}
      >
        {children}
      </View>
    )
  }

  const requestClose = () => {
    if (!closeDisabled) onClose()
  }

  return (
    <Modal
      transparent
      visible={visible}
      onDismiss={onDismissed}
      animationType={animateFromOrigin ? "none" : "fade"}
      onRequestClose={requestClose}
    >
      {/* why: a Modal is its own native root, so gestures inside it need their own root view. */}
      <GestureHandlerRootView dir={appDirection} style={[$dialogFill, $appDirection]}>
        <Pressable
          testID={backdropTestID}
          accessibilityRole="button"
          accessibilityLabel={backdropAccessibilityLabel}
          style={[StyleSheet.absoluteFill, themed($dialogBackdrop)]}
          onPress={requestClose}
        />
        <View
          testID={dialogTestID ? `${dialogTestID}-layout` : undefined}
          pointerEvents="box-none"
          style={[
            themed($dialogLayout),
            placement === "bottom" ? themed($bottomDialogLayout) : undefined,
            safeAreaMarginStyle,
          ]}
        >
          <Animated.View
            testID={dialogTestID}
            accessibilityRole={dialogAccessibilityRole}
            accessibilityViewIsModal={accessibilityViewIsModal}
            style={[
              themed($dialog),
              wide ? themed($wideDialog) : undefined,
              placement === "bottom" ? themed($bottomDialog) : undefined,
              placement === "bottom" ? bottomSafeAreaStyle : undefined,
              style,
              entranceStyle,
            ]}
            onLayout={launchFromOrigin}
          >
            {children}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const $dialogFill: ViewStyle = { flex: 1 }
const $embedded: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexShrink: 1,
  minHeight: 0,
  gap: spacing.lg,
})
const $dialogBackdrop: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.overlay,
})
const $dialogLayout: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  padding: spacing.lg,
})
const $bottomDialogLayout: ThemedStyle<ViewStyle> = () => ({
  justifyContent: "flex-end",
  paddingHorizontal: 0,
  paddingBottom: 0,
})
const $dialog: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  width: "100%",
  maxWidth: 420,
  maxHeight: "100%",
  gap: spacing.lg,
  padding: spacing.lg,
  borderRadius: radius.xxxl,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.background,
  shadowColor: colors.shadow,
  shadowOffset: { width: 0, height: spacing.xxs },
  shadowOpacity: 0.35,
  shadowRadius: spacing.md,
  elevation: 16,
})
const $wideDialog: ThemedStyle<ViewStyle> = () => ({ maxWidth: 520 })
const $bottomDialog: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  maxHeight: "88%",
  borderBottomWidth: 0,
  borderBottomStartRadius: radius.none,
  borderBottomEndRadius: radius.none,
  borderTopStartRadius: radius.xxxl,
  borderTopEndRadius: radius.xxxl,
  backgroundColor: colors.surface,
})

export const $dialogText: ThemedStyle<TextStyle> = () => ({ textAlign: "center" })
export const $dialogActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
export const $dialogButton: ThemedStyle<ViewStyle> = () => ({ flex: 1, minHeight: 48 })
