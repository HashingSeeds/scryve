import { useState } from "react"
import { View } from "react-native"
import { DateTimePicker } from "@expo/ui/community/datetime-picker"

import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { formatDate, formatTime } from "@/i18n/format"
import { useAppTheme } from "@/theme/context"

import type { StartsAtFieldProps } from "./startsAt"
import { $action, $actions, $section } from "../EventFrame"

const DAY: Intl.DateTimeFormatOptions = { dateStyle: "medium" }

export function StartsAtField({ label, value, onChange }: StartsAtFieldProps) {
  const { themed } = useAppTheme()
  const [picking, setPicking] = useState<"date" | "time">()
  return (
    <View style={themed($section)}>
      <Text preset="formLabel" size="xs" text={label} />
      <View style={themed($actions)}>
        <Button style={$action} text={formatDate(value, DAY)} onPress={() => setPicking("date")} />
        <Button style={$action} text={formatTime(value)} onPress={() => setPicking("time")} />
      </View>
      {picking ? (
        <DateTimePicker
          value={value}
          mode={picking}
          onValueChange={(_, date) => {
            setPicking(undefined)
            onChange(date)
          }}
          onDismiss={() => setPicking(undefined)}
        />
      ) : null}
    </View>
  )
}
