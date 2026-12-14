import { useEffect, useRef, useState } from "react"

export const SESSION_RECOVERY_TOAST_COOLDOWN_MS = 24 * 60 * 60 * 1000

export type SessionHint = {
  userId: string | null
  lastUserId?: string
  lastHandle?: string
  signedOutByUser?: boolean
}

export type ExpiredAccount = {
  userId: string
  handle?: string
}

let dismissedToast: { accountKey: string; until: number } | undefined
let explicitlySignedOut = false

// why: browsers are shared and their Clerk session can change in another tab, so web always waits for Clerk.
export function readSessionHint(): SessionHint | undefined {
  return undefined
}

export function writeSessionHint(hint: SessionHint): void {
  if (hint.signedOutByUser === true) {
    explicitlySignedOut = true
    dismissedToast = undefined
  } else if (hint.userId || hint.signedOutByUser === false) {
    explicitlySignedOut = false
  }
}

export function expiredAccountFromHint(_hint: SessionHint | undefined): ExpiredAccount | undefined {
  return undefined
}

export function isSessionRecoveryToastCoolingDown(accountKey: string, now = Date.now()): boolean {
  return dismissedToast?.accountKey === accountKey && dismissedToast.until > now
}

export function dismissSessionRecoveryToast(accountKey: string, now = Date.now()): void {
  dismissedToast = { accountKey, until: now + SESSION_RECOVERY_TOAST_COOLDOWN_MS }
}

export function clearSessionRecoveryToastCooldown(): void {
  dismissedToast = undefined
}

export function useSessionState({
  isLoaded,
  isSignedIn,
  userId,
  handle,
  signingOut = false,
}: {
  isLoaded: boolean
  isSignedIn: boolean
  userId: string | undefined
  handle?: string
  signingOut?: boolean
}): {
  sessionHint: SessionHint | undefined
  expiredAccount: ExpiredAccount | undefined
} {
  const [expiredAccount, setExpiredAccount] = useState<ExpiredAccount | undefined>(undefined)
  const lastConfirmedAccountRef = useRef<ExpiredAccount | undefined>(undefined)

  useEffect(() => {
    if (signingOut) {
      explicitlySignedOut = true
      lastConfirmedAccountRef.current = undefined
      setExpiredAccount(undefined)
      clearSessionRecoveryToastCooldown()
      return
    }
    if (!isLoaded) return
    if (isSignedIn) {
      if (!userId) return
      explicitlySignedOut = false
      lastConfirmedAccountRef.current = { userId, ...(handle ? { handle } : {}) }
      setExpiredAccount(undefined)
      clearSessionRecoveryToastCooldown()
      return
    }
    if (explicitlySignedOut) {
      lastConfirmedAccountRef.current = undefined
      setExpiredAccount(undefined)
      return
    }
    if (lastConfirmedAccountRef.current) {
      setExpiredAccount(lastConfirmedAccountRef.current)
    }
  }, [handle, isLoaded, isSignedIn, signingOut, userId])

  return {
    sessionHint: undefined,
    expiredAccount: isLoaded && !isSignedIn && !signingOut ? expiredAccount : undefined,
  }
}

export function useSessionHint(_session: {
  isLoaded: boolean
  isSignedIn: boolean
  userId: string | undefined
  handle?: string
  signingOut?: boolean
}): SessionHint | undefined {
  return undefined
}
