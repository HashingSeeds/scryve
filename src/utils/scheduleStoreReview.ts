import { AppState, Platform } from "react-native"

import { requestStoreReview } from "@/utils/storeReview"

export function scheduleStoreReview(): (() => void) | undefined {
  if (__DEV__ || Platform.OS === "web" || AppState.currentState !== "active") return undefined
  let active = true
  const timer = setTimeout(() => {
    void requestStoreReview(() => active && AppState.currentState === "active")
  }, 2000)
  const subscription = AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      active = false
      clearTimeout(timer)
    }
  })
  return () => {
    active = false
    clearTimeout(timer)
    subscription.remove()
  }
}
