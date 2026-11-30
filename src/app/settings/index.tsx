import { router, useLocalSearchParams } from "expo-router"

import { localGameRepository } from "@/features/game/localPersistence"
import { setPushPref } from "@/features/notifications/prefs"
import type { SettingsItemId } from "@/features/settings/settingsItems"
import { useSettingsOptions } from "@/features/settings/useSettingsOptions"
import { SettingsScreen } from "@/screens/SettingsScreen"
import { useAppTheme } from "@/theme/context"

export default function SettingsRoute() {
  const { setThemeContextOverride } = useAppTheme()
  const { item } = useLocalSearchParams<{ item?: SettingsItemId }>()
  const options = useSettingsOptions()
  return (
    <SettingsScreen
      initialSettings={localGameRepository.loadSettings()}
      initialItem={item}
      onBack={() => router.back()}
      onOpenAbout={() => router.push("/settings/about")}
      onOpenAppIcon={options.appIcon ? () => router.push("/settings/app-icon") : undefined}
      onOpenBlockedPlayers={
        options.blockedPlayers ? () => router.push("/settings/blocked-players") : undefined
      }
      notifications={
        options.notifications && {
          ...options.notifications,
          onChange: (kind, on) => void setPushPref(kind, on),
        }
      }
      onSettingsChange={(settings) => {
        localGameRepository.saveSettings(settings)
        setThemeContextOverride(
          settings.themePreference === "system" ? undefined : settings.themePreference,
        )
      }}
    />
  )
}
