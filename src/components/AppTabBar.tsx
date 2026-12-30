import { Fragment } from "react"
import type { ViewStyle } from "react-native"
import { Platform, Pressable, StyleSheet, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import type { TxKeyPath } from "@/i18n"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { Icon, type IconTypes } from "./Icon"
import { Text } from "./Text"

export type AppTab = "cards" | "search" | "history" | "events"

const TABS = [
  { id: "cards", icon: "cards", labelTx: "common:appNavigation.myCards" },
  { id: "search", icon: "search", labelTx: "common:appNavigation.search" },
  { id: "history", icon: "history", labelTx: "common:appNavigation.history" },
  { id: "events", icon: "events", labelTx: "common:appNavigation.events" },
] as const satisfies readonly { id: AppTab; icon: IconTypes; labelTx: TxKeyPath }[]

export function AppTabBar({
  tab,
  showEvents = true,
  onSelect,
  onScan,
}: {
  tab: AppTab
  showEvents?: boolean
  onSelect: (tab: AppTab) => void
  onScan?: () => void
}) {
  const { themed, theme } = useAppTheme()
  const { bottom } = useSafeAreaInsets()
  const bottomPadding =
    Platform.OS === "ios"
      ? Math.max(bottom - theme.spacing.md, theme.spacing.xs)
      : Math.max(bottom, theme.spacing.xs)
  const visibleTabs = showEvents ? TABS : TABS.filter((item) => item.id !== "events")

  return (
    /* why: the keyboard covers the bar, so the bar never leaves a gap that list rows show through as the keyboard slides. */
    <View
      testID="app-tab-bar"
      accessibilityRole="tablist"
      style={[themed($bar), { paddingBottom: bottomPadding }]}
    >
      {visibleTabs.map(({ id, icon, labelTx }) => (
        <Fragment key={id}>
          <TabItem
            testID={`app-tab-${id}`}
            icon={icon}
            label={translate(labelTx)}
            selected={tab === id}
            onPress={() => onSelect(id)}
          />
          {id === "search" && onScan ? (
            <TabItem
              testID="app-tab-scan"
              icon="camera"
              label={translate("common:appNavigation.scan")}
              onPress={onScan}
            />
          ) : null}
        </Fragment>
      ))}
    </View>
  )
}

function TabItem({
  icon,
  label,
  accessibilityLabel = label,
  selected,
  testID,
  onPress,
}: {
  icon: IconTypes
  label: string
  accessibilityLabel?: string
  selected?: boolean
  testID: string
  onPress: () => void
}) {
  const { themed, theme } = useAppTheme()
  return (
    <Pressable
      testID={testID}
      accessibilityRole={selected === undefined ? "button" : "tab"}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      style={themed($item)}
      onPress={onPress}
    >
      {({ pressed }) => {
        const color = selected || pressed ? theme.colors.tint : theme.colors.textDim
        return (
          <>
            <View>
              <Icon icon={icon} size={24} color={color} />
            </View>
            <Text
              size="xxs"
              weight="medium"
              numberOfLines={1}
              maxFontSizeMultiplier={TAB_MAX_FONT_SCALE}
              style={{ color }}
              text={label}
            />
          </>
        )
      }}
    </Pressable>
  )
}

const TAB_MAX_FONT_SCALE = 1.3

const $bar: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  paddingTop: spacing.xxs,
  borderTopWidth: StyleSheet.hairlineWidth,
  borderTopColor: colors.separator,
  backgroundColor: colors.surface,
})
const $item: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minHeight: 48,
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: spacing.xxs,
})
