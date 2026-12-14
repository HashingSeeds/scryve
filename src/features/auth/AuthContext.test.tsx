import { useEffect, type ReactNode } from "react"
import { Pressable } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"
import { ConvexReactClient } from "convex/react"

import { Text } from "@/components/Text"
import { resetDevNetwork, setDevNetworkOffline } from "@/devtools/devNetwork"
import {
  addCollectionCard,
  currentCollectionScope,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { reconnectAfterOutage } from "@/features/connected/convexReconnect"
import { setNearbyOnly } from "@/features/lan/nearbyOnly"
import { localCardDb } from "@/storage/localDb"
import { LEGACY_COLLECTION_SCOPE } from "@/storage/localDbTypes"
import { ThemeProvider } from "@/theme/context"
import { remove } from "@/utils/storage"

import { CloudProviders, useAuthAccess } from "./AuthContext"
import { writeSessionHint } from "./sessionHint"

const mockUseAuth = jest.fn(
  (_options?: unknown): { isLoaded: boolean; isSignedIn: boolean; sessionId?: string | null } => ({
    isLoaded: true,
    isSignedIn: false,
    sessionId: null,
  }),
)
const mockUseUser = jest.fn((): { user: { id: string; username?: string | null } | null } => ({
  user: { id: "user_test", username: "ada" },
}))
const mockClerkSignOut = jest.fn<Promise<void>, []>(async () => undefined)
const mockClerkProvider = jest.fn(({ children }: { children: ReactNode }) => children)
const mockConvexClient = { url: "https://example.convex.cloud" }
jest.mock("react-native/Libraries/Modal/Modal", () => {
  const React = jest.requireActual("react")
  const NativeView = jest.requireActual("react-native").View
  const MockModal = ({ children, ...props }: { children: ReactNode }) =>
    React.createElement(NativeView, props, children)
  return { __esModule: true, default: MockModal }
})
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("@clerk/expo", () => ({
  ClerkProvider: (props: { children: ReactNode }) => mockClerkProvider(props),
  useAuth: (options: unknown) => mockUseAuth(options),
  useClerk: () => ({ signOut: mockClerkSignOut }),
  useUser: () => mockUseUser(),
}))
jest.mock("./tokenCache", () => ({ tokenCache: {} }))
jest.mock("@clerk/expo/resource-cache", () => ({ resourceCache: "native-resource-cache" }))
jest.mock("@/utils/crashReporting", () => ({
  ErrorType: { HANDLED: "Handled" },
  reportCrash: jest.fn(),
}))
jest.mock("@/features/auth/config", () => ({
  readPublicCloudConfig: () => ({
    configured: true,
    value: {
      clerkPublishableKey: "pk_test_example",
      convexUrl: "https://example.convex.cloud",
      inviteOrigin: "https://example.com",
    },
  }),
}))
jest.mock("@clerk/expo/native-components", () => {
  const NativeText = jest.requireActual("react-native").Text
  return { AuthView: () => <NativeText testID="native-auth-view">Auth</NativeText> }
})
jest.mock("@/features/lan/nearbyOnly", () => ({
  ...jest.requireActual("@/features/lan/nearbyOnly"),
  NearbyOnlyWebSocket: class {},
}))
jest.mock("@/features/connected/convexReconnect", () => ({
  reconnectConvexOnNetworkReturn: () => () => undefined,
  reconnectAfterOutage: jest.fn(() => () => undefined),
}))
jest.mock("convex/react", () => ({
  ConvexProviderWithAuth: ({ children }: { children: ReactNode }) => children,
  ConvexReactClient: jest.fn(() => ({
    subscribeToConnectionState: () => () => undefined,
    close: jest.fn(async () => undefined),
  })),
  useConvex: () => mockConvexClient,
  useMutation: () => jest.fn(),
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: true }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}))
jest.mock("@/features/billing/RevenueCatContext", () => ({
  RevenueCatProvider: ({ children }: { children: ReactNode }) => children,
}))
jest.mock("@/features/collection/CollectionSyncSession", () => ({
  CollectionSyncSession: () => null,
}))
jest.mock("@/features/billing/RevenueCatSyncSession", () => ({
  RevenueCatSyncSession: () => null,
}))

function Harness() {
  const auth = useAuthAccess()
  return (
    <>
      <Pressable testID="open-auth" onPress={auth.openAuth}>
        <Text text="Open" />
      </Pressable>
      <Pressable
        testID="open-auth-with-reason"
        onPress={() => auth.openAuth({ reason: "Sign in to host an online game." })}
      >
        <Text text="Open with reason" />
      </Pressable>
      <Pressable testID="close-auth" onPress={auth.closeAuth}>
        <Text text="Close" />
      </Pressable>
      <Pressable testID="reauthenticate" onPress={() => auth.reauthenticate?.()}>
        <Text text="Reauthenticate" />
      </Pressable>
      <Text
        testID="session-recovery-state"
        text={
          auth.sessionRecovery
            ? `${auth.sessionRecovery.kind}:${auth.sessionRecovery.handle ?? ""}:${String(auth.sessionRecoveryToastVisible)}:${String(auth.sessionRecoveryBannerVisible)}`
            : "none"
        }
      />
      <Pressable testID="dismiss-play" onPress={() => auth.dismissSessionRecovery?.("play")}>
        <Text text="Dismiss play" />
      </Pressable>
      <Pressable testID="dismiss-banner" onPress={() => auth.dismissSessionRecovery?.("banner")}>
        <Text text="Dismiss banner" />
      </Pressable>
    </>
  )
}

describe("native auth experience", () => {
  it("keeps AuthView mounted while the modal is hidden and preserves pending sessions", () => {
    render(
      <ThemeProvider initialContext="light">
        <CloudProviders>
          <Harness />
        </CloudProviders>
      </ThemeProvider>,
    )
    expect(screen.getByTestId("native-auth-view")).toBeTruthy()
    expect(screen.getByTestId("auth-modal").props.visible).toBe(false)
    expect(mockUseAuth).toHaveBeenCalledWith({ treatPendingAsSignedOut: false })
    fireEvent.press(screen.getByTestId("open-auth"), { nativeEvent: { pageX: 10, pageY: 20 } })
    expect(screen.getByTestId("auth-modal").props.visible).toBe(true)
    expect(screen.getByTestId("auth-modal-reason")).toHaveTextContent(
      "Use an existing account or create a free one.",
    )
    fireEvent.press(screen.getByTestId("open-auth-with-reason"))
    expect(screen.getByTestId("auth-modal-reason")).toHaveTextContent(
      "Sign in to host an online game.",
    )
    fireEvent.press(screen.getByTestId("close-auth"))
    expect(screen.getByTestId("auth-modal").props.visible).toBe(false)
    expect(screen.getByTestId("auth-modal-reason")).toHaveTextContent(
      "Use an existing account or create a free one.",
    )
  })

  it("keeps one Convex client across nearby only and dev offline, reconnecting it at once when switched off", () => {
    jest.mocked(ConvexReactClient).mockClear()
    jest.mocked(reconnectAfterOutage).mockClear()
    resetDevNetwork()
    render(
      <ThemeProvider initialContext="light">
        <CloudProviders>
          <Harness />
        </CloudProviders>
      </ThemeProvider>,
    )
    expect(ConvexReactClient).toHaveBeenCalledTimes(1)
    expect(ConvexReactClient).toHaveBeenCalledWith("https://example.convex.cloud", {
      initialAuthTokenReuse: true,
      webSocketConstructor: expect.any(Function),
    })
    expect(reconnectAfterOutage).not.toHaveBeenCalled()

    act(() => setNearbyOnly(true))
    expect(reconnectAfterOutage).not.toHaveBeenCalled()
    act(() => setNearbyOnly(false))

    expect(ConvexReactClient).toHaveBeenCalledTimes(1)
    expect(reconnectAfterOutage).toHaveBeenCalledTimes(1)

    act(() => setDevNetworkOffline(true))
    expect(reconnectAfterOutage).toHaveBeenCalledTimes(1)
    act(() => setDevNetworkOffline(false))
    expect(ConvexReactClient).toHaveBeenCalledTimes(1)
    expect(reconnectAfterOutage).toHaveBeenCalledTimes(2)
  })

  it("passes the native Clerk resource cache alongside the token cache", () => {
    render(
      <ThemeProvider initialContext="light">
        <CloudProviders>
          <Harness />
        </CloudProviders>
      </ThemeProvider>,
    )

    expect(mockClerkProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        __experimental_resourceCache: "native-resource-cache",
        tokenCache: {},
        afterSignOutUrl: undefined,
      }),
    )
  })

  const mounts = jest.fn()
  function MountProbe() {
    useEffect(() => mounts(), [])
    return null
  }
  const app = () => (
    <ThemeProvider initialContext="light">
      <CloudProviders>
        <MountProbe />
      </CloudProviders>
    </ThemeProvider>
  )

  describe("account changes", () => {
    beforeEach(() => {
      mounts.mockClear()
      writeSessionHint({ userId: null })
    })
    afterEach(() => {
      mockUseAuth.mockReset().mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReset().mockReturnValue({ user: { id: "user_test" } })
    })
    function signIn(id: string) {
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id } })
    }
    function signOut() {
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
    }

    it("keeps the app mounted when a signed-out player signs in", () => {
      signOut()
      const view = render(app())
      signIn("user_test")
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(1)
    })

    it("starts the app fresh on sign-out and on a switch to another account", () => {
      signIn("user_test")
      const view = render(app())
      signOut()
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(2)
      signIn("user_test")
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(2)
      signIn("user_other")
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(3)
    })
  })

  describe("launch with a session hint", () => {
    beforeEach(() => {
      mounts.mockClear()
      writeSessionHint({ userId: "user_test" })
      mockUseAuth.mockReturnValue({ isLoaded: false, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
    })
    afterEach(() => {
      mockUseAuth.mockReset().mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReset().mockReturnValue({ user: { id: "user_test" } })
    })

    it("keeps the app mounted when Clerk confirms the hinted user", () => {
      const view = render(app())
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_test" } })
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(1)
    })

    it("starts the app fresh when Clerk confirms a different user", () => {
      const view = render(app())
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_other" } })
      view.rerender(app())
      expect(mounts).toHaveBeenCalledTimes(2)
    })
  })

  describe("account-scoped local collection", () => {
    const solRing = {
      game: "mtg",
      cardId: "oracle-sol",
      printingId: "fdn-259",
      name: "Sol Ring",
      setCode: "FDN",
      collectorNumber: "259",
    }

    beforeEach(() => {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
      localCardDb.clearAll()
      remove("count.auth.session-hint.v1")
    })

    afterEach(() => {
      setCollectionScope(LOCAL_COLLECTION_SCOPE)
      mockUseAuth.mockReset().mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReset().mockReturnValue({ user: { id: "user_test" } })
    })

    it("isolates each account's local collection across sign-out and sign-in", () => {
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "scenario4" } })
      const view = render(app())

      act(() => {
        addCollectionCard({ ...solRing, quantity: 3 })
      })
      expect(listCollectionEntries({ game: "mtg" })).toHaveLength(1)

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
      view.rerender(app())
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "scenario5" } })
      view.rerender(app())
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "scenario4" } })
      view.rerender(app())
      expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
        { name: "Sol Ring", quantity: 3 },
      ])
    })

    it("waits for Clerk before claiming legacy unscoped cards when no session hint exists", () => {
      localCardDb.upsertCollectionEntry(
        {
          id: "legacy-1",
          ...solRing,
          setCode: "fdn",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
          quantity: 2,
          createdAt: 1,
          updatedAt: 1,
        },
        LEGACY_COLLECTION_SCOPE,
      )
      mockUseAuth.mockReturnValue({ isLoaded: false, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
      const view = render(app())
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])
      expect(
        localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE }),
      ).toHaveLength(1)

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_existing" } })
      view.rerender(app())
      // why: unattributed legacy rows join the signed-out collection, never an account, until an explicit claim moves them.
      expect(listCollectionEntries({ game: "mtg" })).toEqual([])
      expect(
        localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE }),
      ).toMatchObject([{ id: "legacy-1", quantity: 2 }])
      expect(localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE })).toEqual([])
    })

    it("claims legacy unscoped cards into local when Clerk confirms signed out", () => {
      localCardDb.upsertCollectionEntry(
        {
          id: "legacy-local",
          ...solRing,
          setCode: "fdn",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
          quantity: 1,
          createdAt: 1,
          updatedAt: 1,
        },
        LEGACY_COLLECTION_SCOPE,
      )
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
      render(app())

      expect(listCollectionEntries({ game: "mtg" })).toMatchObject([
        { id: "legacy-local", quantity: 1 },
      ])
      expect(localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE })).toEqual([])
    })

    it("never renders children with the previous account scope on launch, sign-out, or account switch", () => {
      const seenScopes: string[] = []
      const seenCounts: number[] = []
      function ScopeProbe() {
        seenScopes.push(currentCollectionScope())
        seenCounts.push(listCollectionEntries({ game: "mtg" }).length)
        return null
      }
      const probeApp = () => (
        <ThemeProvider initialContext="light">
          <CloudProviders>
            <ScopeProbe />
          </CloudProviders>
        </ThemeProvider>
      )

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_a" } })
      const view = render(probeApp())
      expect(seenScopes).toEqual([expect.stringContaining("user_a")])

      act(() => {
        addCollectionCard({ ...solRing, quantity: 2 })
      })

      seenScopes.length = 0
      seenCounts.length = 0
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: false })
      mockUseUser.mockReturnValue({ user: null })
      view.rerender(probeApp())
      expect(seenScopes).toEqual([LOCAL_COLLECTION_SCOPE])
      expect(seenCounts).toEqual([0])

      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_a" } })
      view.rerender(probeApp())

      seenScopes.length = 0
      seenCounts.length = 0
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true })
      mockUseUser.mockReturnValue({ user: { id: "user_b" } })
      view.rerender(probeApp())
      expect(seenScopes).toEqual([expect.stringContaining("user_b")])
      expect(seenCounts).toEqual([0])
    })
  })

  describe("session recovery and reauthentication", () => {
    beforeEach(() => {
      mockClerkSignOut.mockClear()
      remove("count.auth.session-hint.v1")
      remove("count.auth.session-recovery-dismissed.v1")
    })

    afterEach(() => {
      mockUseAuth
        .mockReset()
        .mockReturnValue({ isLoaded: true, isSignedIn: false, sessionId: null })
      mockUseUser.mockReset().mockReturnValue({ user: { id: "user_test", username: "ada" } })
    })

    it("surfaces silent expiry with separate toast cooldown and banner dismissal", () => {
      writeSessionHint({
        userId: "user_ada",
        lastUserId: "user_ada",
        lastHandle: "@ada",
        signedOutByUser: false,
      })
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: false, sessionId: null })
      mockUseUser.mockReturnValue({ user: null })

      render(
        <ThemeProvider initialContext="light">
          <CloudProviders>
            <Harness />
          </CloudProviders>
        </ThemeProvider>,
      )

      expect(screen.getByTestId("session-recovery-state")).toHaveTextContent(
        "expired:@ada:true:true",
      )

      fireEvent.press(screen.getByTestId("dismiss-play"))
      expect(screen.getByTestId("session-recovery-state")).toHaveTextContent(
        "expired:@ada:false:true",
      )

      fireEvent.press(screen.getByTestId("dismiss-banner"))
      expect(screen.getByTestId("session-recovery-state")).toHaveTextContent(
        "expired:@ada:false:false",
      )
    })

    it("clears a stale signed-in Clerk session before opening auth on reauthenticate", async () => {
      let resolveSignOut!: () => void
      mockClerkSignOut.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveSignOut = resolve
          }),
      )
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true, sessionId: "sess-stale" })
      mockUseUser.mockReturnValue({ user: { id: "user_ada", username: "ada" } })

      render(
        <ThemeProvider initialContext="light">
          <CloudProviders>
            <Harness />
          </CloudProviders>
        </ThemeProvider>,
      )

      fireEvent.press(screen.getByTestId("reauthenticate"))
      expect(mockClerkSignOut).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("auth-modal").props.visible).toBe(false)

      await act(async () => {
        resolveSignOut()
        await Promise.resolve()
      })
      expect(screen.getByTestId("auth-modal").props.visible).toBe(true)
      expect(screen.getByTestId("auth-modal-reason")).toHaveTextContent(
        "Your session expired. Sign in again to reconnect your account.",
      )
    })

    it("does not open the auth modal when clearing the stale Clerk session fails", async () => {
      mockClerkSignOut.mockRejectedValueOnce(new Error("Sign out failed"))
      mockUseAuth.mockReturnValue({ isLoaded: true, isSignedIn: true, sessionId: "sess-stale" })
      mockUseUser.mockReturnValue({ user: { id: "user_ada", username: "ada" } })

      render(
        <ThemeProvider initialContext="light">
          <CloudProviders>
            <Harness />
          </CloudProviders>
        </ThemeProvider>,
      )

      fireEvent.press(screen.getByTestId("reauthenticate"))
      await act(async () => {
        await Promise.resolve()
      })
      expect(mockClerkSignOut).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("auth-modal").props.visible).toBe(false)
    })
  })
})
