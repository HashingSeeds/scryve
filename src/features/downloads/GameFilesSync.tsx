import { useEffect } from "react"
import { AppState } from "react-native"
import { useNetworkState } from "expo-network"

import { scanModelFiles } from "@/features/decks/scanModel"
import { localGameRepository } from "@/features/game/localPersistence"
import { useWifiConnected } from "@/features/lan/useWifiConnected"
import { rulesSearchFiles } from "@/features/rules/rulesSearchFiles"

import { useDownloadsOnMobileData } from "./mobileData"

const ALL_FILES = [rulesSearchFiles, scanModelFiles]
const syncAll = () => ALL_FILES.forEach((files) => files.sync())

export function GameFilesSync() {
  const wifi = useWifiConnected() === true
  const { isConnected, type } = useNetworkState()
  const connected = isConnected !== false
  const mobileData = useDownloadsOnMobileData()
  const allowed = wifi || (mobileData && connected)
  useEffect(
    () => ALL_FILES.forEach((files) => files.allow(allowed)),
    // why: the scanner can allow one download on mobile data, and that ends when the connection changes.
    [allowed, connected, type],
  )
  useEffect(() => localGameRepository.onSettingsChanged(syncAll), [])
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") syncAll()
    })
    return () => subscription.remove()
  }, [])
  return null
}
