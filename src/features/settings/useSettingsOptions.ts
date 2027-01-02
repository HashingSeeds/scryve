import { useMemo } from "react"
import { supportsAlternateIcons } from "expo-alternate-app-icons"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { useOtherStores } from "@/features/collection/otherStores"
import { useDownloadsOnMobileData } from "@/features/downloads/mobileData"
import { useDownloadedMegabytes } from "@/features/downloads/useDownloadedMegabytes"
import { pushSupported } from "@/features/notifications/device"
import { usePushPref } from "@/features/notifications/prefs"
import { rulesSearchFiles } from "@/features/rules/rulesSearchFiles"

import type { SettingsOptions } from "./settingsItems"

/** why: which optional settings this player has, decided once for the Settings screen and the board search's Settings tab. */
export function useSettingsOptions(): SettingsOptions {
  const auth = useAuthAccess()
  const hasCloudSession = auth.configured && auth.isSignedIn
  const notifies = pushSupported && auth.configured
  const billing = useRevenueCat()
  const renews = hasCloudSession && billing.isCountPro
  const feedbackReplies = usePushPref("feedbackReplies")
  const renewalReminders = usePushPref("renewalReminders")
  const { choice: otherStores } = useOtherStores()
  const mobileData = useDownloadsOnMobileData()
  const megabytes = useDownloadedMegabytes()
  return useMemo(
    () => ({
      appIcon: supportsAlternateIcons,
      blockedPlayers: hasCloudSession,
      mobileData: rulesSearchFiles.supported ? { on: mobileData, megabytes } : undefined,
      otherStores,
      notifications: notifies
        ? { feedbackReplies, renewalReminders: renews ? renewalReminders : undefined }
        : undefined,
    }),
    [
      feedbackReplies,
      hasCloudSession,
      megabytes,
      mobileData,
      notifies,
      otherStores,
      renewalReminders,
      renews,
    ],
  )
}
