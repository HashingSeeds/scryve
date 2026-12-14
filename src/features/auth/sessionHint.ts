import { useEffect, useRef, useState } from "react"

import { load, remove, save } from "@/utils/storage"

import { readPublicCloudConfig } from "./config"

const SESSION_HINT_KEY = "count.auth.session-hint.v1"
const RECOVERY_TOAST_DISMISSED_KEY = "count.auth.session-recovery-dismissed.v1"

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

// why: a hint from another Clerk instance or Convex deployment (dev vs production builds) must never stand in for this one.
function currentScope(): string | undefined {
  const config = readPublicCloudConfig()
  return config.configured
    ? `${config.value.clerkPublishableKey}|${config.value.convexUrl}`
    : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function cleanHint(hint: SessionHint): SessionHint {
  return {
    userId: hint.userId,
    ...(hint.lastUserId ? { lastUserId: hint.lastUserId } : {}),
    ...(hint.lastHandle ? { lastHandle: hint.lastHandle } : {}),
    ...(hint.signedOutByUser !== undefined ? { signedOutByUser: hint.signedOutByUser } : {}),
  }
}

function hintsEqual(left: SessionHint | undefined, right: SessionHint): boolean {
  return (
    left?.userId === right.userId &&
    left?.lastUserId === right.lastUserId &&
    left?.lastHandle === right.lastHandle &&
    left?.signedOutByUser === right.signedOutByUser
  )
}

export function readSessionHint(): SessionHint | undefined {
  const scope = currentScope()
  const stored = load(SESSION_HINT_KEY)
  if (!scope || typeof stored !== "object" || stored === null) return undefined
  if (!("scope" in stored) || stored.scope !== scope || !("userId" in stored)) return undefined
  const record = stored as Record<string, unknown>
  const { userId } = record
  if (userId !== null && (typeof userId !== "string" || userId.length === 0)) return undefined
  const lastUserId = nonEmptyString(record.lastUserId)
  const lastHandle = nonEmptyString(record.lastHandle)
  const signedOutByUser =
    typeof record.signedOutByUser === "boolean" ? record.signedOutByUser : undefined
  return cleanHint({ userId, lastUserId, lastHandle, signedOutByUser })
}

export function writeSessionHint(hint: SessionHint): void {
  const scope = currentScope()
  const next = cleanHint(hint)
  if (next.signedOutByUser) clearSessionRecoveryToastCooldown()
  if (!scope || hintsEqual(readSessionHint(), next)) return
  // why: a failed write must not leave the previous account's hint behind; no hint falls back to waiting for Clerk.
  if (!save(SESSION_HINT_KEY, { ...next, scope })) remove(SESSION_HINT_KEY)
}

export function expiredAccountFromHint(hint: SessionHint | undefined): ExpiredAccount | undefined {
  if (!hint || hint.signedOutByUser) return undefined
  const userId = hint.lastUserId ?? hint.userId ?? undefined
  if (!userId) return undefined
  return { userId, ...(hint.lastHandle ? { handle: hint.lastHandle } : {}) }
}

export function isSessionRecoveryToastCoolingDown(accountKey: string, now = Date.now()): boolean {
  const scope = currentScope()
  const stored = load(RECOVERY_TOAST_DISMISSED_KEY)
  if (!scope || typeof stored !== "object" || stored === null) return false
  const record = stored as Record<string, unknown>
  if (record.scope !== scope || record.accountKey !== accountKey) return false
  return typeof record.until === "number" && record.until > now
}

export function dismissSessionRecoveryToast(accountKey: string, now = Date.now()): void {
  const scope = currentScope()
  if (!scope) return
  save(RECOVERY_TOAST_DISMISSED_KEY, {
    scope,
    accountKey,
    until: now + SESSION_RECOVERY_TOAST_COOLDOWN_MS,
  })
}

export function clearSessionRecoveryToastCooldown(): void {
  remove(RECOVERY_TOAST_DISMISSED_KEY)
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
  const [launchHint] = useState(readSessionHint)
  const [hasLoaded, setHasLoaded] = useState(isLoaded)
  const [expiredAccount, setExpiredAccount] = useState<ExpiredAccount | undefined>(undefined)
  const lastConfirmedAccountRef = useRef<ExpiredAccount | undefined>(
    expiredAccountFromHint(launchHint),
  )

  useEffect(() => {
    if (isLoaded) setHasLoaded(true)
  }, [isLoaded])

  useEffect(() => {
    if (signingOut) {
      lastConfirmedAccountRef.current = undefined
      setExpiredAccount(undefined)
      writeSessionHint({ userId: null, signedOutByUser: true })
      return
    }
    if (!isLoaded) return
    if (isSignedIn) {
      if (!userId) return
      const nextHandle = nonEmptyString(handle)
      lastConfirmedAccountRef.current = {
        userId,
        ...(nextHandle ? { handle: nextHandle } : {}),
      }
      setExpiredAccount(undefined)
      clearSessionRecoveryToastCooldown()
      writeSessionHint({
        userId,
        lastUserId: userId,
        lastHandle: nextHandle,
        signedOutByUser: false,
      })
      return
    }

    const stored = readSessionHint()
    if (stored?.signedOutByUser) {
      lastConfirmedAccountRef.current = undefined
      setExpiredAccount(undefined)
      writeSessionHint({ userId: null, signedOutByUser: true })
      return
    }

    const expired = expiredAccountFromHint(stored) ?? lastConfirmedAccountRef.current
    if (expired) {
      lastConfirmedAccountRef.current = expired
      setExpiredAccount(expired)
      writeSessionHint({
        userId: null,
        lastUserId: expired.userId,
        lastHandle: expired.handle,
        signedOutByUser: false,
      })
      return
    }

    setExpiredAccount(undefined)
    writeSessionHint({ userId: null })
  }, [handle, isLoaded, isSignedIn, signingOut, userId])

  return {
    // why: only the launch before Clerk's first load may use the hint; Clerk also reports "not loaded" mid sign-out, when the old account must not come back.
    sessionHint: isLoaded || hasLoaded ? undefined : launchHint,
    expiredAccount: isLoaded && !isSignedIn && !signingOut ? expiredAccount : undefined,
  }
}

export function useSessionHint(session: {
  isLoaded: boolean
  isSignedIn: boolean
  userId: string | undefined
  handle?: string
  signingOut?: boolean
}): SessionHint | undefined {
  return useSessionState(session).sessionHint
}
