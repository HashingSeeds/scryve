import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Platform, type GestureResponderEvent } from "react-native"
import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/expo"
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react"

import {
  createDevNetworkWebSocket,
  devNetworkEnabled,
  useDevNetworkOffline,
} from "@/devtools/devNetwork"
import { APP_ROOT_URL, readPublicCloudConfig } from "@/features/auth/config"
import { readRevenueCatConfig, SIGNED_OUT_PURCHASES } from "@/features/billing/config"
import { RevenueCatProvider } from "@/features/billing/RevenueCatContext"
import { RevenueCatSyncSession } from "@/features/billing/RevenueCatSyncSession"
import { watchForegroundForLegacyClaim } from "@/features/collection/collectionClaim"
import {
  LOCAL_COLLECTION_SCOPE,
  claimLegacyIntoLocal,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { CollectionSyncSession } from "@/features/collection/CollectionSyncSession"
import { AutoAssignUsernameSession } from "@/features/connected/autoAssignUsername"
import {
  reconnectAfterOutage,
  reconnectConvexOnNetworkReturn,
} from "@/features/connected/convexReconnect"
import { ShareConvexOnline, ShareDeviceOnline } from "@/features/connected/sharedOnline"
import { scopedOwnerId } from "@/features/decks/decksSync"
import { DeckSyncSession } from "@/features/decks/DeckSyncSession"
import { LocalGamePublishSession } from "@/features/game/LocalGamePublishSession"
import { NearbyOnlyWebSocket, useNearbyOnly } from "@/features/lan/nearbyOnly"
import { ManualMatchSyncSession } from "@/features/matches/ManualMatchSyncSession"
import { translate } from "@/i18n/translate"

import { ClerkAuthModal } from "./ClerkAuthModal"
import { ConvexAuthReconnect, ConvexAuthSessionRecovery, createConvexAuthHook } from "./convexAuth"
import { resourceCache } from "./resourceCache"
import {
  dismissSessionRecoveryToast,
  isSessionRecoveryToastCoolingDown,
  readSessionHint,
  type SessionHint,
  useSessionState,
  writeSessionHint,
} from "./sessionHint"
import { tokenCache } from "./tokenCache"

export interface AuthPromptOptions {
  reason?: string
}

export type SessionRecoveryState = {
  kind: "expired" | "rejected"
  accountKey: string
  handle?: string
}

interface AuthAccess {
  configured: boolean
  configurationMessage?: string
  isLoaded: boolean
  isSignedIn: boolean
  userId?: string
  sessionHint?: SessionHint
  sessionRecovery?: SessionRecoveryState
  sessionRecoveryToastVisible?: boolean
  sessionRecoveryBannerVisible?: boolean
  authRecovering?: boolean
  authVisible: boolean
  authDismissing?: boolean
  authAttempt?: number
  signingOut: boolean
  setSigningOut: (signingOut: boolean) => void
  openAuth: (options?: AuthPromptOptions | GestureResponderEvent) => void
  reauthenticate?: (options?: AuthPromptOptions | GestureResponderEvent) => void
  dismissSessionRecovery?: (surface: "play" | "banner") => void
  closeAuth: () => void
}

const AuthAccessContext = createContext<AuthAccess>({
  configured: false,
  isLoaded: true,
  isSignedIn: false,
  authVisible: false,
  authDismissing: false,
  authAttempt: 0,
  signingOut: false,
  setSigningOut: () => undefined,
  openAuth: () => undefined,
  reauthenticate: () => undefined,
  dismissSessionRecovery: () => undefined,
  closeAuth: () => undefined,
})

export function useAuthAccess() {
  return useContext(AuthAccessContext)
}

function promptReason(options?: AuthPromptOptions | GestureResponderEvent) {
  return options && "reason" in options && typeof options.reason === "string"
    ? options.reason
    : undefined
}

function userHandle(
  user:
    | {
        username?: string | null
        primaryEmailAddress?: { emailAddress?: string | null } | null
      }
    | null
    | undefined,
) {
  const username = user?.username?.trim()
  if (username) return `@${username}`
  const email = user?.primaryEmailAddress?.emailAddress?.trim()
  return email || undefined
}

// why: keys the app tree. Sign-out and account switches remount so no screen keeps the old account's state; signing in keeps what the player entered, like a scanned invite.
function useAccountGeneration(userId: string | undefined) {
  const [account, setAccount] = useState({ userId, generation: 0 })
  if (account.userId === userId) return account.generation
  const generation = account.userId === undefined ? account.generation : account.generation + 1
  setAccount({ userId, generation })
  return generation
}

export function ConfiguredAuth({
  children,
  convexUrl,
}: {
  children: ReactNode
  convexUrl: string
}) {
  // Keeping pending sessions signed in prevents required session tasks from tearing down auth UI.
  const { isLoaded, isSignedIn, sessionId } = useAuth({ treatPendingAsSignedOut: false })
  const clerk = useClerk()
  const { user } = useUser()
  const revenueCat = readRevenueCatConfig()
  const [visible, setVisible] = useState(false)
  const [authDismissing, setAuthDismissing] = useState(false)
  const [authAttempt, setAuthAttempt] = useState(0)
  const [authReason, setAuthReason] = useState<string>()
  // why: lives above the keyed app tree, which remounts on sign out, so the remounted account route knows to leave instead of prompting sign in.
  const [signingOut, setSigningOut] = useState(false)
  const [reauthenticating, setReauthenticating] = useState(false)
  const reauthenticatingRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [convexAuthRetry, setConvexAuthRetry] = useState({ attempt: 0, forceFresh: false })
  const [tokenNetworkFailed, setTokenNetworkFailed] = useState(false)
  const [convexRecovery, setConvexRecovery] = useState({
    recovering: false,
    rejected: false,
    authenticated: false,
  })
  const [dismissedToastFor, setDismissedToastFor] = useState<string>()
  const [dismissedBannerFor, setDismissedBannerFor] = useState<string>()
  const activeHandle = userHandle(user)
  const { sessionHint, expiredAccount } = useSessionState({
    isLoaded: Boolean(isLoaded),
    isSignedIn: Boolean(isSignedIn),
    userId: user?.id,
    handle: activeHandle,
    signingOut,
  })
  const accountGeneration = useAccountGeneration(user?.id ?? sessionHint?.userId ?? undefined)
  const resolvedUserId =
    isLoaded && !isSignedIn ? undefined : (user?.id ?? sessionHint?.userId ?? undefined)
  const collectionScope = resolvedUserId
    ? scopedOwnerId(resolvedUserId, convexUrl)
    : LOCAL_COLLECTION_SCOPE
  const accountConfirmed = isLoaded && (!isSignedIn || Boolean(user?.id))
  const [syncedScope, setSyncedScope] = useState<{ scope: string; generation: number }>(() => {
    setCollectionScope(collectionScope)
    return { scope: collectionScope, generation: accountGeneration }
  })
  useLayoutEffect(() => {
    setCollectionScope(collectionScope)
    // why: a hint only selects the scope to display, and unattributed legacy rows must not join any account without an explicit claim, so they always land in the signed-out collection.
    if (accountConfirmed) claimLegacyIntoLocal()
    setSyncedScope({ scope: collectionScope, generation: accountGeneration })
  }, [collectionScope, accountConfirmed, accountGeneration])
  // why: hold children across launch, sign-out, and account switches until useLayoutEffect commits the target scope so no render frame reads the previous account's cards; signing in from local keeps children mounted.
  const scopeReady =
    syncedScope !== undefined &&
    (syncedScope.scope === collectionScope ||
      (syncedScope.generation === accountGeneration &&
        syncedScope.scope === LOCAL_COLLECTION_SCOPE))
  // why: anonymous only once Clerk confirms no session, since an anonymous player that later logs in to an account blocks the next anonymous purchase from merging into it.
  const billingUserId =
    user?.id ?? (isLoaded && !isSignedIn && SIGNED_OUT_PURCHASES ? null : undefined)

  const sessionRecovery = useMemo<SessionRecoveryState | undefined>(() => {
    if (isLoaded && isSignedIn && !signingOut && !reauthenticating && convexRecovery.rejected) {
      return {
        kind: "rejected",
        accountKey: user?.id ?? sessionId ?? "signed-in",
        ...(activeHandle ? { handle: activeHandle } : {}),
      }
    }
    if (expiredAccount) {
      return {
        kind: "expired",
        accountKey: expiredAccount.userId,
        ...(expiredAccount.handle ? { handle: expiredAccount.handle } : {}),
      }
    }
    return undefined
  }, [
    activeHandle,
    convexRecovery.rejected,
    expiredAccount,
    isLoaded,
    isSignedIn,
    reauthenticating,
    sessionId,
    signingOut,
    user?.id,
  ])

  useEffect(() => {
    if (signingOut || (isLoaded && isSignedIn && convexRecovery.authenticated)) {
      setDismissedToastFor(undefined)
      setDismissedBannerFor(undefined)
    }
  }, [convexRecovery.authenticated, isLoaded, isSignedIn, signingOut])

  const sessionRecoveryToastVisible = Boolean(
    sessionRecovery &&
    dismissedToastFor !== sessionRecovery.accountKey &&
    !isSessionRecoveryToastCoolingDown(sessionRecovery.accountKey),
  )
  const sessionRecoveryBannerVisible = Boolean(
    sessionRecovery && dismissedBannerFor !== sessionRecovery.accountKey,
  )

  const dismissSessionRecovery = useCallback(
    (surface: "play" | "banner") => {
      if (!sessionRecovery) return
      if (surface === "play") {
        dismissSessionRecoveryToast(sessionRecovery.accountKey)
        setDismissedToastFor(sessionRecovery.accountKey)
      } else {
        setDismissedBannerFor(sessionRecovery.accountKey)
      }
    },
    [sessionRecovery],
  )

  const presentAuthModal = useCallback((reason?: string) => {
    setAuthReason(reason)
    setAuthDismissing(false)
    setAuthAttempt((attempt) => attempt + 1)
    setVisible(true)
  }, [])

  const reauthenticate = useCallback(
    (options?: AuthPromptOptions | GestureResponderEvent) => {
      const reason = promptReason(options) ?? translate("account:sessionExpired.authReason")
      if (!isSignedIn) {
        presentAuthModal(reason)
        return
      }
      if (reauthenticatingRef.current) return
      reauthenticatingRef.current = true
      setReauthenticating(true)
      const previous = readSessionHint()
      const preservedUserId = user?.id ?? previous?.lastUserId ?? previous?.userId ?? undefined
      const preservedHandle = activeHandle ?? previous?.lastHandle
      // why: clear the stale launch hint without marking an intentional sign-out so cancelling still remembers the expired session.
      writeSessionHint({
        userId: null,
        ...(preservedUserId ? { lastUserId: preservedUserId } : {}),
        ...(preservedHandle ? { lastHandle: preservedHandle } : {}),
        signedOutByUser: false,
      })
      // why: Clerk web navigates to afterSignOutUrl unless given an in-place callback, which would tear down the route before sign-in can open.
      const signOutCall =
        Platform.OS === "web" ? clerk?.signOut?.(() => undefined) : clerk?.signOut?.()
      void Promise.resolve(signOutCall).then(
        () => {
          if (!mountedRef.current) return
          reauthenticatingRef.current = false
          setReauthenticating(false)
          presentAuthModal(reason)
        },
        () => {
          if (!mountedRef.current) return
          reauthenticatingRef.current = false
          setReauthenticating(false)
        },
      )
    },
    [activeHandle, clerk, isSignedIn, presentAuthModal, user?.id],
  )

  const openAuth = useCallback(
    (options?: AuthPromptOptions | GestureResponderEvent) => {
      if (isSignedIn && convexRecovery.rejected) {
        reauthenticate(options)
        return
      }
      presentAuthModal(promptReason(options))
    },
    [convexRecovery.rejected, isSignedIn, presentAuthModal, reauthenticate],
  )

  const closeAuth = useCallback(() => {
    setVisible((wasVisible) => {
      if (wasVisible && Platform.OS === "ios") setAuthDismissing(true)
      return false
    })
    setAuthReason(undefined)
  }, [])
  const finishAuthDismiss = useCallback(() => setAuthDismissing(false), [])
  useEffect(() => {
    if (!authDismissing) return
    // why: iOS Modal.onDismiss may not fire in tests or non-animated closes, so clear the dismissing flag after the sheet transition window.
    const timer = setTimeout(() => setAuthDismissing(false), 600)
    return () => clearTimeout(timer)
  }, [authDismissing])

  const authRecovering = convexRecovery.recovering || reauthenticating

  const value = useMemo<AuthAccess>(
    () => ({
      configured: true,
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      userId: user?.id,
      sessionHint,
      sessionRecovery,
      sessionRecoveryToastVisible,
      sessionRecoveryBannerVisible,
      authRecovering,
      authVisible: visible,
      authDismissing,
      authAttempt,
      signingOut,
      setSigningOut,
      openAuth,
      reauthenticate,
      dismissSessionRecovery,
      closeAuth,
    }),
    [
      isLoaded,
      isSignedIn,
      user?.id,
      sessionHint,
      sessionRecovery,
      sessionRecoveryToastVisible,
      sessionRecoveryBannerVisible,
      authRecovering,
      visible,
      authDismissing,
      authAttempt,
      signingOut,
      openAuth,
      reauthenticate,
      dismissSessionRecovery,
      closeAuth,
    ],
  )
  const client = useMemo(() => {
    const baseSocket = Platform.OS === "web" ? undefined : NearbyOnlyWebSocket
    const webSocketConstructor = devNetworkEnabled()
      ? createDevNetworkWebSocket(baseSocket ?? WebSocket)
      : baseSocket
    return new ConvexReactClient(convexUrl, {
      initialAuthTokenReuse: true,
      ...(webSocketConstructor ? { webSocketConstructor } : {}),
    })
  }, [convexUrl])
  const nearbyOnly = useNearbyOnly()
  const devOffline = useDevNetworkOffline()
  const forcedOffline = nearbyOnly || devOffline
  const wasForcedOffline = useRef(forcedOffline)
  useEffect(() => {
    const switchedOff = wasForcedOffline.current && !forcedOffline
    wasForcedOffline.current = forcedOffline
    return switchedOff ? reconnectAfterOutage(client) : undefined
  }, [client, forcedOffline])
  useEffect(() => reconnectConvexOnNetworkReturn(client), [client])
  const handleTokenNetworkFailure = useCallback((failed: boolean) => {
    setTokenNetworkFailed((current) => (current === failed ? current : failed))
  }, [])
  const convexUseAuth = useMemo(
    () =>
      createConvexAuthHook(
        useAuth,
        convexAuthRetry.attempt,
        convexAuthRetry.forceFresh,
        handleTokenNetworkFailure,
      ),
    [convexAuthRetry.attempt, convexAuthRetry.forceFresh, handleTokenNetworkFailure],
  )
  const retryConvexAuth = useCallback(() => {
    setTokenNetworkFailed(false)
    setConvexAuthRetry((current) => ({ attempt: current.attempt + 1, forceFresh: false }))
  }, [])
  const silentRetryConvexAuth = useCallback(() => {
    setConvexAuthRetry((current) => ({ attempt: current.attempt + 1, forceFresh: true }))
  }, [])
  const updateConvexRecovery = useCallback(
    (next: { recovering: boolean; rejected: boolean; authenticated: boolean }) => {
      setConvexRecovery((current) =>
        current.recovering === next.recovering &&
        current.rejected === next.rejected &&
        current.authenticated === next.authenticated
          ? current
          : next,
      )
    },
    [],
  )

  return (
    <ConvexProviderWithAuth client={client} useAuth={convexUseAuth}>
      <ShareConvexOnline />
      <AutoAssignUsernameSession
        signedIn={Boolean(isLoaded && isSignedIn && !signingOut && !reauthenticating)}
      />
      {isLoaded && isSignedIn ? <DeckSyncSession ownerId={user?.id} /> : null}
      {isLoaded && isSignedIn ? <LocalGamePublishSession ownerId={user?.id} /> : null}
      {isLoaded && isSignedIn ? <ManualMatchSyncSession ownerId={user?.id} /> : null}
      <ConvexAuthReconnect onReconnect={retryConvexAuth} />
      <ConvexAuthSessionRecovery
        isSignedIn={Boolean(isLoaded && isSignedIn && !signingOut && !reauthenticating)}
        sessionId={sessionId}
        tokenNetworkFailed={tokenNetworkFailed}
        onSilentRetry={silentRetryConvexAuth}
        onStatusChange={updateConvexRecovery}
      />
      {/* why: the hinted user counts as the account, so Clerk confirming that user at launch does not remount the app. */}
      <RevenueCatProvider
        key={accountGeneration}
        apiKey={revenueCat.configured ? revenueCat.value.apiKey : undefined}
        appUserID={billingUserId}
        configurationMessage={revenueCat.configured ? undefined : revenueCat.message}
        signIn={openAuth}
      >
        <AuthAccessContext.Provider value={value}>
          {revenueCat.configured && isLoaded && isSignedIn ? <RevenueCatSyncSession /> : null}
          {/* why: the claim prompt is a local move, so it runs for every signed-in account, even where billing is unconfigured or syncing never will. */}
          {scopeReady && isLoaded && isSignedIn ? (
            <CollectionSyncSession ownerId={user?.id} />
          ) : null}
          {scopeReady ? children : null}
          {/* Intentionally always mounted beside app content; visibility alone is toggled. */}
          <ClerkAuthModal
            visible={visible}
            reason={authReason}
            onDismiss={closeAuth}
            onDismissed={finishAuthDismiss}
          />
        </AuthAccessContext.Provider>
      </RevenueCatProvider>
    </ConvexProviderWithAuth>
  )
}

export function CloudProviders({ children }: { children: ReactNode }) {
  const config = readPublicCloudConfig()
  const [localReady, setLocalReady] = useState(config.configured)
  useLayoutEffect(() => {
    if (!config.configured) {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
      claimLegacyIntoLocal()
      setLocalReady(true)
    }
  }, [config.configured])
  useEffect(() => watchForegroundForLegacyClaim(), [])
  const fallback = useMemo<AuthAccess>(
    () => ({
      configured: false,
      configurationMessage: config.configured ? undefined : config.message,
      isLoaded: true,
      isSignedIn: false,
      authVisible: false,
      authDismissing: false,
      authAttempt: 0,
      signingOut: false,
      setSigningOut: () => undefined,
      openAuth: () => undefined,
      reauthenticate: () => undefined,
      dismissSessionRecovery: () => undefined,
      closeAuth: () => undefined,
    }),
    [config],
  )

  if (!config.configured) {
    return (
      <AuthAccessContext.Provider value={fallback}>
        <ShareDeviceOnline />
        {localReady ? children : null}
      </AuthAccessContext.Provider>
    )
  }

  return (
    <ClerkProvider
      publishableKey={config.value.clerkPublishableKey}
      tokenCache={tokenCache}
      __experimental_resourceCache={resourceCache}
      afterSignOutUrl={Platform.OS === "web" ? APP_ROOT_URL : undefined}
    >
      <ConfiguredAuth convexUrl={config.value.convexUrl}>{children}</ConfiguredAuth>
    </ClerkProvider>
  )
}
