import { View } from "react-native"
import { DatePicker, Host } from "@expo/ui/swift-ui"

import { Text } from "@/components/Text"
import { useAppTheme } from "@/theme/context"

import type { StartsAtFieldProps } from "./startsAt"
import { $section } from "../EventFrame"

export function StartsAtField({ label, value, onChange }: StartsAtFieldProps) {
  const { themed, theme } = useAppTheme()
  return (
    <View style={themed($section)}>
      <Text preset="formLabel" size="xs" text={label} />
      <Host matchContents colorScheme={theme.isDark ? "dark" : "light"}>
        <DatePicker
          selection={value}
          displayedComponents={["date", "hourAndMinute"]}
          onDateChange={onChange}
        />
      </Host>
    </View>
  )
}
