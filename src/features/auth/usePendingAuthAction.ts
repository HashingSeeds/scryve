import { useCallback, useEffect, useRef, useState } from "react"
import { Platform } from "react-native"

import { useAuthAccess } from "./AuthContext"

export const SESSION_SYNC_GRACE_MS = 5000

export function usePendingAuthAction({
  ready,
  stepActive = false,
  onNextStep,
  onContinue,
}: {
  ready: boolean
  stepActive?: boolean
  onNextStep?: () => void
  onContinue: () => void
}) {
  const auth = useAuthAccess()
  const authAttempt = auth.authAttempt ?? 0
  const authDismissing = Boolean(auth.authDismissing)
  const [pending, setPending] = useState(false)
  const stepTriggered = useRef(false)
  const sawStepActive = useRef(false)
  const startedAttempt = useRef<number | undefined>(undefined)
  const latestAttempt = useRef(authAttempt)
  latestAttempt.current = authAttempt
  const latestOnContinue = useRef(onContinue)
  latestOnContinue.current = onContinue
  const latestOnNextStep = useRef(onNextStep)
  latestOnNextStep.current = onNextStep
  const hasNextStep = Boolean(onNextStep)

  const clear = useCallback(() => {
    stepTriggered.current = false
    sawStepActive.current = false
    startedAttempt.current = undefined
    setPending(false)
  }, [])

  const start = useCallback((triggerAuth: () => void, options?: { skipNextStep?: boolean }) => {
    stepTriggered.current = Boolean(options?.skipNextStep)
    sawStepActive.current = false
    startedAttempt.current = latestAttempt.current
    setPending(true)
    triggerAuth()
  }, [])

  // why: Clerk's web modal portal does not report dismissal, so only native sheets use the post-dismissal grace timeout.
  const waitingForSession =
    Platform.OS !== "web" &&
    pending &&
    !auth.authVisible &&
    !authDismissing &&
    !auth.isSignedIn &&
    !ready
  useEffect(() => {
    if (!waitingForSession) return
    // why: Clerk's native sheet closes before JS sees the new session (~0.6s on Android), so treat dismissal as cancelled only after the session has had time to land.
    const timer = setTimeout(clear, SESSION_SYNC_GRACE_MS)
    return () => clearTimeout(timer)
  }, [waitingForSession, clear])

  useEffect(() => {
    if (!pending) return
    if (startedAttempt.current !== undefined && authAttempt > startedAttempt.current + 1) {
      clear()
      return
    }
    if (auth.authVisible || authDismissing) return
    if (ready) {
      clear()
      latestOnContinue.current()
      return
    }
    if (stepActive) {
      sawStepActive.current = true
      return
    }
    if (sawStepActive.current) {
      if (hasNextStep) {
        clear()
      } else {
        sawStepActive.current = false
      }
      return
    }
    if (auth.isSignedIn && hasNextStep && !stepTriggered.current) {
      stepTriggered.current = true
      latestOnNextStep.current?.()
    }
  }, [
    pending,
    authAttempt,
    auth.authVisible,
    authDismissing,
    auth.isSignedIn,
    ready,
    stepActive,
    hasNextStep,
    clear,
  ])

  return { pending, start, cancel: clear }
}
