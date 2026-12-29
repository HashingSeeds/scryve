import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import { Icon } from "./Icon"

export function SelectBox({ selected }: { selected: boolean }) {
  const { themed, theme } = useAppTheme()
  return (
    <View style={[themed($box), selected && themed($checkedBox)]}>
      {selected ? (
        <Icon icon="check" size={16} color={accessibleForeground(theme.colors.tint)} />
      ) : null}
    </View>
  )
}

const $box: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 22,
  height: 22,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkedBox: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  backgroundColor: colors.tint,
})
