import { Fragment, useEffect, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"

import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useReducedMotion } from "@/utils/useReducedMotion"

import {
  type ActionMenuProps,
  anchoredMenuPlacement,
  groupMenuActions,
  type MenuAnchor,
} from "./actionMenuTypes"
import { Icon } from "./Icon"
import { SectionHeader } from "./NumberLane"
import { Text } from "./Text"

export type { ActionMenuAlign, ActionMenuProps, ActionSection, MenuAnchor } from "./actionMenuTypes"
export { anchoredMenuPlacement, groupMenuActions } from "./actionMenuTypes"

const OPEN_SPRING = { damping: 20, stiffness: 280, mass: 0.6 } as const

export function ActionMenu({
  actions,
  header,
  headerTestID,
  children,
  accessibilityLabel,
  accessibilityHint,
  disabled = false,
  testID,
  menuTestID,
  align = "end",
  style,
}: ActionMenuProps) {
  const { themed, theme } = useAppTheme()
  const window = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const trigger = useRef<View>(null)
  const [anchor, setAnchor] = useState<MenuAnchor>()
  const [open, setOpen] = useState(false)
  const entrance = useSharedValue(1)
  const isDisabled = disabled || actions.length === 0

  useEffect(() => {
    if (!open || Platform.OS !== "web" || typeof globalThis.addEventListener !== "function") return
    const onKeyDown = (event: Event) => {
      if ((event as { key?: string }).key === "Escape") setOpen(false)
    }
    globalThis.addEventListener("keydown", onKeyDown)
    return () => globalThis.removeEventListener?.("keydown", onKeyDown)
  }, [open])

  function show() {
    if (isDisabled) return
    entrance.value = reducedMotion === false ? 0 : 1
    setAnchor(undefined)
    const currentTrigger = trigger.current
    if (!currentTrigger) {
      setOpen(true)
      if (reducedMotion === false) entrance.value = withSpring(1, OPEN_SPRING)
      return
    }
    currentTrigger.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height })
      setOpen(true)
      if (reducedMotion === false) entrance.value = withSpring(1, OPEN_SPRING)
    })
  }

  const placement = anchor ? anchoredMenuPlacement(anchor, window, align) : undefined
  const groups = groupMenuActions(actions)
  const $entrance = useAnimatedStyle(() => ({ opacity: entrance.value }))

  return (
    <>
      <Pressable
        ref={trigger}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: isDisabled, expanded: open }}
        disabled={isDisabled}
        style={style}
        onPress={show}
      >
        {children}
      </Pressable>
      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <Pressable
            testID={testID ? `${testID}-backdrop` : undefined}
            accessibilityRole="button"
            accessibilityLabel={translate("common:close")}
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <Animated.View
            testID={menuTestID}
            style={[themed($menu), placement?.style ?? themed($menuFallback), $entrance]}
          >
            <ScrollView style={themed($menuClip)} contentContainerStyle={themed($menuContent)}>
              {header ? (
                <View style={themed($headerContainer)}>
                  <Text testID={headerTestID} size="xs" tone="dim" text={header} />
                </View>
              ) : null}
              {groups.map((group, groupIndex) => (
                <Fragment key={`${group.title ?? "group"}-${groupIndex}`}>
                  {groupIndex > 0 ? <View style={themed($divider)} /> : null}
                  {group.title ? (
                    <SectionHeader label={group.title} style={themed($section)} />
                  ) : null}
                  {group.actions.map(
                    ({ id, label, onPress, destructive, detail, blocked, selected }) => {
                      const note = blocked ?? detail
                      const rowDisabled = Boolean(blocked)
                      return (
                        <Pressable
                          key={id}
                          testID={`deck-action-${id}`}
                          accessibilityRole="button"
                          accessibilityHint={note}
                          accessibilityState={{ disabled: rowDisabled, selected }}
                          disabled={rowDisabled}
                          style={({ pressed }) => [themed($row), pressed && themed($rowPressed)]}
                          onPress={() => {
                            setOpen(false)
                            onPress()
                          }}
                        >
                          <View style={themed($labelRow)}>
                            <Text
                              weight="medium"
                              tone={rowDisabled ? "dim" : undefined}
                              style={[
                                $label,
                                destructive && !rowDisabled
                                  ? themed($destructive)
                                  : selected
                                    ? { color: theme.colors.tint }
                                    : undefined,
                              ]}
                              text={label}
                            />
                            {selected ? (
                              <Icon icon="check" size={16} color={theme.colors.tint} />
                            ) : null}
                          </View>
                          {note ? <Text size="meta" tone="dim" text={note} /> : null}
                        </Pressable>
                      )
                    },
                  )}
                </Fragment>
              ))}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    </>
  )
}

const $menu: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.surface,
  boxShadow: "0px 8px 24px rgba(0, 0, 0, 0.24)",
})
const $menuFallback: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignSelf: "center",
  marginTop: spacing.xxl,
  width: 260,
  maxHeight: 360,
})
const $menuClip: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.lg - 1,
  overflow: "hidden",
})
const $menuContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.xxs,
})
const $headerContainer: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingVertical: spacing.xs,
  borderBottomWidth: StyleSheet.hairlineWidth,
  borderColor: colors.separator,
})
const $divider: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  height: StyleSheet.hairlineWidth,
  backgroundColor: colors.separator,
  marginVertical: spacing.xxs,
})
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingTop: spacing.xs,
})
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  justifyContent: "center",
  gap: spacing.xxxs,
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.md,
})
const $rowPressed: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.palette.neutral300,
})
const $labelRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $label: TextStyle = { flex: 1 }
const $destructive: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
