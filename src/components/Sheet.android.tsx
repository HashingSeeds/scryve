import { useEffect, useRef, useState } from "react"
import { StyleSheet, useWindowDimensions } from "react-native"
import type { ViewStyle } from "react-native"
import {
  Column,
  Host,
  ModalBottomSheet,
  RNHostView,
  type ModalBottomSheetRef,
} from "@expo/ui/jetpack-compose"
import { fillMaxHeight } from "@expo/ui/jetpack-compose/modifiers"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { useAppTheme } from "@/theme/context"
import { $appDirection } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import type { SheetProps } from "./sheetTypes"

// why: the universal BottomSheet neither reports when its hide animation ends nor can refuse a swipe.
export function Sheet({
  visible,
  onClose,
  onDismissed,
  size = "fit",
  expanded = false,
  onExpandedChange,
  dismissible = true,
  edgeToEdge = false,
  testID,
  children,
}: SheetProps) {
  const { theme, themed } = useAppTheme()
  const { height } = useWindowDimensions()
  const { top, bottom } = useSafeAreaInsets()
  const sheet = useRef<ModalBottomSheetRef>(null)
  const [mounted, setMounted] = useState(visible)
  // why: a sheet reopened from onDismissed sets visible in the same batch as the unmount, so a fresh key gives it a new native sheet.
  const [presentation, setPresentation] = useState(0)
  const latestOnDismissed = useRef(onDismissed)
  latestOnDismissed.current = onDismissed
  if (visible && !mounted) setMounted(true)
  const onScreen = useRef(mounted)
  onScreen.current = mounted
  useEffect(
    () => () => {
      if (onScreen.current) latestOnDismissed.current?.()
    },
    [],
  )

  // why: Compose reads initialFullyExpanded only when the sheet opens, so a later expand has to be asked for.
  const shownExpanded = useRef(expanded)
  useEffect(() => {
    if (!mounted || shownExpanded.current === expanded) return
    shownExpanded.current = expanded
    if (expanded) void sheet.current?.expand()
  }, [expanded, mounted])

  useEffect(() => {
    if (visible || !mounted) return
    let cancelled = false
    void (sheet.current?.hide() ?? Promise.resolve()).then(() => {
      if (cancelled) return
      onScreen.current = false
      setMounted(false)
      setPresentation((count) => count + 1)
      latestOnDismissed.current?.()
    })
    return () => {
      cancelled = true
    }
  }, [visible, mounted])

  if (!mounted) return null
  const fit = size === "fit"
  return (
    <Host key={presentation} style={StyleSheet.absoluteFill} pointerEvents="none">
      <ModalBottomSheet
        ref={sheet}
        onDismissRequest={onClose}
        initialFullyExpanded={expanded}
        // why: a sheet with no parent-owned expanded state has no partial stop, so one swipe down from full height dismisses it.
        skipPartiallyExpanded={!dismissible || onExpandedChange === undefined}
        sheetGesturesEnabled={dismissible}
        properties={{
          shouldDismissOnBackPress: dismissible,
          shouldDismissOnClickOutside: dismissible,
        }}
        containerColor={theme.colors.surface}
      >
        <Column modifiers={fit ? [] : [fillMaxHeight()]}>
          <RNHostView matchContents={fit ? { vertical: true } : false}>
            {/* why: sheet content renders outside the app's root view, so its gestures need their own root. */}
            <GestureHandlerRootView
              testID={testID}
              style={[
                $appDirection,
                themed(edgeToEdge ? $edgeToEdge : $padded),
                fit
                  ? {
                      maxHeight: height - top - bottom - (FIT_TOP_GAP + DRAG_HANDLE),
                    }
                  : $fill,
              ]}
            >
              {children}
            </GestureHandlerRootView>
          </RNHostView>
        </Column>
      </ModalBottomSheet>
    </Host>
  )
}

const FIT_TOP_GAP = 24
// why: Material 3's drag handle takes 48dp above the content.
const DRAG_HANDLE = 48
const $fill: ViewStyle = { flex: 1 }
const $padded: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.lg,
  // why: the sheet already clears the nav bar by its own inset, so a padded bottom doubled the gap.
  paddingBottom: 0,
  gap: spacing.lg,
})
const $edgeToEdge: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
