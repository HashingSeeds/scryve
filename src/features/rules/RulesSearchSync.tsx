import { useEffect } from "react"
import { AppState } from "react-native"
import { useNetworkState } from "expo-network"

import { localGameRepository } from "@/features/game/localPersistence"
import { useWifiConnected } from "@/features/lan/useWifiConnected"

import {
  allowRulesSearchDownloads,
  syncRulesSearch,
  useDownloadsOnMobileData,
} from "./rulesSearchDownload"

export function RulesSearchSync() {
  const wifi = useWifiConnected() === true
  const connected = useNetworkState().isConnected !== false
  const mobileData = useDownloadsOnMobileData()
  const allowed = wifi || (mobileData && connected)
  useEffect(() => allowRulesSearchDownloads(allowed), [allowed])
  useEffect(() => localGameRepository.onSettingsChanged(syncRulesSearch), [])
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") syncRulesSearch()
    })
    return () => subscription.remove()
  }, [])
  return null
}
