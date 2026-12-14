import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"
import { ConvexError } from "convex/values"

import {
  clearGuestSessions,
  loadGuestSession,
  saveGuestSession,
} from "@/features/connected/guestSession"
import {
  applyGameCommand,
  asActorId,
  asDeviceId,
  asOperationId,
  createLocalGame,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"

import { InviteScannerScreen } from "./InviteScannerScreen"
import { JoinConnectedScreen } from "./JoinConnectedScreen"
import {
  connectedHarness,
  mockClaimableSeats,
  mockClaimSeat,
  resetConnectedHarness,
  themed,
} from "../../test/support/connectedHarness"

jest.mock("@clerk/expo", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createClerkMock(),
)
jest.mock("convex/react", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createConvexReactMock(),
)
jest.mock("../../convex/_generated/api", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createGeneratedApiMock(),
)

const mockCaptureAnalytics = jest.fn()
jest.mock("@/utils/analytics", () => ({
  captureAnalytics: (...args: unknown[]) => mockCaptureAnalytics(...args),
  captureGame: jest.fn(),
}))

describe("JoinConnectedScreen", () => {
  beforeEach(() => {
    resetConnectedHarness()
    clearGuestSessions()
  })

  it.each([
    { kind: "code" as const, code: "AB12CD" },
    { kind: "token" as const, token: "a".repeat(43) },
  ])("returns a scanned $kind to the embedded form before joining", async (invite) => {
    const onJoined = jest.fn()
    const onCodeChange = jest.fn()
    const view = render(
      themed(<JoinConnectedScreen embedded onJoined={onJoined} onCodeChange={onCodeChange} />),
    )
    fireEvent.press(view.getByTestId("scan-invite-button"))
    const scanner = view.UNSAFE_getByType(InviteScannerScreen)
    act(() => scanner.props.onInvite(invite))
    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(view.getByTestId("claim-seat-button")).toBeEnabled()
    if (invite.kind === "code") {
      expect(view.getByTestId("manual-code-input")).toHaveProp("value", invite.code)
      expect(onCodeChange).toHaveBeenCalledWith(invite.code)
    }
    fireEvent.press(view.getByTestId("claim-seat-button"))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
    expect(mockClaimSeat).toHaveBeenCalledWith(
      expect.objectContaining({
        ...(invite.kind === "code" ? { manualCode: invite.code } : { token: invite.token }),
        editsAnySeat: true,
      }),
    )
  })

  it("keeps typed code when the embedded scanner is cancelled", () => {
    const view = render(themed(<JoinConnectedScreen embedded onJoined={jest.fn()} />))
    fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
    fireEvent.press(view.getByTestId("scan-invite-button"))
    act(() => view.UNSAFE_getByType(InviteScannerScreen).props.onCancel())
    expect(view.getByTestId("manual-code-input")).toHaveProp("value", "AB12CD")
    expect(mockClaimSeat).not.toHaveBeenCalled()
  })

  it("does not report a failed request when navigation throws after joining", async () => {
    mockCaptureAnalytics.mockClear()
    render(
      themed(
        <JoinConnectedScreen
          initialCode="AB12CD"
          onJoined={() => {
            throw new Error("Navigation failed")
          }}
        />,
      ),
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })
    expect(mockCaptureAnalytics.mock.calls).toEqual([
      ["connection_attempt", { action: "join", stage: "started" }],
      ["connection_attempt", { action: "join", stage: "succeeded" }],
    ])
    expect(screen.getByText("Navigation failed")).toBeTruthy()
  })

  it("joins a Cloud lobby directly while signed out without opening Clerk and stores the guest session", async () => {
    mockClaimSeat.mockResolvedValueOnce({
      publicId: "game-public",
      seat: 2,
      guestToken: "guest-token-join-1234567890",
    })
    const request = jest.fn()
    const onScan = jest.fn()
    const onJoined = jest.fn()
    const view = render(
      themed(
        <JoinConnectedScreen
          onJoined={onJoined}
          onScan={onScan}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    expect(view.getByTestId("join-signed-out-hint")).toHaveTextContent(
      "Play online without an account. Sign in to sync history and use decks.",
    )
    fireEvent.changeText(view.getByTestId("guest-join-name-input"), "Sam")
    fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
    fireEvent.press(view.getByTestId("scan-invite-button"))
    expect(onScan).toHaveBeenCalledTimes(1)
    expect(request).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.press(view.getByTestId("claim-seat-button"))
    })

    expect(request).not.toHaveBeenCalled()
    expect(mockClaimableSeats).toHaveBeenCalledWith(
      expect.objectContaining({ manualCode: "AB12CD", deviceId: expect.any(String) }),
    )
    expect(mockClaimSeat).toHaveBeenCalledWith(
      expect.objectContaining({
        manualCode: "AB12CD",
        displayName: "Sam",
        deviceId: expect.any(String),
      }),
    )
    expect(loadGuestSession("game-public")).toMatchObject({
      publicId: "game-public",
      guestToken: "guest-token-join-1234567890",
      seat: 2,
      isHost: false,
      displayName: "Sam",
    })
    expect(onJoined).toHaveBeenCalledWith("game-public")
  })

  it("reuses a saved guest token when re-joining the same Cloud lobby", async () => {
    saveGuestSession({
      publicId: "game-public",
      guestToken: "existing-guest-token-999999",
      seat: 2,
      isHost: false,
      displayName: "Sam",
    })
    mockClaimableSeats.mockResolvedValueOnce({
      publicId: "game-public",
      mode: "connected",
      seats: [],
    })
    mockClaimSeat.mockResolvedValueOnce({
      publicId: "game-public",
      seat: 2,
      guestToken: "existing-guest-token-999999",
    })
    const onJoined = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          initialCode="AB12CD"
          onJoined={onJoined}
          access={{ ready: false, loading: false, signedIn: false, request: jest.fn() }}
        />,
      ),
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(mockClaimSeat).toHaveBeenCalledWith(
      expect.objectContaining({ guestToken: "existing-guest-token-999999" }),
    )
    expect(onJoined).toHaveBeenCalledWith("game-public")
  })

  it("shows a missing-code error while signed out without opening Clerk", async () => {
    mockClaimableSeats.mockResolvedValueOnce({ invalid: true, seats: [] })
    const request = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={jest.fn()}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "TYPO99")
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "No game has that code. For a nearby game, join the host's Wi-Fi.",
    )
    expect(screen.queryByTestId("join-guest-rate-limit-card")).toBeNull()
    expect(request).not.toHaveBeenCalled()
    expect(mockClaimSeat).not.toHaveBeenCalled()
  })

  it("ignores stale join lookup results when the invite code changes mid-flight", async () => {
    let resolveFirst!: (value: { publicId: string; mode: string; seats: number[] }) => void
    mockClaimableSeats.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
    )
    const onJoined = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={onJoined}
          access={{ ready: false, loading: false, signedIn: false, request: jest.fn() }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    fireEvent.press(screen.getByTestId("claim-seat-button"))

    fireEvent.changeText(screen.getByTestId("manual-code-input"), "XY34ZW")
    await act(async () => {
      resolveFirst({ publicId: "stale-game", mode: "connected", seats: [] })
      await Promise.resolve()
    })

    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(onJoined).not.toHaveBeenCalled()
    expect(screen.getByTestId("claim-seat-button")).toBeEnabled()
  })

  it("deduplicates synchronous double-taps while a join lookup is running", async () => {
    let resolveLookup!: (value: { publicId: string; mode: string; seats: number[] }) => void
    mockClaimableSeats.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLookup = resolve
        }),
    )
    const onJoined = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={onJoined}
          access={{ ready: false, loading: false, signedIn: false, request: jest.fn() }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    const button = screen.getByTestId("claim-seat-button")
    fireEvent.press(button)
    fireEvent.press(button)

    expect(mockClaimableSeats).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveLookup({ publicId: "game-public", mode: "connected", seats: [] })
      await Promise.resolve()
    })
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("shows localized update-required feedback while signed out without opening Clerk", async () => {
    mockClaimableSeats.mockRejectedValueOnce(
      new ConvexError({ code: "update_required", message: "Update Scryve to join this game" }),
    )
    const request = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={jest.fn()}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent("Update Scryve to join this game")
    expect(request).not.toHaveBeenCalled()
  })

  it("shows the invalid-invite error for a dead invite token while signed out", async () => {
    mockClaimableSeats.mockResolvedValueOnce({ invalid: true, seats: [] })
    const request = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          inviteToken={"t".repeat(43)}
          onJoined={jest.fn()}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "Invite is invalid, expired, or revoked",
    )
    expect(request).not.toHaveBeenCalled()
  })

  it("shows a single offline notice when tapping join while signed out and offline", async () => {
    connectedHarness.socketConnected = false
    const request = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={jest.fn()}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(
      screen.getAllByText(
        "Reconnect to claim a seat. Seat claims are online-only and are never queued.",
      ),
    ).toHaveLength(1)
    expect(mockClaimableSeats).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })

  it("surfaces the guest limit card only on guest_rate_limited, lets sign-in auto-continue, and offers Nearby", async () => {
    mockClaimSeat.mockRejectedValueOnce(
      new ConvexError({
        code: "guest_rate_limited",
        message: "Guest play limit reached",
        retryAfterMs: 30_000,
      }),
    )
    const request = jest.fn()
    const onUseNearby = jest.fn()
    const onJoined = jest.fn()
    const form = (ready: boolean) =>
      themed(
        <JoinConnectedScreen
          onJoined={onJoined}
          onUseNearby={onUseNearby}
          access={{ ready, loading: false, signedIn: ready, request }}
        />,
      )
    const view = render(form(false))
    fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
    await act(async () => {
      fireEvent.press(view.getByTestId("claim-seat-button"))
    })

    expect(view.queryByTestId("join-error")).toBeNull()
    expect(view.getByTestId("join-guest-rate-limit-card")).toBeTruthy()
    expect(request).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("join-guest-limit-nearby"))
    expect(onUseNearby).toHaveBeenCalledTimes(1)

    fireEvent.press(view.getByTestId("join-guest-limit-sign-in"))
    expect(request).toHaveBeenCalledWith("Sign in to join this online game.")

    view.rerender(form(true))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("opens sign-in and auto-continues when a guest joins a lobby that requires decks", async () => {
    mockClaimableSeats.mockRejectedValueOnce(
      new ConvexError({
        code: "deck_required_sign_in",
        message: "Sign in to join a game that requires decks",
      }),
    )
    const request = jest.fn()
    const onJoined = jest.fn()
    const form = (ready: boolean) =>
      themed(
        <JoinConnectedScreen
          onJoined={onJoined}
          access={{ ready, loading: false, signedIn: ready, request }}
        />,
      )
    const view = render(form(false))
    fireEvent.changeText(view.getByTestId("manual-code-input"), "AB12CD")
    await act(async () => {
      fireEvent.press(view.getByTestId("claim-seat-button"))
    })

    expect(request).toHaveBeenCalledWith("Sign in to join this online game.")
    expect(view.queryByTestId("join-guest-rate-limit-card")).toBeNull()

    view.rerender(form(true))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("keeps too_many_join_attempts blocked while signed out without opening Clerk", async () => {
    mockClaimableSeats.mockRejectedValueOnce(
      new ConvexError({
        code: "too_many_join_attempts",
        message: "Too many join attempts; wait a minute and try again",
      }),
    )
    const request = jest.fn()
    render(
      themed(
        <JoinConnectedScreen
          onJoined={jest.fn()}
          access={{ ready: false, loading: false, signedIn: false, request }}
        />,
      ),
    )
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "Too many join attempts; wait a minute and try again",
    )
    expect(request).not.toHaveBeenCalled()
  })

  it("claims a seat from a manual code using the profile name and a default appearance", async () => {
    const onJoined = jest.fn()
    render(themed(<JoinConnectedScreen onJoined={onJoined} />))
    expect(screen.queryByTestId("join-display-name")).toBeNull()
    expect(screen.getByTestId("join-username")).toHaveTextContent("Joining as @ada_lovelace")
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    fireEvent.press(screen.getByTestId("claim-seat-button"))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
    expect(mockClaimSeat).toHaveBeenCalledWith(
      expect.objectContaining({
        manualCode: "AB12CD",
        displayName: "ada_lovelace",
        color: "#B85636",
      }),
    )
  })

  it("requires a usable invitation code before claiming a seat", () => {
    render(themed(<JoinConnectedScreen onJoined={jest.fn()} />))
    expect(screen.getByTestId("claim-seat-button").props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")
    expect(screen.getByTestId("claim-seat-button").props.accessibilityState.disabled).toBe(false)
  })

  it("asks which seat to take when an imported game leaves several open", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 3],
    })
    const onJoined = jest.fn()
    render(themed(<JoinConnectedScreen onJoined={onJoined} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(screen.getByTestId("claim-seat-button").props.accessibilityState.disabled).toBe(true)
    expect(screen.queryByTestId("claim-seat-4-button")).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-3-button"))
    })

    expect(mockClaimSeat).toHaveBeenCalledWith(expect.objectContaining({ seat: 3 }))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("claims straight away when the invite leaves nothing to choose", async () => {
    mockClaimableSeats.mockResolvedValue({ publicId: "game-public", mode: "connected", seats: [2] })
    render(themed(<JoinConnectedScreen onJoined={jest.fn()} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.queryByTestId("claim-seat-2-button")).toBeNull()
    expect(mockClaimSeat).toHaveBeenCalledWith(expect.not.objectContaining({ seat: 2 }))
  })

  it("claims the seat a seat QR names without asking", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 3],
    })
    const onJoined = jest.fn()
    render(themed(<JoinConnectedScreen initialCode="AB12CD" initialSeat={3} onJoined={onJoined} />))

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.queryByTestId("claim-seat-2-button")).toBeNull()
    expect(mockClaimSeat).toHaveBeenCalledWith(expect.objectContaining({ seat: 3 }))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("offers the open seats when a seat QR's seat is already taken", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 4],
    })
    render(
      themed(<JoinConnectedScreen initialCode="AB12CD" initialSeat={3} onJoined={jest.fn()} />),
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "That seat was just taken. Pick another seat.",
    )
    expect(screen.getByTestId("claim-seat-2-button")).toBeTruthy()
    expect(screen.getByTestId("claim-seat-4-button")).toBeTruthy()
  })

  it("points a code no online game has at the host's Wi-Fi without claiming", async () => {
    mockClaimableSeats.mockResolvedValue({ invalid: true, seats: [] })
    const onJoined = jest.fn()
    render(themed(<JoinConnectedScreen onJoined={onJoined} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "No game has that code. For a nearby game, join the host's Wi-Fi.",
    )
    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(onJoined).not.toHaveBeenCalled()
  })

  it("shows the join limit message instead of the raw server error", async () => {
    mockClaimableSeats.mockRejectedValue(
      new ConvexError({
        code: "too_many_join_attempts",
        message: "Too many join attempts; wait a minute and try again",
      }),
    )
    render(themed(<JoinConnectedScreen onJoined={jest.fn()} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })

    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "Too many join attempts; wait a minute and try again",
    )
    expect(mockClaimSeat).not.toHaveBeenCalled()
  })

  it("re-checks open seats on every attempt and re-offers the rest when a seat is taken meanwhile", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 3],
    })
    const onJoined = jest.fn()
    render(themed(<JoinConnectedScreen onJoined={onJoined} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })
    expect(screen.getByTestId("claim-seat-3-button")).toBeTruthy()

    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 4],
    })
    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-3-button"))
    })

    expect(mockClaimSeat).not.toHaveBeenCalled()
    expect(screen.getByTestId("join-error")).toHaveTextContent(
      "That seat was just taken. Pick another seat.",
    )
    expect(screen.queryByTestId("claim-seat-3-button")).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-4-button"))
    })
    expect(mockClaimSeat).toHaveBeenCalledWith(expect.objectContaining({ seat: 4 }))
    await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
  })

  it("drops the seat picker when the invite code changes", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 3],
    })
    render(themed(<JoinConnectedScreen onJoined={jest.fn()} />))
    fireEvent.changeText(screen.getByTestId("manual-code-input"), "AB12CD")

    await act(async () => {
      fireEvent.press(screen.getByTestId("claim-seat-button"))
    })
    expect(screen.getByTestId("claim-seat-2-button")).toBeTruthy()

    fireEvent.changeText(screen.getByTestId("manual-code-input"), "XY34ZW")
    expect(screen.queryByTestId("claim-seat-2-button")).toBeNull()
    expect(screen.queryByTestId("claim-seat-3-button")).toBeNull()
    expect(screen.getByTestId("claim-seat-button")).toBeEnabled()
  })

  it("drops the seat picker when the scanned invitation is cleared", async () => {
    mockClaimableSeats.mockResolvedValue({
      publicId: "game-public",
      mode: "connected",
      seats: [2, 3],
    })
    const view = render(themed(<JoinConnectedScreen embedded onJoined={jest.fn()} />))
    fireEvent.press(view.getByTestId("scan-invite-button"))
    act(() =>
      view
        .UNSAFE_getByType(InviteScannerScreen)
        .props.onInvite({ kind: "token", token: "a".repeat(43) }),
    )

    await act(async () => {
      fireEvent.press(view.getByTestId("claim-seat-button"))
    })
    expect(view.getByTestId("claim-seat-2-button")).toBeTruthy()

    fireEvent.press(view.getByText("Use a different invitation"))
    expect(view.queryByTestId("claim-seat-2-button")).toBeNull()
    expect(view.queryByTestId("claim-seat-3-button")).toBeNull()
  })

  function saveStartedGame() {
    const fresh = createLocalGame({
      players: [
        { name: "Player 1", color: "#FF0000" },
        { name: "Player 2", color: "#0000FF" },
      ],
      startingLife: 20,
    })
    const started = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      {
        actorId: asActorId("local"),
        deviceId: asDeviceId("device"),
        now: () => Date.now(),
        operationId: () => asOperationId("operation-test-000-1"),
      },
    )
    localGameRepository.saveActiveGame(started)
    return started
  }

  describe("over a started local game", () => {
    afterEach(() => localGameRepository.clearActiveGame())

    it("asks once the invite checks out, and joins only once the game is finished", async () => {
      const started = saveStartedGame()
      const onJoined = jest.fn()
      render(themed(<JoinConnectedScreen initialCode="AB12CD" onJoined={onJoined} />))
      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-button"))
      })
      expect(screen.getByText("Finish current game?")).toBeTruthy()
      fireEvent.press(screen.getByText("Keep playing"))
      expect(localGameRepository.loadActiveGame()?.id).toBe(started.id)
      expect(mockClaimSeat).not.toHaveBeenCalled()

      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-button"))
      })
      fireEvent.press(screen.getByTestId("end-game-winner-0"))
      fireEvent.press(screen.getByTestId("confirm-end-game-button"))
      await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
      expect(localGameRepository.loadHistory()[0]).toMatchObject({
        id: started.id,
        status: "finished",
      })
    })

    it("never asks for an invite that no longer works", async () => {
      const started = saveStartedGame()
      mockClaimableSeats.mockResolvedValue({ invalid: true, seats: [] })
      render(themed(<JoinConnectedScreen initialCode="AB12CD" onJoined={jest.fn()} />))
      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-button"))
      })
      expect(screen.getByTestId("join-error")).toHaveTextContent(
        "No game has that code. For a nearby game, join the host's Wi-Fi.",
      )
      expect(screen.queryByText("Finish current game?")).toBeNull()
      expect(localGameRepository.loadActiveGame()?.id).toBe(started.id)
    })

    it("never asks when the lookup finds the lobby full", async () => {
      const started = saveStartedGame()
      mockClaimableSeats.mockRejectedValueOnce(
        new ConvexError({ code: "game_full", message: "Lobby is full" }),
      )
      render(themed(<JoinConnectedScreen initialCode="AB12CD" onJoined={jest.fn()} />))
      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-button"))
      })
      // why: the server exempts a seat this device already holds, so the lookup names the device.
      expect(mockClaimableSeats).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: expect.any(String) }),
      )
      expect(screen.getByTestId("join-error")).toHaveTextContent("Lobby is full")
      expect(screen.queryByText("Finish current game?")).toBeNull()
      expect(mockClaimSeat).not.toHaveBeenCalled()
      expect(localGameRepository.loadActiveGame()?.id).toBe(started.id)
    })

    it("asks only after the player picks one of several open seats", async () => {
      saveStartedGame()
      mockClaimableSeats.mockResolvedValue({
        publicId: "game-public",
        mode: "connected",
        seats: [2, 3],
      })
      const onJoined = jest.fn()
      render(themed(<JoinConnectedScreen initialCode="AB12CD" onJoined={onJoined} />))
      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-button"))
      })
      expect(screen.queryByText("Finish current game?")).toBeNull()

      await act(async () => {
        fireEvent.press(screen.getByTestId("claim-seat-3-button"))
      })
      expect(screen.getByText("Finish current game?")).toBeTruthy()
      fireEvent.press(screen.getByTestId("discard-game-button"))
      await waitFor(() => expect(onJoined).toHaveBeenCalledWith("game-public"))
      expect(mockClaimSeat).toHaveBeenCalledWith(expect.objectContaining({ seat: 3 }))
    })
  })
})
