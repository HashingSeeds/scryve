import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
  const sessionKey = isSignedIn ? (sessionId ?? "signed-in") : undefined

  useEffect(() => {
    if (!isSignedIn || !sessionKey) {
      retriedSessionRef.current = undefined
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return
    }
    if (isAuthenticated) {
      retriedSessionRef.current = undefined
      onStatusChange({ recovering: false, rejected: false, authenticated: true })
      return
    }
    if (!isOnline || tokenNetworkFailed) {
      retriedSessionRef.current = undefined
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return
    }
    if (isLoading || isRefreshing) {
      onStatusChange({ recovering: false, rejected: false, authenticated: false })
      return
    }
    if (retriedSessionRef.current !== sessionKey) {
      retriedSessionRef.current = sessionKey
      onStatusChange({ recovering: true, rejected: false, authenticated: false })
      onSilentRetry()
      return
    }
    onStatusChange({ recovering: false, rejected: true, authenticated: false })
  }, [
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
