import { useMemo } from "react"
import { supportsAlternateIcons } from "expo-alternate-app-icons"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { pushSupported } from "@/features/notifications/device"
import { usePushPref } from "@/features/notifications/prefs"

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
  return useMemo(
    () => ({
      appIcon: supportsAlternateIcons,
      blockedPlayers: hasCloudSession,
      notifications: notifies
        ? { feedbackReplies, renewalReminders: renews ? renewalReminders : undefined }
        : undefined,
    }),
    [feedbackReplies, hasCloudSession, notifies, renewalReminders, renews],
  )
}
