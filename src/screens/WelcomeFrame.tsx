import type { ReactNode } from "react"
import type { ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"

import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import type { TxKeyPath } from "@/i18n"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"

export const MARK_SIZE = 52

export function WelcomeFrame({
  top,
  headingTx,
  children,
  footer,
}: {
  top: ReactNode
  headingTx: TxKeyPath
  children: ReactNode
  footer: ReactNode
}) {
  const { themed } = useAppTheme()
  return (
    <Screen preset="fixed" safeAreaEdges={["top", "bottom"]} contentContainerStyle={$styles.flex1}>
      <ScrollView style={$styles.flex1} contentContainerStyle={themed($body)}>
        {top}
        <Text tx={headingTx} preset="heading" accessibilityRole="header" />
        {children}
      </ScrollView>
      <BottomActionBar style={$bar}>
        <View style={themed($footer)}>{footer}</View>
      </BottomActionBar>
    </Screen>
  )
}

export function WelcomeButton({
  testID,
  tx,
  disabled,
  secondary = false,
  onPress,
}: {
  testID: string
  tx: TxKeyPath
  disabled?: boolean
  secondary?: boolean
  onPress: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Button
      testID={testID}
      tx={tx}
      preset={secondary ? undefined : "primary"}
      style={themed($button)}
      disabled={disabled}
      onPress={onPress}
    />
  )
}

const $column: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 560,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
})
const $body: ThemedStyle<ViewStyle> = (theme) => ({
  ...$column(theme),
  gap: theme.spacing.lg,
  paddingTop: theme.spacing.xl,
  paddingBottom: theme.spacing.md,
})
const $bar: ViewStyle = { paddingHorizontal: 0 }
const $footer: ThemedStyle<ViewStyle> = (theme) => ({ ...$column(theme), gap: theme.spacing.sm })
const $button: ThemedStyle<ViewStyle> = ({ radius }) => ({ borderRadius: radius.xl })
