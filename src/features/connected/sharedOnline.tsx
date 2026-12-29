import { useEffect, useSyncExternalStore } from "react"
import { useNetworkState } from "expo-network"

import { useConvexOnline } from "./useConvexOnline"

let online = true
const listeners = new Set<() => void>()

export const isSharedOnline = () => online

export function subscribeSharedOnline(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setSharedOnline(next: boolean) {
  if (online === next) return
  online = next
  listeners.forEach((listener) => listener())
}

/** why: Convex's connection state changes on every request, so one component reads it and lists of images share the result. */
export function ShareConvexOnline() {
  const current = useConvexOnline()
  useEffect(() => setSharedOnline(current), [current])
  return null
}

export function ShareDeviceOnline() {
  const current = useNetworkState().isConnected !== false
  useEffect(() => setSharedOnline(current), [current])
  return null
}

export const useSharedOnline = () =>
  useSyncExternalStore(subscribeSharedOnline, isSharedOnline, isSharedOnline)
