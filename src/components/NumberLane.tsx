import type { ReactNode } from "react"
import type { ImageStyle, StyleProp, TextStyle, ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"

import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

import { Icon } from "./Icon"
import { Text, type TextProps } from "./Text"

export const NUMBER_LANE_WIDTH = 56

export function TrailingNumber({
  value,
  style,
  ...textProps
}: { value: number | string; style?: StyleProp<TextStyle> } & Omit<
  TextProps,
  "text" | "tx" | "children" | "style"
>) {
  return <Text {...textProps} text={value} numberOfLines={1} style={[$number, style]} />
}

export function SectionHeader({
  label,
  count,
  action,
  collapsed,
  onToggle,
  style,
  testID,
}: {
  label: string
  count?: number | string
  action?: ReactNode
  collapsed?: boolean
  onToggle?: () => void
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <View testID={testID} style={[themed($header), style]}>
      {onToggle ? (
        <TouchableOpacity
          testID={testID ? `${testID}-toggle` : undefined}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: !collapsed }}
          style={themed($toggle)}
          onPress={onToggle}
        >
          <Text preset="sectionLabel" text={label} />
          <Icon
            icon="caretRight"
            size={14}
            color={theme.colors.textDim}
            style={collapsed ? undefined : $caretOpen}
          />
        </TouchableOpacity>
      ) : (
        <Text preset="sectionLabel" text={label} accessibilityRole="header" style={$label} />
      )}
      {action}
      {count === undefined ? null : <TrailingNumber preset="sectionLabel" value={count} />}
    </View>
  )
}

const $number: TextStyle = {
  width: NUMBER_LANE_WIDTH,
  textAlign: textEnd,
  fontVariant: ["tabular-nums"],
}
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  minHeight: 32,
  gap: spacing.sm,
})
const $label: TextStyle = { flex: 1 }
const $toggle: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
const $caretOpen: ImageStyle = { transform: [{ rotate: "90deg" }] }
