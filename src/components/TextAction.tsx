import { TouchableOpacity } from "react-native"
import type { TextStyle, TouchableOpacityProps, ViewStyle } from "react-native"

import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { Icon, type IconTypes } from "./Icon"
import { Text, type TextProps } from "./Text"

export function TextAction({
  tx,
  text,
  txOptions,
  icon,
  size = "sm",
  disabled,
  style,
  ...rest
}: Omit<TouchableOpacityProps, "children"> &
  Pick<TextProps, "tx" | "text" | "txOptions" | "size"> & { icon?: IconTypes }) {
  const { theme, themed } = useAppTheme()
  return (
    <TouchableOpacity
      accessibilityRole="button"
      {...rest}
      disabled={disabled}
      accessibilityState={{ ...rest.accessibilityState, disabled: Boolean(disabled) }}
      style={[$touch, icon && themed($withIcon), style]}
    >
      {icon ? (
        <Icon
          icon={icon}
          size={18}
          color={theme.colors.brandText}
          containerStyle={disabled && $disabled}
        />
      ) : null}
      <Text
        tx={tx}
        text={text}
        txOptions={txOptions}
        size={size}
        weight="medium"
        style={[themed($label), disabled && $disabled]}
      />
    </TouchableOpacity>
  )
}

const $touch: ViewStyle = { minWidth: 44, minHeight: 44, justifyContent: "center" }
const $withIcon: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
const $label: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $disabled = { opacity: 0.4 }
