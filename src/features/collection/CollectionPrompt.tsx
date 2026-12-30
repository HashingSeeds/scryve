import type { ReactNode } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

export function CollectionPrompt({
  testID,
  text,
  children,
}: {
  testID: string
  text: string
  children: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  return (
    <View testID={testID} style={themed($prompt)}>
      <Text size="sm" style={{ color: theme.colors.warning }} text={text} />
      <View style={themed($actions)}>{children}</View>
    </View>
  )
}

const $prompt: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  paddingHorizontal: spacing.sm,
  paddingTop: spacing.xs,
  marginVertical: spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.warningBackground,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.lg,
})
