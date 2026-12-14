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
import { ClerkProvider, useAuth, useUser } from "@clerk/expo"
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
import { scopedOwnerId } from "@/features/decks/decksSync"
import { DeckSyncSession } from "@/features/decks/DeckSyncSession"
import { LocalGamePublishSession } from "@/features/game/LocalGamePublishSession"
import { NearbyOnlyWebSocket, useNearbyOnly } from "@/features/lan/nearbyOnly"
import { ManualMatchSyncSession } from "@/features/matches/ManualMatchSyncSession"

import { ClerkAuthModal } from "./ClerkAuthModal"
import { ConvexAuthReconnect, createConvexAuthHook } from "./convexAuth"
import { resourceCache } from "./resourceCache"
import { type SessionHint, useSessionHint } from "./sessionHint"
import { tokenCache } from "./tokenCache"

export interface AuthPromptOptions {
  reason?: string
}

interface AuthAccess {
  configured: boolean
  configurationMessage?: string
  isLoaded: boolean
  isSignedIn: boolean
  userId?: string
  sessionHint?: SessionHint
  authVisible: boolean
  authDismissing?: boolean
  authAttempt?: number
  signingOut: boolean
  setSigningOut: (signingOut: boolean) => void
  openAuth: (options?: AuthPromptOptions | GestureResponderEvent) => void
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
  closeAuth: () => undefined,
})

export function useAuthAccess() {
  return useContext(AuthAccessContext)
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
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false })
  const { user } = useUser()
  const revenueCat = readRevenueCatConfig()
  const [visible, setVisible] = useState(false)
  const [authDismissing, setAuthDismissing] = useState(false)
  const [authAttempt, setAuthAttempt] = useState(0)
  const [authReason, setAuthReason] = useState<string>()
  // why: lives above the keyed app tree, which remounts on sign out, so the remounted account route knows to leave instead of prompting sign in.
  const [signingOut, setSigningOut] = useState(false)
  const [convexAuthRetryKey, setConvexAuthRetryKey] = useState(0)
  const sessionHint = useSessionHint({
    isLoaded: Boolean(isLoaded),
    isSignedIn: Boolean(isSignedIn),
    userId: user?.id,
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
  const openAuth = useCallback((options?: AuthPromptOptions | GestureResponderEvent) => {
    const reason =
      options && "reason" in options && typeof options.reason === "string"
        ? options.reason
        : undefined
    setAuthReason(reason)
    setAuthDismissing(false)
    setAuthAttempt((attempt) => attempt + 1)
    setVisible(true)
  }, [])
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
  const value = useMemo<AuthAccess>(
    () => ({
      configured: true,
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      userId: user?.id,
      sessionHint,
      authVisible: visible,
      authDismissing,
      authAttempt,
      signingOut,
      setSigningOut,
      openAuth,
      closeAuth,
    }),
    [
      isLoaded,
      isSignedIn,
      user?.id,
      sessionHint,
      visible,
      authDismissing,
      authAttempt,
      signingOut,
      openAuth,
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
  const convexUseAuth = useMemo(
    () => createConvexAuthHook(useAuth, convexAuthRetryKey),
    [convexAuthRetryKey],
  )
  const retryConvexAuth = useCallback(() => {
    setConvexAuthRetryKey((key) => key + 1)
  }, [])

  return (
    <ConvexProviderWithAuth client={client} useAuth={convexUseAuth}>
      <AutoAssignUsernameSession signedIn={Boolean(isLoaded && isSignedIn && !signingOut)} />
      {isLoaded && isSignedIn ? <DeckSyncSession ownerId={user?.id} /> : null}
      {isLoaded && isSignedIn ? <LocalGamePublishSession ownerId={user?.id} /> : null}
      {isLoaded && isSignedIn ? <ManualMatchSyncSession ownerId={user?.id} /> : null}
      <ConvexAuthReconnect onReconnect={retryConvexAuth} />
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
  if (!config.configured) {
    return (
      <AuthAccessContext.Provider
        value={{
          configured: false,
          configurationMessage: config.message,
          isLoaded: true,
          isSignedIn: false,
          authVisible: false,
          authDismissing: false,
          authAttempt: 0,
          signingOut: false,
          setSigningOut: () => undefined,
          openAuth: () => undefined,
          closeAuth: () => undefined,
        }}
      >
        {localReady ? children : null}
      </AuthAccessContext.Provider>
    )
  }

  return (
    <ClerkProvider
      publishableKey={config.value.clerkPublishableKey}
      tokenCache={tokenCache}
      // why: on a development Clerk instance, signOut builds this URL from window.location, which React Native lacks, so native sign out threw after removing the session.
      afterSignOutUrl={Platform.OS === "web" ? APP_ROOT_URL : undefined}
      __experimental_resourceCache={resourceCache}
    >
      <ConfiguredAuth convexUrl={config.value.convexUrl}>{children}</ConfiguredAuth>
    </ClerkProvider>
  )
}
