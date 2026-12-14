import { useState, type ReactNode } from "react"
import { ActivityIndicator } from "react-native"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { Button } from "@/components/Button"
import { Screen } from "@/components/Screen"
import { ThemeProvider } from "@/theme/context"

import { resetAutoAssignUsernameForTests } from "./autoAssignUsername"
import { ConnectedGate } from "./ConnectedGate"
import { resetConnectedProfileBootstrapForTests } from "./useConnectedProfile"

let mockSocketConnected = true
let mockConvexAuthenticated = true
let mockConvexLoading = false
let mockConvexRefreshing = false
let mockClerkLoaded = true
let mockClerkSignedIn = true
let mockUserLoaded = true
let mockUserId: string | undefined = "user-a"
let mockUsername: string | null = "existing-handle"
const mockUserUpdate = jest.fn(async (_params: { username: string }) => undefined)
const mockUserReload = jest.fn(async () => undefined)
const mockConvexAction = jest.fn(async (ref: unknown, args?: { username?: string }) =>
  ref === "ensureUsername"
    ? { status: "assigned", username: "clever-otter-42" }
    : { status: "saved", username: args?.username ?? "clever-otter-01" },
)
const mockOpenAuth = jest.fn()
const mockSyncCurrent = jest.fn(async () => "user")
const mockUsernameCheck = jest.fn(async () => ({ acceptable: true }))
const mockCachedGames = new Set<string>()
let mockCachedProjectionPublicId: string | undefined
let mockSessionHint: { userId: string | null } | undefined

jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({
    configured: true,
    isLoaded: mockClerkLoaded,
    isSignedIn: mockClerkSignedIn,
    sessionHint: mockSessionHint,
    openAuth: mockOpenAuth,
  }),
}))
jest.mock("@clerk/expo", () => ({
  useUser: () => ({
    isLoaded: mockUserLoaded,
    user: mockUserId
      ? {
          id: mockUserId,
          fullName: "Ada",
          imageUrl: undefined,
          username: mockUsername,
          reload: mockUserReload,
          update: mockUserUpdate,
        }
      : null,
  }),
}))
jest.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: mockConvexAuthenticated,
    isLoading: mockConvexLoading,
    isRefreshing: mockConvexRefreshing,
  }),
  useConvexConnectionState: () => ({ isWebSocketConnected: mockSocketConnected }),
  useMutation: () => mockSyncCurrent,
  useConvex: () => ({ action: mockConvexAction, query: mockUsernameCheck }),
}))
jest.mock("./persistence", () => ({
  ConnectedGameRepository: jest.fn((_storage, ownerId: string) => ({
    loadProjection: (gameId: string) =>
      mockCachedGames.has(`${ownerId}:${gameId}`)
        ? { publicId: mockCachedProjectionPublicId ?? gameId }
        : null,
  })),
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: {
    users: {
      syncCurrent: "syncCurrent",
      ensureUsername: "ensureUsername",
      setUsername: "setUsername",
    },
    moderation: { usernameIsAcceptable: "usernameIsAcceptable" },
  },
}))

function themed(children: ReactNode) {
  return <ThemeProvider initialContext="light">{children}</ThemeProvider>
}

function gate(children: ReactNode, onBack = jest.fn()) {
  return themed(
    <ConnectedGate allowOfflineBootstrap offlineGameId="game-public" onBack={onBack}>
      {children}
    </ConnectedGate>,
  )
}

describe("connected cold-offline and authentication gate", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetAutoAssignUsernameForTests()
    resetConnectedProfileBootstrapForTests()
    mockCachedGames.clear()
    mockCachedProjectionPublicId = undefined
    mockSessionHint = undefined
    mockSocketConnected = true
    mockConvexAuthenticated = true
    mockConvexLoading = false
    mockConvexRefreshing = false
    mockClerkLoaded = true
    mockClerkSignedIn = true
    mockUserLoaded = true
    mockUserId = "user-a"
    mockUsername = "existing-handle"
    mockUsernameCheck.mockResolvedValue({ acceptable: true })
    mockConvexAction.mockImplementation(async (ref: unknown, args?: { username?: string }) =>
      ref === "ensureUsername"
        ? { status: "assigned", username: "clever-otter-42" }
        : { status: "saved", username: args?.username ?? "clever-otter-01" },
    )
  })

  it("keeps editable setup mounted through connection checks and disconnects", async () => {
    function Draft() {
      const [life, setLife] = useState(20)
      return <Button text={`Life ${life}`} onPress={() => setLife(life + 1)} />
    }
    const setup = () =>
      themed(
        <ConnectedGate allowPendingProfile>
          <Draft />
        </ConnectedGate>,
      )
    const view = render(setup())
    await waitFor(() => expect(screen.getByText("Life 20")).toBeTruthy())
    fireEvent.press(screen.getByText("Life 20"))
    mockSocketConnected = false
    view.rerender(setup())
    expect(screen.getByText("Life 21")).toBeTruthy()
    mockSocketConnected = true
    mockConvexLoading = true
    view.rerender(setup())
    expect(screen.getByText("Life 21")).toBeTruthy()
    mockClerkSignedIn = false
    view.rerender(setup())
    expect(screen.queryByText("Life 21")).toBeNull()
    expect(screen.getByText("Sign in")).toBeTruthy()
  })

  it("keeps an established board mounted while a reconnect re-authenticates", async () => {
    const onTap = jest.fn()
    const child = <Button testID="reconnecting-board" text="Board" onPress={onTap} />
    const view = render(gate(child))
    await waitFor(() => expect(screen.getByTestId("reconnecting-board")).toBeTruthy())
    mockSocketConnected = false
    view.rerender(gate(child))
    fireEvent.press(screen.getByTestId("reconnecting-board"))
    expect(onTap).toHaveBeenCalledTimes(1)
    mockSocketConnected = true
    mockConvexLoading = true
    view.rerender(gate(child))
    expect(screen.getByTestId("reconnecting-board")).toBeTruthy()
    expect(screen.queryByText("Connecting… Local play remains available.")).toBeNull()
  })

  it("does not skip the gate after signing out and back in as the same user", async () => {
    const child = <Button testID="signed-out-board" text="Board" />
    const view = render(gate(child))
    await waitFor(() => expect(screen.getByTestId("signed-out-board")).toBeTruthy())
    mockClerkSignedIn = false
    view.rerender(gate(child))
    expect(screen.queryByTestId("signed-out-board")).toBeNull()
    mockClerkSignedIn = true
    mockConvexLoading = true
    view.rerender(gate(child))
    expect(screen.queryByTestId("signed-out-board")).toBeNull()
  })

  it("still replaces an established board when the server rejects the session", async () => {
    const child = <Button testID="rejected-board" text="Board" />
    const view = render(gate(child))
    await waitFor(() => expect(screen.getByTestId("rejected-board")).toBeTruthy())
    mockConvexAuthenticated = false
    view.rerender(gate(child))
    expect(screen.queryByTestId("rejected-board")).toBeNull()
    expect(screen.getByText("We couldn’t connect your account. Try signing in again.")).toBeTruthy()
  })

  it("renders the known owner's cached board before Convex finishes cold offline auth", () => {
    mockSocketConnected = false
    mockConvexLoading = true
    mockConvexAuthenticated = false
    mockClerkLoaded = false
    mockCachedGames.add("user-a:game-public")
    const onTap = jest.fn()
    render(gate(<Button testID="cold-offline-life-tap" text="+1" onPress={onTap} />))
    fireEvent.press(screen.getByTestId("cold-offline-life-tap"))
    expect(onTap).toHaveBeenCalledTimes(1)
    expect(mockSyncCurrent).not.toHaveBeenCalled()
  })

  it.each([
    ["unknown owner", undefined],
    ["different owner", "user-b"],
  ])("does not expose account A's cached board to an %s", (_label, ownerId) => {
    mockSocketConnected = false
    mockConvexLoading = true
    mockConvexAuthenticated = false
    mockUserId = ownerId
    mockCachedGames.add("user-a:game-public")
    render(gate(<Button testID="private-cached-board" text="+1" />))
    expect(screen.queryByTestId("private-cached-board")).toBeNull()
    expect(
      screen.getByText("Connected play is offline. Local play remains available."),
    ).toBeTruthy()
    expect(screen.queryByText(/issuer|deployment/i)).toBeNull()
  })

  describe("while Clerk restores a hinted session", () => {
    beforeEach(() => {
      mockClerkLoaded = false
      mockClerkSignedIn = false
      mockUserLoaded = false
      mockUserId = undefined
      mockConvexLoading = true
      mockConvexAuthenticated = false
    })

    it("shows the hinted owner's cached board instead of waiting on Clerk", () => {
      mockSessionHint = { userId: "user-a" }
      mockCachedGames.add("user-a:game-public")
      render(gate(<Button testID="hinted-board" text="+1" />))
      expect(screen.getByTestId("hinted-board")).toBeTruthy()
    })

    it.each([
      ["no cached copy of this game", { userId: "user-a" }, "user-b:game-public"],
      ["a hint for a different account", { userId: "user-b" }, "user-a:game-public"],
      ["a signed-out hint", { userId: null }, "user-a:game-public"],
    ])("keeps checking the session with %s", (_, hint, cached) => {
      mockSessionHint = hint
      mockCachedGames.add(cached)
      render(gate(<Button testID="hinted-board" text="+1" />))
      expect(screen.queryByTestId("hinted-board")).toBeNull()
    })

    it("keeps the board mounted when Clerk confirms the same account", () => {
      function Counter() {
        const [taps, setTaps] = useState(0)
        return <Button text={`Taps ${taps}`} onPress={() => setTaps(taps + 1)} />
      }
      mockSessionHint = { userId: "user-a" }
      mockCachedGames.add("user-a:game-public")
      const view = render(gate(<Counter />))
      fireEvent.press(screen.getByText("Taps 0"))

      mockClerkLoaded = true
      mockClerkSignedIn = true
      mockUserLoaded = true
      mockUserId = "user-a"
      mockSessionHint = undefined
      view.rerender(gate(<Counter />))

      expect(screen.getByText("Taps 1")).toBeTruthy()
    })

    it("hands over to the sign-in gate when Clerk reports the session ended", () => {
      mockSessionHint = { userId: "user-a" }
      mockCachedGames.add("user-a:game-public")
      const view = render(gate(<Button testID="hinted-board" text="+1" />))

      mockClerkLoaded = true
      mockUserLoaded = true
      mockSessionHint = undefined
      view.rerender(gate(<Button testID="hinted-board" text="+1" />))

      expect(screen.queryByTestId("hinted-board")).toBeNull()
      expect(
        screen.getByText("Sign in to play across devices. Local games remain available."),
      ).toBeTruthy()
    })
  })

  it("does not bootstrap a route from a cached projection for a different game", () => {
    mockSocketConnected = false
    mockCachedGames.add("user-a:game-public")
    mockCachedProjectionPublicId = "game-other"
    render(gate(<Button testID="wrong-game-board" text="Board" />))
    expect(screen.queryByTestId("wrong-game-board")).toBeNull()
    expect(
      screen.getByText("Connected play is offline. Local play remains available."),
    ).toBeTruthy()
  })

  it("offers re-authentication and a safe exit for a signed-out or expired session", () => {
    mockClerkSignedIn = false
    mockUserId = undefined
    const onBack = jest.fn()
    render(gate(<Button testID="private-cached-board" text="+1" />, onBack))
    expect(screen.queryByTestId("private-cached-board")).toBeNull()
    expect(
      screen.getByText("Sign in to play across devices. Local games remain available."),
    ).toBeTruthy()
    expect(screen.queryByText(/issuer|deployment/i)).toBeNull()
    fireEvent.press(screen.getByText("Sign in"))
    fireEvent.press(screen.getByText("Back to local play"))
    expect(mockOpenAuth).toHaveBeenCalledTimes(1)
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("explains an online account connection failure without implementation details", () => {
    mockConvexAuthenticated = false
    const view = render(gate(<Button testID="private-cached-board" text="+1" />))
    expect(screen.queryByTestId("private-cached-board")).toBeNull()
    expect(screen.getByText("We couldn’t connect your account. Try signing in again.")).toBeTruthy()
    expect(screen.queryByText(/issuer|deployment|Convex/i)).toBeNull()
    expect(view.UNSAFE_getByType(Screen).props.safeAreaEdges).toEqual(["top", "bottom"])
  })

  it("skips the profile gate when re-entering after an earlier successful sync", async () => {
    const child = <Button testID="warm-connected-board" text="Board" />
    const first = render(gate(child))
    await waitFor(() => expect(screen.getByTestId("warm-connected-board")).toBeTruthy())
    first.unmount()

    mockSyncCurrent.mockImplementationOnce(() => new Promise<string>(() => undefined))
    render(gate(child))

    expect(screen.getByTestId("warm-connected-board")).toBeTruthy()
    expect(screen.queryByText("Preparing your game profile…")).toBeNull()
  })

  it("withholds the loading interstitial until the reveal delay elapses", () => {
    jest.useFakeTimers()
    try {
      mockClerkLoaded = false
      mockSyncCurrent.mockImplementationOnce(() => new Promise<string>(() => undefined))
      render(gate(<Button testID="delayed-board" text="Board" />))

      expect(screen.queryByText("Checking your session… Local play remains available.")).toBeNull()
      expect(screen.queryByText("Back to local play")).toBeNull()
      expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull()

      act(() => jest.advanceTimersByTime(200))

      expect(screen.getByText("Checking your session… Local play remains available.")).toBeTruthy()
      expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  describe("auto-assigned username and manual fallback", () => {
    it("auto-assigns a suggested username via Convex without showing a blocking prompt", async () => {
      mockUsername = null
      mockUserReload.mockImplementationOnce(async () => {
        mockUsername = "clever-otter-42"
      })
      const view = render(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      await waitFor(() =>
        expect(mockConvexAction).toHaveBeenCalledWith("ensureUsername", {
          expectedClerkUserId: "user-a",
        }),
      )
      expect(mockUserReload).toHaveBeenCalledTimes(1)
      expect(screen.queryByText("Choose your player username")).toBeNull()

      view.rerender(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      await waitFor(() => expect(screen.getByTestId("board")).toBeTruthy())
    })

    async function openFallbackAndSubmit(value: string) {
      mockUsername = null
      mockConvexAction.mockResolvedValueOnce({ status: "failed" } as never)
      render(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      await waitFor(() => expect(screen.getByLabelText("Username")).toBeTruthy())
      mockConvexAction.mockClear()
      fireEvent.changeText(screen.getByLabelText("Username"), value)
      await act(async () => {
        fireEvent.press(screen.getByText("Save username"))
      })
    }

    it("falls back to manual entry on failure and refuses a username the moderation filter rejects", async () => {
      mockConvexAction.mockResolvedValueOnce({ status: "failed" } as never)
      mockConvexAction.mockResolvedValueOnce({ status: "not_allowed" } as never)
      mockUsername = null
      render(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      await waitFor(() => expect(screen.getByLabelText("Username")).toBeTruthy())
      fireEvent.changeText(screen.getByLabelText("Username"), "sh1t-lord")
      await act(async () => {
        fireEvent.press(screen.getByText("Save username"))
      })

      expect(mockConvexAction).toHaveBeenCalledWith("setUsername", {
        username: "sh1t-lord",
        expectedClerkUserId: "user-a",
      })
      expect(screen.getByText(/not allowed/)).toBeTruthy()
    })

    it("saves a username the filter accepts in the manual fallback", async () => {
      await openFallbackAndSubmit("clever-otter-01")

      expect(mockConvexAction).toHaveBeenCalledWith("setUsername", {
        username: "clever-otter-01",
        expectedClerkUserId: "user-a",
      })
      expect(screen.queryByText(/not allowed/)).toBeNull()
    })

    it("shows the offline screen instead of username setup when offline with a null username", () => {
      mockUsername = null
      mockSocketConnected = false
      render(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      expect(
        screen.getByText("Connected play is offline. Local play remains available."),
      ).toBeTruthy()
      expect(mockConvexAction).not.toHaveBeenCalled()
    })

    it("keeps username setup pending while Convex auth is refreshing", () => {
      mockUsername = null
      mockConvexRefreshing = true
      render(gate(<Button testID="board" text="board" onPress={jest.fn()} />))
      expect(screen.queryByText("Choose your player username")).toBeNull()
      expect(mockConvexAction).not.toHaveBeenCalled()
    })
  })

  it("offers retry, re-authentication, and a safe exit after profile setup fails", async () => {
    mockSyncCurrent.mockRejectedValueOnce(new Error("Could not sync profile"))
    const onBack = jest.fn()
    render(gate(<Button testID="connected-board" text="Board" />, onBack))

    await waitFor(() => expect(screen.getByText("Could not sync profile")).toBeTruthy())
    expect(screen.queryByText("Preparing your game profile…")).toBeNull()
    fireEvent.press(screen.getByText("Sign in again"))
    fireEvent.press(screen.getByText("Back to local play"))
    expect(mockOpenAuth).toHaveBeenCalledTimes(1)
    expect(onBack).toHaveBeenCalledTimes(1)

    fireEvent.press(screen.getByText("Retry connected setup"))
    await waitFor(() => expect(mockSyncCurrent).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId("connected-board")).toBeTruthy())
  })
})
