import { useRef, useState } from "react"
import type { ViewStyle } from "react-native"
import { Modal, Platform, Pressable, TouchableOpacity, View } from "react-native"

import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { startFromLeft } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import type { DeckAction } from "./DeckActionsSheet"
import { Text } from "./Text"

const EDGE = 8
const TOUCH_GAP = 14
const ARROW = 12

type PressMenuProps = {
  title: string
  actions: readonly DeckAction[]
  x: number
  y: number
  onClose: () => void
  testID: string
}

export function PressPopover({
  title,
  actions,
  x,
  y,
  bounds,
  bottomInset = 0,
  onClose,
  testID,
}: PressMenuProps & { bounds: { width: number; height: number }; bottomInset?: number }) {
  const { themed } = useAppTheme()
  const [height, setHeight] = useState(168)
  const measured = bounds.width > 0
  const width = measured ? Math.min(232, Math.max(180, bounds.width - 2 * EDGE)) : 232
  const left = measured
    ? Math.min(Math.max(x - width / 2, EDGE), bounds.width - width - EDGE)
    : EDGE
  const above = bounds.height > 0 && y + TOUCH_GAP + height > bounds.height - bottomInset
  const top = above ? Math.max(EDGE, y - height - TOUCH_GAP) : y + TOUCH_GAP
  const arrowLeft = Math.min(Math.max(x - left - ARROW / 2, 16), width - 28)
  return (
    <>
      <Pressable
        testID={`${testID}-backdrop`}
        style={$scrim}
        accessibilityRole="button"
        accessibilityLabel={translate("common:close")}
        onPress={onClose}
      />
      <View
        testID={testID}
        style={[
          themed($pressPopover),
          { width, start: measured ? startFromLeft(left, width, bounds.width) : EDGE, top },
        ]}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      >
        <View
          pointerEvents="none"
          style={[
            themed($arrow),
            above ? $arrowBottom : $arrowTop,
            { start: startFromLeft(arrowLeft, ARROW, width) },
          ]}
        />
        <View style={themed($title)}>
          <Text size="xs" weight="semiBold" numberOfLines={1} text={title} />
        </View>
        {actions.map(({ id, label, detail, blocked, destructive, onPress }) => (
          <TouchableOpacity
            key={id}
            testID={`${testID}-${id}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: Boolean(blocked) }}
            disabled={Boolean(blocked)}
            style={themed($pressAction)}
            onPress={() => {
              onClose()
              onPress()
            }}
          >
            <Text
              size="sm"
              weight={destructive ? "semiBold" : "medium"}
              tone={blocked ? "dim" : undefined}
              style={destructive && !blocked ? themed($destructive) : undefined}
              text={label}
            />
            {(blocked ?? detail) ? <Text size="meta" tone="dim" text={blocked ?? detail} /> : null}
          </TouchableOpacity>
        ))}
      </View>
    </>
  )
}

export function PressMenu({ menu }: { menu: PressMenuProps | undefined }) {
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const afterDismiss = useRef<() => void>(undefined)
  return (
    <Modal
      transparent
      visible={menu !== undefined}
      animationType="none"
      onRequestClose={menu?.onClose}
      onDismiss={() => {
        const then = afterDismiss.current
        afterDismiss.current = undefined
        then?.()
      }}
    >
      <View
        style={$fill}
        accessibilityViewIsModal
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout
          setBounds({ width, height })
        }}
      >
        {menu && bounds.width > 0 ? (
          <PressPopover
            {...menu}
            bounds={bounds}
            bottomInset={EDGE}
            actions={menu.actions.map((action) => ({
              ...action,
              // why: iOS drops a dialog presented while this Modal is still leaving, so the action waits for it to go.
              onPress: () => {
                if (Platform.OS === "ios") afterDismiss.current = action.onPress
                else action.onPress()
              },
            }))}
          />
        ) : null}
      </View>
    </Modal>
  )
}

const $fill: ViewStyle = { flex: 1 }
const $scrim: ViewStyle = {
  position: "absolute",
  top: 0,
  bottom: 0,
  start: 0,
  end: 0,
  backgroundColor: "rgba(0,0,0,0.45)",
  zIndex: 10,
}
export const $pressPopover: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  position: "absolute",
  zIndex: 11,
  backgroundColor: colors.palette.neutral200,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  padding: spacing.xs,
  gap: 2,
  shadowColor: "#000000",
  shadowOpacity: 0.45,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 8 },
  elevation: 12,
})
const $arrow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  position: "absolute",
  width: ARROW,
  height: ARROW,
  backgroundColor: colors.palette.neutral200,
  borderColor: colors.border,
  transform: [{ rotate: "45deg" }],
})
const $arrowTop: ViewStyle = { top: -7, borderTopWidth: 1, borderStartWidth: 1 }
const $arrowBottom: ViewStyle = { bottom: -7, borderBottomWidth: 1, borderEndWidth: 1 }
const $title: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingTop: spacing.xxxs,
  paddingBottom: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
  marginBottom: 2,
})
export const $pressAction: ThemedStyle<ViewStyle> = ({ radius, spacing }) => ({
  minHeight: 44,
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
  borderRadius: radius.sm,
})
const $destructive: ThemedStyle<{ color: string }> = ({ colors }) => ({ color: colors.error })
