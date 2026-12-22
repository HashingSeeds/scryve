import { useEffect, useState, type ReactNode } from "react"
import type { PressableProps, TextStyle, ViewStyle } from "react-native"
import { Pressable, StyleSheet, View } from "react-native"
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { useEventsEntry } from "@/features/events/openEvents"
import { nearbyBetaAvailable } from "@/features/lan/lanAvailability"
import { setNearbyOnly, useNearbyOnly } from "@/features/lan/nearbyOnly"
import { useAppUpdate } from "@/features/updates/appUpdate"
import { updateFromStore, useStoreUpdate } from "@/features/updates/storeUpdate"
import { appDirection } from "@/i18n"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $appDirection } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"
import { useCloseOnBack } from "@/utils/useCloseOnBack"
import { motionDuration, useReducedMotion } from "@/utils/useReducedMotion"

import type { DeckAction } from "./DeckActionsSheet"
import { HeaderMenuIcon } from "./Header"
import { Icon, type IconTypes } from "./Icon"
import { Text, type TextProps } from "./Text"

export type AccountEntry = "account" | "signIn"

export type AppUtilityActions = {
  onHistory?: () => void
  onSettings: () => void
  onSupport: () => void
  onAccount: () => void
  accountEntry?: AccountEntry
}

export function AppUtilityMenu({
  visible = true,
  compact = false,
  placement = "topRight",
  onDecks,
  onHistory,
  onSettings,
  onSupport,
  onAccount,
  onOpenHeightChange,
  accountEntry = "account",
}: {
  visible?: boolean
  compact?: boolean
  placement?: "topRight" | "bottomLeft"
  onDecks?: () => void
  onHistory: () => void
  onSettings: () => void
  onSupport: () => void
  onAccount: () => void
  onOpenHeightChange?: (height: number) => void
  accountEntry?: AccountEntry
}) {
  const { themed } = useAppTheme()
  const reducedMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const updateReady = useAppUpdate().status === "ready"
  const storeUpdate = useStoreUpdate()
  const testsNearby = nearbyBetaAvailable()
  const openEvents = useEventsEntry()
  const itemCount =
    4 +
    Number(Boolean(onDecks)) +
    Number(testsNearby) +
    Number(Boolean(storeUpdate)) +
    Number(Boolean(openEvents))
  const openWidth = compact ? (testsNearby ? 208 : 180) : 220
  // why: rows grow when their labels wrap at large text, so the open menu sizes to what it measured.
  const [measuredHeight, setMeasuredHeight] = useState<number>()
  const openHeight = (measuredHeight ?? ITEM_HEIGHT * itemCount) + MENU_BORDER * 2
  const progress = useSharedValue(0)

  useEffect(() => {
    if (!visible && open) {
      setOpen(false)
      onOpenHeightChange?.(0)
    }
  }, [onOpenHeightChange, open, visible])

  useEffect(() => {
    progress.value = withTiming(open ? 1 : 0, {
      duration: motionDuration(reducedMotion, 180),
    })
  }, [open, progress, reducedMotion])

  const containerStyle = useAnimatedStyle(() => ({
    width: interpolate(progress.value, [0, 1], [compact ? 44 : 92, openWidth]),
    height: interpolate(progress.value, [0, 1], [44, openHeight]),
    borderRadius: compact ? interpolate(progress.value, [0, 1], [22, 16]) : 0,
  }))
  const triggerStyle = useAnimatedStyle(() => ({ opacity: progress.value < 0.05 ? 1 : 0 }))
  const itemsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.5, 1], [0, 1], "clamp"),
  }))

  const close = () => {
    setOpen(false)
    onOpenHeightChange?.(0)
  }
  useCloseOnBack(open, close)

  if (!visible) return null
  const choose = (action: () => void) => {
    close()
    action()
  }
  const slotStyle = open ? { width: openWidth, height: openHeight } : undefined

  return (
    <Animated.View
      testID="utility-menu-slot"
      pointerEvents="box-none"
      style={[compact ? $compactSlot : $slot, slotStyle]}
    >
      {open ? (
        <Pressable
          testID="utility-menu-backdrop"
          accessibilityLabel={translate("common:appMenu.closeMenu")}
          style={$backdrop}
          onPress={close}
        />
      ) : null}
      <Animated.View
        testID="utility-menu"
        style={[themed($menu), placement === "bottomLeft" ? $bottomStart : $topEnd, containerStyle]}
      >
        <Animated.View
          pointerEvents={open ? "none" : "auto"}
          accessibilityElementsHidden={open}
          importantForAccessibility={open ? "no-hide-descendants" : "auto"}
          style={[$fill, triggerStyle]}
        >
          <Pressable
            testID="utility-menu-button"
            accessibilityRole="button"
            accessibilityLabel={translate(
              storeUpdate
                ? "common:appMenu.moreStoreUpdate"
                : updateReady
                  ? "common:appMenu.moreUpdateReady"
                  : "common:appMenu.more",
            )}
            accessibilityState={{ expanded: open }}
            style={themed($trigger)}
            onPress={() => {
              setOpen(true)
              onOpenHeightChange?.(openHeight)
            }}
          >
            {compact ? (
              <View testID="utility-menu-dots" accessible={false} style={$dotsRow}>
                <View style={themed($dot)} />
                <View style={themed($dot)} />
                <View style={themed($dot)} />
              </View>
            ) : (
              <Text
                tx="common:appMenu.more"
                weight="bold"
                size="xs"
                numberOfLines={1}
                maxFontSizeMultiplier={MENU_MAX_FONT_SCALE}
              />
            )}
            {updateReady || storeUpdate ? (
              <View testID="utility-update-dot" style={themed($updateDot)} />
            ) : null}
          </Pressable>
        </Animated.View>
        <Animated.View
          testID="utility-menu-items"
          pointerEvents={open ? "auto" : "none"}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
          style={[
            placement === "bottomLeft" ? $bottomStart : $topEnd,
            $itemsColumn,
            { width: openWidth },
            itemsStyle,
          ]}
          onLayout={(event) => setMeasuredHeight(event.nativeEvent.layout.height)}
        >
          <AppUtilityItems
            accountEntry={accountEntry}
            onDecks={onDecks}
            onHistory={onHistory}
            onSettings={onSettings}
            onSupport={onSupport}
            onAccount={onAccount}
            choose={choose}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  )
}

export function AppUtilityHeaderButton({
  utility,
  testID = "app-utility-header-button",
}: {
  utility: AppUtilityActions
  testID?: string
}) {
  const { themed } = useAppTheme()
  const updateReady = useAppUpdate().status === "ready"
  const storeUpdate = useStoreUpdate()
  const nearbyOnly = useNearbyOnly()
  const testsNearby = nearbyBetaAvailable()
  const accountEntry = utility.accountEntry ?? "account"
  const label = translate(
    storeUpdate
      ? "common:appMenu.menuStoreUpdate"
      : updateReady
        ? "common:appMenu.menuUpdateReady"
        : "common:appMenu.menu",
  )
  const actions: DeckAction[] = [
    ...(storeUpdate
      ? [
          {
            id: "store-update",
            label: translate("common:appMenu.updateApp"),
            onPress: () => void updateFromStore(),
          },
        ]
      : []),
    ...(utility.onHistory
      ? [
          {
            id: "history",
            label: translate("common:appMenu.history"),
            onPress: utility.onHistory,
          },
        ]
      : []),
    ...(testsNearby
      ? [
          {
            id: "nearby-only",
            label: translate(
              nearbyOnly ? "common:appMenu.nearbyOnlyOn" : "common:appMenu.nearbyOnlyOff",
            ),
            selected: nearbyOnly,
            onPress: () => setNearbyOnly(!nearbyOnly),
          },
        ]
      : []),
    {
      id: "account",
      label: translate(`common:appMenu.${accountEntry}`),
      onPress: utility.onAccount,
    },
    {
      id: "support",
      label: translate("common:appMenu.support"),
      onPress: utility.onSupport,
    },
    {
      id: "settings",
      label: translate(
        updateReady ? "common:appMenu.settingsUpdateReady" : "common:appMenu.settings",
      ),
      onPress: utility.onSettings,
    },
  ]

  return (
    <HeaderMenuIcon
      testID={testID}
      menuTestID="app-utility-menu"
      icon="account"
      label={label}
      actions={actions}
      badge={
        storeUpdate || updateReady ? (
          <View pointerEvents="none" testID="app-utility-header-dot" style={themed($headerDot)} />
        ) : null
      }
    />
  )
}

export function AppUtilityItems({
  onDecks,
  onHistory,
  onSettings,
  onSupport,
  onAccount,
  accountEntry = "account",
  showEvents = true,
  choose,
}: AppUtilityActions & {
  onDecks?: () => void
  showEvents?: boolean
  choose: (action: () => void) => void
}) {
  const { themed } = useAppTheme()
  const updateReady = useAppUpdate().status === "ready"
  const storeUpdate = useStoreUpdate()
  const nearbyOnly = useNearbyOnly()
  const testsNearby = nearbyBetaAvailable()
  const openEvents = useEventsEntry()
  return (
    <>
      {storeUpdate ? (
        <MenuItem
          testID="utility-store-update-button"
          icon="update"
          tx="common:appMenu.updateApp"
          accessibilityRole="link"
          accessibilityLabel={translate(storeUpdate.labelTx)}
          tone="tint"
          onPress={() => choose(updateFromStore)}
        />
      ) : null}
      {onDecks ? (
        <MenuItem
          testID="utility-decks-button"
          icon="decks"
          tx="common:appNavigation.myCards"
          onPress={() => choose(onDecks)}
        />
      ) : null}
      {onHistory ? (
        <MenuItem
          testID="utility-history-button"
          icon="history"
          tx="common:appMenu.history"
          onPress={() => choose(onHistory)}
        />
      ) : null}
      {showEvents && openEvents ? (
        <MenuItem
          testID="utility-events-button"
          icon="events"
          tx="events:title"
          onPress={() => choose(openEvents)}
        />
      ) : null}
      {testsNearby ? (
        <MenuItem
          testID="utility-nearby-only-button"
          icon="nearby"
          tx={nearbyOnly ? "common:appMenu.nearbyOnlyOn" : "common:appMenu.nearbyOnlyOff"}
          accessibilityRole="switch"
          accessibilityState={{ checked: nearbyOnly }}
          onPress={() => choose(() => setNearbyOnly(!nearbyOnly))}
        />
      ) : null}
      <MenuItem
        testID="utility-account-button"
        icon="account"
        tx={`common:appMenu.${accountEntry}`}
        onPress={() => choose(onAccount)}
      />
      <MenuItem
        testID="utility-support-button"
        icon="support"
        tx="common:appMenu.support"
        onPress={() => choose(onSupport)}
      />
      <MenuItem
        testID="utility-settings-button"
        icon="settings"
        tx="common:appMenu.settings"
        accessibilityLabel={translate(
          updateReady ? "common:appMenu.settingsUpdateReady" : "common:appMenu.settings",
        )}
        onPress={() => choose(onSettings)}
      >
        {updateReady ? <View style={themed($inlineUpdateDot)} /> : null}
      </MenuItem>
    </>
  )
}

function MenuItem({
  icon,
  tx,
  tone,
  accessibilityRole = "button",
  children,
  ...pressableProps
}: Omit<PressableProps, "children" | "style"> & {
  icon: IconTypes
  tx: TextProps["tx"]
  tone?: "tint"
  children?: ReactNode
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const color = tone === "tint" ? colors.tint : undefined
  return (
    <Pressable
      {...pressableProps}
      accessibilityRole={accessibilityRole}
      dir={appDirection}
      style={[themed($item), $appDirection]}
    >
      <Icon icon={icon} size={ICON_SIZE} color={color ?? colors.textDim} />
      <Text
        tx={tx}
        weight={tone === "tint" ? "bold" : "medium"}
        maxFontSizeMultiplier={MENU_MAX_FONT_SCALE}
        style={[$label, color ? { color } : undefined]}
      />
      {children}
    </Pressable>
  )
}

const MENU_MAX_FONT_SCALE = 1.5
const ICON_SIZE = 20
const ITEM_HEIGHT = 54
const MENU_BORDER = 1

const $slot: ViewStyle = { width: 92, height: 44, zIndex: 80 }
const $compactSlot: ViewStyle = { width: 44, height: 44, zIndex: 80 }
const $backdrop: ViewStyle = {
  position: "absolute",
  top: -1000,
  end: -1000,
  bottom: -1000,
  start: -1000,
}
const $fill: ViewStyle = { ...StyleSheet.absoluteFill }
const $menu: ThemedStyle<ViewStyle> = ({ colors }) => ({
  position: "absolute",
  overflow: "hidden",
  borderWidth: MENU_BORDER,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})
const $topEnd: ViewStyle = { end: 0, top: 0 }
const $itemsColumn: ViewStyle = { position: "absolute" }
const $bottomStart: ViewStyle = { bottom: 0, start: 0 }
const $trigger: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
})
const $dotsRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 4,
}
const $dot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 5,
  height: 5,
  borderRadius: radius.full,
  backgroundColor: colors.text,
})
const $label: TextStyle = { flexShrink: 1 }
const $item: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: ITEM_HEIGHT,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingHorizontal: spacing.md,
  paddingVertical: spacing.xs,
  borderBottomWidth: StyleSheet.hairlineWidth,
  borderBottomColor: colors.separator,
})
const $inlineUpdateDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 7,
  height: 7,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
const $updateDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  position: "absolute",
  top: 7,
  end: 7,
  width: 8,
  height: 8,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
const $headerDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  position: "absolute",
  top: 9,
  end: 9,
  width: 8,
  height: 8,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
