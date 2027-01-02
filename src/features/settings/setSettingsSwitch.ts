import { Alert } from "react-native"

import { setAffiliateLinksEnabled } from "@/features/collection/storeLinks"
import { downloadOnMobileData } from "@/features/downloads/mobileData"
import { localGameRepository, type LocalSettings } from "@/features/game/localPersistence"
import { setPushPref } from "@/features/notifications/prefs"
import { translate } from "@/i18n/translate"
import { setAnalyticsEnabled } from "@/utils/analytics"

import type { SettingsSwitchId } from "./settingsItems"

const saveLocal = (changes: Partial<LocalSettings>) =>
  localGameRepository.saveSettings({ ...localGameRepository.loadSettings(), ...changes })

/** why: flips a setting from outside the Settings screen, which holds its own copy while it is open. */
export function setSettingsSwitch(id: SettingsSwitchId, on: boolean) {
  switch (id) {
    case "haptics":
      return saveLocal({ hapticsEnabled: on })
    case "turns":
      return localGameRepository.saveTurnsEnabled(on)
    case "syncStats":
      return saveLocal({ syncStats: on })
    case "mobileData":
      return downloadOnMobileData(on)
    case "feedbackReplies":
    case "renewalReminders":
      return void setPushPref(id, on)
    case "storeLinks":
      return setAffiliateLinksEnabled(on)
    case "shareUsage":
      if (!setAnalyticsEnabled(on)) Alert.alert(translate("account:settings.privacy.saveFailed"))
  }
}
