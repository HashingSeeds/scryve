import { Linking, Platform } from "react-native"

import type { TxKeyPath } from "@/i18n"

export const STORE_PAGE = Platform.select<{ labelTx: TxKeyPath; url: string }>({
  ios: { labelTx: "play:launch.openAppStore", url: "https://apps.apple.com/app/id6798955244" },
  android: {
    labelTx: "play:launch.openGooglePlay",
    url: "https://play.google.com/store/apps/details?id=com.sowinghope.count",
  },
})

export function openStoreReviewPage() {
  if (!STORE_PAGE) return
  const url = Platform.OS === "ios" ? `${STORE_PAGE.url}?action=write-review` : STORE_PAGE.url
  Linking.openURL(url).catch(() => undefined)
}
