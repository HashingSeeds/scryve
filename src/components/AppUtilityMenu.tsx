import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { nearbyBetaAvailable } from "@/features/lan/lanAvailability"
import { setNearbyOnly, useNearbyOnly } from "@/features/lan/nearbyOnly"
import { useAppUpdate } from "@/features/updates/appUpdate"
import { updateFromStore, useStoreUpdate } from "@/features/updates/storeUpdate"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import type { DeckAction } from "./DeckActionsSheet"
import { HeaderMenuIcon } from "./Header"

export type AccountEntry = "account" | "signIn"

export type AppUtilityActions = {
  onHistory?: () => void
  onSettings: () => void
  onSupport: () => void
  onAccount: () => void
  accountEntry?: AccountEntry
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

const $headerDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  position: "absolute",
  top: 9,
  end: 9,
  width: 8,
  height: 8,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
