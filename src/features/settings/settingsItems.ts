import { Platform } from "react-native"
import * as Application from "expo-application"

import type { OtherStoresChoice } from "@/features/collection/otherStores"
import { affiliateLinksEnabled } from "@/features/collection/storeLinks"
import type { LaunchDestination, LocalSettings } from "@/features/game/localPersistence"
import { counterLabel, playFormatLabel, playSystemShortLabel } from "@/features/game/playSystems"
import { RENEWAL_REMINDER_DAYS } from "@/features/notifications/prefs"
import { readAppInfo } from "@/features/updates/appInfo"
import type { TxKeyPath } from "@/i18n"
import { formatNumber, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { analyticsConfigured, analyticsEnabled } from "@/utils/analytics"

export type SettingsItemId =
  | "game"
  | "players"
  | "startingLife"
  | "openTo"
  | "haptics"
  | "turns"
  | "mobileData"
  | "theme"
  | "appIcon"
  | "otherStores"
  | "feedbackReplies"
  | "renewalReminders"
  | "shareUsage"
  | "storeLinks"
  | "blockedPlayers"
  | "version"
  | "syncStats"

export type SettingsSwitchId =
  | "haptics"
  | "turns"
  | "mobileData"
  | "feedbackReplies"
  | "renewalReminders"
  | "shareUsage"
  | "storeLinks"
  | "syncStats"

export type SettingsItem = { title: string; keywords?: string } & (
  | { id: SettingsItemId; value?: string; on?: undefined }
  | { id: SettingsSwitchId; on: boolean; helper?: string }
)

export interface SettingsOptions {
  appIcon: boolean
  blockedPlayers: boolean
  mobileData?: { on: boolean; megabytes: number }
  otherStores: OtherStoresChoice
  notifications?: { feedbackReplies: boolean; renewalReminders?: boolean }
}

export const LAUNCH_DESTINATION_TX: Record<LaunchDestination, TxKeyPath> = {
  play: "account:settings.launchDestination.play",
  decks: "common:appNavigation.myCards",
  events: "common:appNavigation.events",
}

export function defaultGameLabel({ defaultSystem, defaultFormat }: LocalSettings) {
  if (!defaultSystem) return translate("systems:noSystem")
  const system = playSystemShortLabel(defaultSystem)
  return defaultFormat ? joinParts([playFormatLabel(defaultSystem, defaultFormat), system]) : system
}

export function versionSummary() {
  const { version, build } = readAppInfo()
  return Application.nativeBuildVersion ? `${version} (${build})` : version
}

/** why: every setting the Settings screen shows, in its order, so search lists them, flips a switch in place, and opens Settings at any other. */
export function settingsItems(
  settings: LocalSettings,
  options: SettingsOptions,
  shared = {
    sharing: analyticsEnabled(),
    canShare: analyticsConfigured(),
    storeLinks: affiliateLinksEnabled(),
  },
): SettingsItem[] {
  const { notifications } = options
  const items: (SettingsItem | false | undefined)[] = [
    { id: "game", title: translate("account:settings.game"), value: defaultGameLabel(settings) },
    {
      id: "players",
      title: translate("board:search.players"),
      value: formatNumber(settings.defaultPlayerCount),
    },
    {
      id: "startingLife",
      title: translate("board:search.startingCounter", {
        counter: counterLabel(settings.defaultSystem),
      }),
      value: formatNumber(settings.defaultStartingLife),
    },
    {
      id: "openTo",
      title: translate("account:settings.openScryveTo"),
      value: translate(LAUNCH_DESTINATION_TX[settings.launchDestination]),
    },
    Platform.OS !== "web" && {
      id: "haptics",
      title: translate("account:settings.haptics.label"),
      on: settings.hapticsEnabled,
    },
    {
      id: "turns",
      title: translate("account:settings.turns.label"),
      helper: translate("account:settings.turns.helper"),
      on: settings.turnTab === true,
    },
    options.mobileData && {
      id: "mobileData",
      title: translate("account:settings.mobileData.label"),
      helper: translate("account:settings.mobileData.helper", {
        megabytes: formatNumber(options.mobileData.megabytes),
      }),
      on: options.mobileData.on,
    },
    {
      id: "theme",
      title: translate("account:settings.theme.heading"),
      value: translate(`account:settings.theme.${settings.themePreference}`),
    },
    options.appIcon && { id: "appIcon", title: translate("account:settings.appIcon.heading") },
    {
      id: "otherStores",
      title: translate("account:settings.otherStores.label"),
      value: translate(`decks:collection.otherStoresChoice.${options.otherStores}`),
      keywords: `${translate("decks:collection.hideOtherStores")} TCGplayer Card Kingdom Mana Pool`,
    },
    notifications && {
      id: "feedbackReplies",
      title: translate("account:settings.notifications.feedbackReplies"),
      helper: translate("account:settings.notifications.feedbackRepliesHelper"),
      on: notifications.feedbackReplies,
    },
    notifications?.renewalReminders !== undefined && {
      id: "renewalReminders",
      title: translate("account:settings.notifications.renewalReminders"),
      helper: translate("account:settings.notifications.renewalRemindersHelper", {
        count: RENEWAL_REMINDER_DAYS,
      }),
      on: notifications.renewalReminders,
    },
    shared.canShare || shared.sharing
      ? {
          id: "shareUsage",
          title: translate("account:shareUsage"),
          helper: translate("account:settings.privacy.shareUsageHelper"),
          on: shared.sharing,
        }
      : {
          id: "shareUsage",
          title: translate("account:shareUsage"),
          value: translate("board:search.off"),
        },
    {
      id: "storeLinks",
      title: translate("account:settings.privacy.storeLinks"),
      helper: translate("account:settings.privacy.storeLinksHelper"),
      on: shared.storeLinks,
    },
    options.blockedPlayers && {
      id: "blockedPlayers",
      title: translate("connected:blockedPlayers.title"),
    },
    {
      id: "version",
      title: translate("account:settings.version"),
      value: versionSummary(),
      keywords: "beta",
    },
    {
      id: "syncStats",
      title: translate("account:settings.syncStats.label"),
      helper: translate("account:settings.syncStats.helper"),
      on: settings.syncStats ?? false,
    },
  ]
  return items.filter((item) => item !== false && item !== undefined)
}

export type OpenSettings = (item?: SettingsItemId) => void

export const settingsHref = (item?: SettingsItemId) =>
  item ? { pathname: "/settings" as const, params: { item } } : "/settings"
