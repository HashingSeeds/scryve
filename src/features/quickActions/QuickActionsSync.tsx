import { useEffect } from "react"
import { AppState } from "react-native"
import { router, useRootNavigationState } from "expo-router"
import i18n from "i18next"

import { onQuickActionOpened, quickActionsSupported, registerQuickActions } from "./quickActions"

export function QuickActionsSync() {
  const rootNavigationState = useRootNavigationState()
  const navigationReady = Boolean(rootNavigationState?.key)

  useEffect(() => {
    if (!quickActionsSupported) return
    const sync = () => {
      if (AppState.currentState === "active") void registerQuickActions()
    }
    sync()
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void registerQuickActions()
    })
    i18n.on("languageChanged", sync)
    return () => {
      appStateSub.remove()
      i18n.off("languageChanged", sync)
    }
  }, [])

  useEffect(() => {
    if (!quickActionsSupported || !navigationReady) return
    return onQuickActionOpened((href) => router.navigate(href))
  }, [navigationReady])

  return null
}
