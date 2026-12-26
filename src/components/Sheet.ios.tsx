import { useEffect, useRef, useState } from "react"
import { useWindowDimensions } from "react-native"
import type { ViewStyle } from "react-native"
import { BottomSheet, Group, Host, RNHostView } from "@expo/ui/swift-ui"
import {
  frame,
  interactiveDismissDisabled,
  onGeometryChange,
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
  type PresentationDetent,
} from "@expo/ui/swift-ui/modifiers"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { useKeyboardState } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { useAppTheme } from "@/theme/context"
import { $appDirection } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import { sheetDetents, sheetHeights } from "./sheetDetents"
import type { SheetProps } from "./sheetTypes"

// why: the universal BottomSheet drops SwiftUI's onDismiss, and iOS can't present a Modal before it fires.
export function Sheet({
  visible,
  onClose,
  onDismissed,
  size = "fit",
  expanded = false,
  onExpandedChange,
  dismissible = true,
  edgeToEdge = false,
  fitContent = false,
  testID,
  children,
}: SheetProps) {
  const { theme, themed } = useAppTheme()
  const { height, width } = useWindowDimensions()
  const [presented, setPresented] = useState({ width: 0, height: 0, maxHeight: 0, bottom: 0 })
  const { top, bottom } = useSafeAreaInsets()
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0))
  const fit = size === "fit"
  const contentDrivenFit = fit && fitContent && onExpandedChange === undefined
  const [contentHeight, setContentHeight] = useState(0)
  const [tall, setTall] = useState(false)
  const [sheetExpanded, setSheetExpanded] = useState(expanded)
  useEffect(() => {
    setSheetExpanded(expanded)
  }, [expanded])
  useEffect(() => {
    if (!visible) {
      setTall(false)
      setContentHeight(0)
      setPresented({ width: 0, height: 0, maxHeight: 0, bottom: 0 })
      setSheetExpanded(expanded)
    }
  }, [visible, expanded])
  const fitted = sheetDetents(
    fit ? (tall && !contentDrivenFit ? height : contentHeight) : undefined,
    height,
    onExpandedChange !== undefined,
    contentDrivenFit,
  )
  const detents: PresentationDetent[] =
    onExpandedChange && !fitted.includes("large") ? [...fitted, "large"] : fitted
  const isExpanded = onExpandedChange ? expanded : sheetExpanded
  const selectedDetent = isExpanded ? "large" : detents[0]
  const atMedium = (!fit || tall) && detents.includes("medium") && !isExpanded
  const { fullHeight, fullMaxHeight, mediumMaxHeight } = sheetHeights({
    windowWidth: width,
    windowHeight: height,
    presentedWidth: presented.width,
    presentedHeight: presented.height,
    presentedMaxHeight: presented.maxHeight,
    presentedBottom: presented.bottom,
    top,
    bottom,
    keyboard,
    selectedHeight:
      typeof selectedDetent === "object" && "height" in selectedDetent
        ? selectedDetent.height
        : undefined,
  })
  const onScreen = useRef(false)
  const visibleNow = useRef(visible)
  visibleNow.current = visible
  const goneBeforeClose = useRef(false)
  const latestOnDismissed = useRef(onDismissed)
  latestOnDismissed.current = onDismissed
  if (visible) onScreen.current = true
  const reportDismissed = () => {
    onScreen.current = false
    goneBeforeClose.current = false
    latestOnDismissed.current?.()
  }
  // why: a swipe fires SwiftUI's onDismiss before isPresented changes, so report it once the caller has closed.
  useEffect(() => {
    if (!visible && goneBeforeClose.current) reportDismissed()
  }, [visible])
  useEffect(
    () => () => {
      if (onScreen.current) latestOnDismissed.current?.()
    },
    [],
  )
  return (
    <Host style={$host} pointerEvents="none">
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(presented) => {
          if (!presented && !goneBeforeClose.current) onClose()
        }}
        onDismiss={() => {
          if (!visibleNow.current) return reportDismissed()
          goneBeforeClose.current = true
          onClose()
        }}
      >
        <Group
          modifiers={[
            // why: without minHeight 0, content taller than the medium detent is centered and its top is cut off.
            frame({
              maxWidth: Infinity,
              minHeight: 0,
              maxHeight: Infinity,
              alignment: "topLeading",
            }),
            presentationDragIndicator("visible"),
            presentationDetents(detents, {
              selection: selectedDetent,
              onSelectionChange: (detent) => {
                const next = detent === "large"
                setSheetExpanded(next)
                onExpandedChange?.(next)
              },
            }),
            presentationBackground(theme.colors.surface),
            interactiveDismissDisabled(!dismissible),
            onGeometryChange(({ width: nextWidth, height: nextHeight, y }) => {
              const height = Math.round(nextHeight)
              const width = Math.round(nextWidth)
              const bottom = Math.round(y + nextHeight)
              setPresented((current) => {
                const maxHeight = Math.max(current.maxHeight, height)
                return current.width === width &&
                  current.height === height &&
                  current.maxHeight === maxHeight &&
                  current.bottom === bottom
                  ? current
                  : { width, height, maxHeight, bottom }
              })
            }),
          ]}
        >
          {/* why: changing matchContents remounts the hosted view, and in an open sheet the new one gets no touches. */}
          <RNHostView matchContents={{ vertical: true }}>
            {/* why: sheet content renders outside the app's root view, so its gestures need their own root. */}
            <GestureHandlerRootView
              testID={testID}
              onLayout={
                fit
                  ? (e) => {
                      const measured = e.nativeEvent.layout.height
                      if (measured > height / 2) {
                        setTall(true)
                        if (contentDrivenFit) setContentHeight(measured)
                      } else if (!tall || contentDrivenFit) {
                        setContentHeight(measured)
                      }
                    }
                  : undefined
              }
              style={[
                $appDirection,
                themed(edgeToEdge ? $edgeToEdge : $padded),
                fit
                  ? { maxHeight: atMedium ? mediumMaxHeight : fullMaxHeight }
                  : // why: SwiftUI gives the hosted view no height, so without the detent's own height its content runs past the bottom and the last row is cut off.
                    { height: atMedium ? mediumMaxHeight : fullHeight },
              ]}
            >
              {children}
            </GestureHandlerRootView>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  )
}

const $host: ViewStyle = { position: "absolute" }
const $padded: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  padding: spacing.lg,
  // why: the sheet already clears the home indicator / nav bar by its own inset, so a padded bottom doubled the gap.
  paddingBottom: 0,
  gap: spacing.lg,
})
const $edgeToEdge: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
