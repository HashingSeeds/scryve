import { useEffect, useRef, useState } from "react"
import { useFonts } from "expo-font"
import { SplashScreen } from "expo-router"

import { i18n, languageLoaded } from "@/i18n"
import { fontsToLoad } from "@/theme/fontsToLoad"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

export const LAUNCH_DEADLINE_MS = 8000
export const LAUNCH_FALLBACK_REVEAL_MS = 700

export function useLaunchReadiness() {
  // why: Rubik is embedded natively and CardSymbols is only used on card/deck screens, so load runtime fonts in the background without blocking first board paint.
  const [, fontError] = useFonts(fontsToLoad)
  const [launchDeadlineReached, setLaunchDeadlineReached] = useState(false)
  const [fallbackRevealReached, setFallbackRevealReached] = useState(false)
  const [languageReady, setLanguageReady] = useState(() => i18n.isInitialized)
  const nativeSplashHidden = useRef(false)

  useEffect(() => {
    void languageLoaded.finally(() => setLanguageReady(true))
  }, [])

  useEffect(() => {
    if (languageReady) return
    const revealTimer = setTimeout(() => setFallbackRevealReached(true), LAUNCH_FALLBACK_REVEAL_MS)
    const deadlineTimer = setTimeout(() => setLaunchDeadlineReached(true), LAUNCH_DEADLINE_MS)
    return () => {
      clearTimeout(revealTimer)
      clearTimeout(deadlineTimer)
    }
  }, [languageReady])

  const ready = languageReady || launchDeadlineReached

  useEffect(() => {
    // why: text falls back to a system font, and a fixed fingerprint keeps each web build from opening a new Sentry issue for a dropped download.
    if (fontError) reportCrash(fontError, ErrorType.HANDLED, { fingerprint: ["font-load"] })
  }, [fontError])

  useEffect(() => {
    if (nativeSplashHidden.current || (!fallbackRevealReached && !ready)) return
    nativeSplashHidden.current = true
    void SplashScreen.hideAsync().catch(reportCrash)
  }, [fallbackRevealReached, ready])

  return ready
}
