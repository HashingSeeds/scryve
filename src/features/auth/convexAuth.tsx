import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AppState } from "react-native"
import { useConvexAuth, useConvexConnectionState } from "convex/react"

import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { ErrorType, reportCrash } from "@/utils/crashReporting"
import { isNetworkFailure } from "@/utils/networkFailure"

type ClerkAuth = {
  isLoaded: boolean
  isSignedIn: boolean | undefined
  getToken: (options?: { template?: "convex"; skipCache?: boolean }) => Promise<string | null>
  orgId: string | undefined | null
  orgRole: string | undefined | null
  sessionId: string | undefined | null
}

export function createConvexAuthHook(
  useAuthFromClerk: () => ClerkAuth,
  authenticationAttempt: number,
  forceFreshToken = false,
  onTokenNetworkFailure?: (failed: boolean) => void,
) {
  return function useConvexAuthFromClerk() {
    const { isLoaded, isSignedIn, getToken, orgId, orgRole, sessionId } = useAuthFromClerk()
    const currentGetToken = useRef(getToken)
    const consumedFreshAttempt = useRef(-1)
    // why: Convex keeps the previous session's "not authenticated" until the new token is checked, so a fresh sign-in or silent retry reads as rejected; one loading render resets it to pending.
    const signedInAttempt = isSignedIn ? `${sessionId ?? ""}:${authenticationAttempt}` : undefined
    const [settledAttempt, setSettledAttempt] = useState(signedInAttempt)
    if (settledAttempt !== signedInAttempt) setSettledAttempt(signedInAttempt)
    const sessionStarting = Boolean(signedInAttempt) && settledAttempt !== signedInAttempt

    useEffect(() => {
      currentGetToken.current = getToken
    }, [getToken])

    const fetchAccessToken = useCallback(
      async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
        const skipCache =
          forceRefreshToken ||
          (forceFreshToken && consumedFreshAttempt.current !== authenticationAttempt)
        if (forceFreshToken) consumedFreshAttempt.current = authenticationAttempt
        try {
          const token = skipCache
            ? await currentGetToken.current({ skipCache: true })
            : await currentGetToken.current()
          onTokenNetworkFailure?.(false)
          return token
        } catch (cause) {
          if (isNetworkFailure(cause)) {
            onTokenNetworkFailure?.(true)
            return null
          }
          onTokenNetworkFailure?.(false)
          reportCrash(
            cause instanceof Error ? cause : new Error("Clerk token request failed"),
            ErrorType.HANDLED,
          )
          return null
        }
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [authenticationAttempt, forceFreshToken, orgId, orgRole, sessionId],
    )

    return useMemo(
      () => ({
        isLoading: !isLoaded || sessionStarting,
        isAuthenticated: isSignedIn ?? false,
        fetchAccessToken,
      }),
      [fetchAccessToken, isLoaded, isSignedIn, sessionStarting],
    )
  }
}

export function ConvexAuthReconnect({ onReconnect }: { onReconnect: () => void }) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { isWebSocketConnected } = useConvexConnectionState()
  const wasConnected = useRef(isWebSocketConnected)
  const reconnectPending = useRef(false)

  useEffect(() => {
    const reconnected = !wasConnected.current && isWebSocketConnected
    wasConnected.current = isWebSocketConnected
    if (reconnected) reconnectPending.current = true
    if (!isWebSocketConnected || !reconnectPending.current || isLoading) return
    reconnectPending.current = false
    if (!isAuthenticated) onReconnect()
  }, [isAuthenticated, isLoading, isWebSocketConnected, onReconnect])

  return null
}

export const TOKEN_NETWORK_RETRY_DELAYS_MS = [3_000, 10_000, 30_000] as const

export function ConvexAuthSessionRecovery({
  isSignedIn,
  sessionId,
  tokenNetworkFailed = false,
  onSilentRetry,
  onStatusChange,
}: {
  isSignedIn: boolean
  sessionId?: string | null
  tokenNetworkFailed?: boolean
  onSilentRetry: () => void
  onStatusChange: (status: {
    recovering: boolean
    rejected: boolean
    authenticated: boolean
  }) => void
}) {
  const { isAuthenticated, isLoading, isRefreshing } = useConvexAuth()
  const isOnline = useConvexOnline()
  const retriedSessionRef = useRef<string | undefined>(undefined)
  const networkRetrySessionRef = useRef<string | undefined>(undefined)
  const networkRetryCountRef = useRef(0)
  const [foregroundTick, setForegroundTick] = useState(0)
  const sessionKey = isSignedIn ? (sessionId ?? "signed-in") : undefined

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        networkRetryCountRef.current = 0
        setForegroundTick((tick) => tick + 1)
      }
    })
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (!isSignedIn || !sessionKey) {
      retriedSessionRef.current = undefined
      networkRetrySessionRef.current = undefined
      networkRetryCountRef.current = 0
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return undefined
    }
    if (networkRetrySessionRef.current !== sessionKey) {
      networkRetrySessionRef.current = sessionKey
      networkRetryCountRef.current = 0
    }
    if (isAuthenticated) {
      retriedSessionRef.current = undefined
      networkRetryCountRef.current = 0
      onStatusChange({ recovering: false, rejected: false, authenticated: true })
      return undefined
    }
    if (!isOnline) {
      retriedSessionRef.current = undefined
      networkRetryCountRef.current = 0
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return undefined
    }
    if (isLoading || isRefreshing) {
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return undefined
    }
    if (tokenNetworkFailed) {
      retriedSessionRef.current = undefined
      const delay = TOKEN_NETWORK_RETRY_DELAYS_MS[networkRetryCountRef.current]
      if (delay === undefined) {
        onStatusChange({ recovering: false, rejected: false, authenticated: false })
        return undefined
      }
      onStatusChange({ recovering: true, rejected: false, authenticated: false })
      const timer = setTimeout(() => {
        networkRetryCountRef.current += 1
        onSilentRetry()
      }, delay)
      return () => clearTimeout(timer)
    }
    if (retriedSessionRef.current !== sessionKey) {
      retriedSessionRef.current = sessionKey
      onStatusChange({ recovering: true, rejected: false, authenticated: false })
      onSilentRetry()
      return undefined
    }
    onStatusChange({ recovering: false, rejected: true, authenticated: false })
    return undefined
  }, [
    foregroundTick,
    isAuthenticated,
    isLoading,
    isOnline,
    isRefreshing,
    isSignedIn,
    onSilentRetry,
    onStatusChange,
    sessionKey,
    tokenNetworkFailed,
  ])

  return null
}
