import { Platform } from "react-native"
import { NetworkStateType, useNetworkState } from "expo-network"

export function useWifiConnected(): boolean | undefined {
  const state = useNetworkState()
  if (Platform.OS === "web" || !state) return undefined
  if (state.isConnected === false) return false
  if (state.type === undefined || state.type === NetworkStateType.UNKNOWN) return undefined
  return state.type === NetworkStateType.WIFI || state.type === NetworkStateType.ETHERNET
}
