import { useEffect } from "react"
import { AppState } from "react-native"

import { resumeRulesSearch } from "./rulesSearchDownload"

export function RulesSearchSync() {
  useEffect(() => {
    resumeRulesSearch()
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") resumeRulesSearch()
    })
    return () => subscription.remove()
  }, [])
  return null
}
