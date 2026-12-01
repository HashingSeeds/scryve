import type { CSSProperties } from "react"
import { View } from "react-native"

import { Text } from "@/components/Text"
import { useAppTheme } from "@/theme/context"
import type { Theme } from "@/theme/types"
import { typography } from "@/theme/typography"

import type { StartsAtFieldProps } from "./startsAt"
import { $section } from "../EventFrame"

const pad = (value: number) => String(value).padStart(2, "0")

// why: datetime-local reads and writes the device's local time with no zone, so it can't take toISOString().
const localInputValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`

const inputStyle = ({ isDark, colors }: Theme): CSSProperties => ({
  colorScheme: isDark ? "dark" : "light",
  fontFamily: typography.primary.normal,
  fontSize: 16,
  padding: 12,
  borderRadius: 8,
  border: `1px solid ${colors.border}`,
  background: colors.palette.neutral200,
  color: colors.text,
})

export function StartsAtField({ label, value, onChange }: StartsAtFieldProps) {
  const { themed, theme } = useAppTheme()
  return (
    <View style={themed($section)}>
      <Text preset="formLabel" size="xs" text={label} />
      <input
        aria-label={label}
        type="datetime-local"
        value={localInputValue(value)}
        onChange={(event) => {
          const date = new Date(event.currentTarget.value)
          if (!Number.isNaN(date.getTime())) onChange(date)
        }}
        style={inputStyle(theme)}
      />
    </View>
  )
}
