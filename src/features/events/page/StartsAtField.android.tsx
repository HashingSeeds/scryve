import { useState } from "react"
import { View } from "react-native"
import { DatePickerDialog, Host, TimePickerDialog } from "@expo/ui/jetpack-compose"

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
  function choose(part: "date" | "time", picked: Date) {
    const next = new Date(value)
    if (part === "date") next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate())
    else next.setHours(picked.getHours(), picked.getMinutes(), 0, 0)
    setPicking(undefined)
    onChange(next)
  }
  return (
    <View style={themed($section)}>
      <Text preset="formLabel" size="xs" text={label} />
      <View style={themed($actions)}>
        <Button style={$action} text={formatDate(value, DAY)} onPress={() => setPicking("date")} />
        <Button style={$action} text={formatTime(value)} onPress={() => setPicking("time")} />
      </View>
      {picking ? (
        <Host matchContents>
          {picking === "date" ? (
            <DatePickerDialog
              initialDate={value.toISOString()}
              onDateSelected={(date) => choose("date", date)}
              onDismissRequest={() => setPicking(undefined)}
            />
          ) : (
            <TimePickerDialog
              initialDate={value.toISOString()}
              onDateSelected={(date) => choose("time", date)}
              onDismissRequest={() => setPicking(undefined)}
            />
          )}
        </Host>
      ) : null}
    </View>
  )
}
