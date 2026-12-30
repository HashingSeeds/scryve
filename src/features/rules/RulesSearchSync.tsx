import { useEffect } from "react"
import { AppState } from "react-native"

import { useWifiConnected } from "@/features/lan/useWifiConnected"

import {
  allowRulesSearchDownloads,
  syncRulesSearch,
  useDownloadsOnMobileData,
} from "./rulesSearchDownload"

export function RulesSearchSync() {
  const wifi = useWifiConnected() === true
  const mobileData = useDownloadsOnMobileData()
  useEffect(() => allowRulesSearchDownloads(wifi || mobileData), [wifi, mobileData])
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") syncRulesSearch()
    })
    return () => subscription.remove()
  }, [])
  return null
}
