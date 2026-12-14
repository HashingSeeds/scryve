import type { ComponentProps } from "react"
import { Dimensions, Modal, StyleSheet } from "react-native"
import { useKeepAwake } from "expo-keep-awake"
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react-native"
import * as convexReact from "convex/react"

import { Sheet } from "@/components/Sheet"
import { connectedBoardView } from "@/features/connected/boardView"
import {
  ConnectedGameRepository,
  connectedDeploymentScope,
  loadNewestResumeGame,
} from "@/features/connected/persistence"
import { useConnectedGame } from "@/features/connected/useConnectedGame"
import * as seatCommander from "@/features/decks/seatCommander"
import { localGameRepository } from "@/features/game/localPersistence"
import { useConnectedPregame } from "@/features/game/usePregame"

import { ConnectedBoardScreen, ConnectedBoardWithRuntime } from "./ConnectedBoardScreen"
import {
  connectedHarness,
  mockBlockPlayer,
  mockChangeLife,
  mockUndoLife,
  mockDismissFailed,
  mockEndMatch,
  mockFinish,
  mockLeave,
  mockRuntimeAbandon,
  mockReportPlayer,
  mockSetSeatPartners,
  mockSubmitCommanderDamage,
  mockSyncUser,
  mockUpdateGameSetup,
  mockUseConnectedGame,
  resetConnectedHarness,
  themed,
} from "../../test/support/connectedHarness"
import { LifeCard } from "../components/LifeCard"
import type { PlayerGridLayoutVariant } from "../features/game/playerLayouts"

jest.mock("@/features/rules/rulesSource", () => ({ prefetchRules: jest.fn() }))

jest.mock("expo-router", () => ({ useFocusEffect: jest.fn() }))

jest.mock("@clerk/expo", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createClerkMock(),
)
let mockSessionHint: { userId: string | null } | undefined
jest.mock("@/features/auth/AuthContext", () => {
  const actual = jest.requireActual<typeof import("@/features/auth/AuthContext")>(
    "@/features/auth/AuthContext",
  )
  return {
    ...actual,
    useAuthAccess: () => ({ ...actual.useAuthAccess(), sessionHint: mockSessionHint }),
  }
})
jest.mock("convex/react", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createConvexReactMock(),
)
jest.mock("@/features/connected/useConnectedGame", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createConnectedGameMock(),
)
jest.mock("../../convex/_generated/api", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createGeneratedApiMock(),
)
jest.mock("react-native-qrcode-svg", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createQrCodeMock(),
)

function openConnectedMenu() {
  fireEvent.press(screen.getByTestId("game-menu-button"))
}

function openConnectedPlayers() {
  openConnectedMenu()
  fireEvent.press(screen.getByTestId("setup-button"))
}

function reviewSyncIssues() {
  openConnectedMenu()
  fireEvent.press(screen.getByTestId("game-menu-status-line"))
}

function menuButtonLabel() {
  return screen.getByTestId("game-menu-button").props.accessibilityLabel as string
}

function openConnectedFinish() {
  openConnectedMenu()
  fireEvent.press(screen.getByTestId("end-game-button"))
}

describe("ConnectedBoardScreen", () => {
  beforeEach(resetConnectedHarness)
  afterEach(() => jest.useRealTimers())

  it("renders the unavailable shell with a back door when the board cannot hydrate offline", () => {
    const onBack = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      status: "unavailable",
      message: "This board is not saved on this device. Reconnect to load it.",
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))
    expect(screen.getByTestId("connected-board-unavailable-status").props.accessibilityLabel).toBe(
      connectedHarness.runtime.message,
    )
    fireEvent.press(screen.getByTestId("back-from-connected-board-button"))
    expect(onBack).toHaveBeenCalled()
  })

  it("pins the signed-in player's card to the bottom without opponent steppers", () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(
      StyleSheet.flatten(screen.getByTestId("connected-game-board").props.style),
    ).toMatchObject({ flex: 1, width: "100%" })
    expect(screen.queryByTestId("connected-game-board-scroll")).toBeNull()
    expect(screen.queryByTestId("life-seat-1-1")).toBeNull()
    expect(screen.queryByTestId("life-seat-1--1")).toBeNull()
    const ownedAddOne = screen.getByTestId("life-seat-2-1")
    expect(ownedAddOne.props.accessibilityState.disabled).toBe(false)
    expect(ownedAddOne.props.accessibilityLabel).toBe("Seat 2, Ada, add 1 life")
    expect(screen.queryByText("Your seat")).toBeNull()
    expect(screen.queryByText("View only")).toBeNull()
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("Your seat")
    expect(screen.getByTestId("life-card-seat-1").props.accessibilityLabel).toContain("View only")
    fireEvent.press(ownedAddOne)
    expect(mockChangeLife).toHaveBeenCalledWith("player-1", 1)
    expect(useKeepAwake).toHaveBeenCalledWith(undefined, {
      suppressDeactivateWarnings: true,
    })
  })

  it("opens on the host's layout, or the table default when it doesn't fit the seats", () => {
    const players = Array.from({ length: 4 }, (_, index) => ({
      playerId: `player-${index + 1}`,
      seat: index + 1,
      displayName: `Player ${index + 1}`,
      color: "#7C3AED",
      currentLife: 40,
      pendingDelta: 0,
      controlledByMe: index === 0,
    }))
    const selectedLayout = (layout: PlayerGridLayoutVariant) => {
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: { ...connectedHarness.runtime.projection, playerCount: 4, players, layout },
      }
      render(themed(<ConnectedBoardScreen publicId="game-public" />))
      openConnectedMenu()
      fireEvent.press(screen.getByTestId("layout-button"))
      const selected = ["auto", "tabletop"].find(
        (variant) => screen.getByTestId(`layout-${variant}`).props.accessibilityState.selected,
      )
      screen.unmount()
      return selected
    }

    expect(selectedLayout("auto")).toBe("auto")
    expect(selectedLayout("featured-last")).toBe("tabletop")
  })

  it("keeps this device's layout when the board comes back", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        playerCount: 4,
        layout: "auto",
        players: Array.from({ length: 4 }, (_, index) => ({
          playerId: `player-${index + 1}`,
          seat: index + 1,
          displayName: `Player ${index + 1}`,
          color: "#7C3AED",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: index === 0,
        })),
      },
    }
    render(themed(<ConnectedBoardScreen publicId="layout-kept" />))
    openConnectedMenu()
    fireEvent.press(screen.getByTestId("layout-button"))
    fireEvent.press(screen.getByTestId("layout-tabletop"))
    screen.unmount()

    render(themed(<ConnectedBoardScreen publicId="layout-kept" />))
    expect(screen.getByTestId("player-grid-row-2")).toBeTruthy()
    openConnectedMenu()
    fireEvent.press(screen.getByTestId("layout-button"))
    expect(screen.getByTestId("layout-tabletop").props.accessibilityState.selected).toBe(true)
  })

  it("swaps seats on this device and keeps them when the board comes back", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        playerCount: 4,
        layout: "tabletop",
        players: Array.from({ length: 4 }, (_, index) => ({
          playerId: `player-${index + 1}`,
          seat: index + 1,
          displayName: `Player ${index + 1}`,
          color: "#7C3AED",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: index === 0,
        })),
      },
    }
    const firstRowCard = () =>
      within(screen.getByTestId("player-grid-row-0")).UNSAFE_getAllByType(LifeCard)[0].props
    render(themed(<ConnectedBoardScreen publicId="seats-kept" />))
    expect(firstRowCard().playerId).toBe("player-2")
    openConnectedMenu()
    fireEvent.press(screen.getByTestId("layout-button"))
    fireEvent.press(screen.getByTestId("seat-arrangement-slot-0"))
    fireEvent.press(screen.getByTestId("seat-arrangement-slot-3"))
    expect(firstRowCard()).toMatchObject({ playerId: "player-1", seatNumber: 4 })
    screen.unmount()

    render(themed(<ConnectedBoardScreen publicId="seats-kept" />))
    expect(firstRowCard().playerId).toBe("player-1")
  })

  it("keeps a − on your seat plain while it syncs, and a mark tap submits no commander damage", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "syncing",
      projection: {
        ...connectedHarness.runtime.projection,
        commanderDamage: { totals: [], pendingClaims: [], eliminatedPlayerIds: [] },
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))

    fireEvent.press(screen.getByTestId("life-seat-2--1"))
    fireEvent.press(screen.getByTestId("life-seat-2--1"))
    expect(mockChangeLife).toHaveBeenLastCalledWith("player-1", -1)
    expect(mockChangeLife).toHaveBeenCalledTimes(2)

    fireEvent.press(screen.getByTestId("commander-mark-seat-1"))
    expect(mockSubmitCommanderDamage).not.toHaveBeenCalled()
  })

  it("shows pending, connection, and retained failure state accessibly", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      pending: [{ event: { operationId: "operation-1" } }],
      connectionStatus: "offline",
      failed: [
        {
          action: { event: { operationId: "operation-2", delta: 5 } },
          reason: "Game is not active",
        },
      ],
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("connected-game-board")).toBeTruthy()
    expect(screen.getByTestId("game-menu-signal-badge")).toHaveTextContent("!")
    expect(menuButtonLabel()).toBe("Game options. 1 change not accepted")
    reviewSyncIssues()
    expect(screen.getByText("1 change not accepted")).toBeTruthy()
    expect(screen.getByTestId("connected-failed-action").props.accessibilityRole).toBe("alert")
    fireEvent.press(screen.getByText("Dismiss after reviewing"))
    expect(mockDismissFailed).toHaveBeenCalledWith("operation-2")
  })

  it("shows actionable offline-queue backpressure", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      changeError:
        "The offline queue for pending changes is full. Reconnect and sync before making more changes.",
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(menuButtonLabel()).toBe("Game options. Changes need attention")
    reviewSyncIssues()
    expect(screen.getByTestId("connected-change-error").props.accessibilityRole).toBe("alert")
    expect(screen.getByText(/Reconnect and sync/i)).toBeTruthy()
  })

  it("signals offline on the menu button, then catching up, then a brief caught-up state", () => {
    jest.useFakeTimers()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "offline",
      pending: [
        { event: { type: "life.changed", operationId: "operation-1", playerId: "player-1" } },
      ],
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("game-menu-signal-badge")).toBeNull()
    act(() => jest.advanceTimersByTime(2_000))
    expect(screen.getByTestId("game-menu-signal-badge")).toHaveTextContent("1")
    expect(menuButtonLabel()).toBe("Game options. Offline, 1 change saved on this device")

    connectedHarness.runtime = { ...connectedHarness.runtime, connectionStatus: "syncing" }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(menuButtonLabel()).toBe("Game options. Back online, sending 1 change")

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "connected",
      pending: [],
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("game-menu-signal-badge")).toBeNull()
    act(() => jest.advanceTimersByTime(700))
    expect(menuButtonLabel()).toBe("Game options")
    jest.useRealTimers()
  })

  it("keeps an owner-scoped cached board usable offline and dims the other seats", () => {
    jest.useFakeTimers()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      status: "ready",
      source: "cache",
      connectionStatus: "offline",
      pending: [
        { event: { type: "life.changed", operationId: "operation-cached", playerId: "player-1" } },
      ],
    }

    render(themed(<ConnectedBoardScreen publicId="game-public" />))

    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("Ada")
    expect(screen.getByTestId("life-seat-2-1").props.accessibilityState.disabled).toBe(false)
    expect(screen.queryByText(/Updated .* ago/)).toBeNull()
    act(() => jest.advanceTimersByTime(3_000))
    expect(screen.getByTestId("life-status-seat-1")).toHaveTextContent(/Updated 0:0\d ago/)
    expect(screen.getByTestId("life-status-seat-2")).not.toHaveTextContent(/Updated/)
    jest.useRealTimers()
  })

  it("renders a resumed finished summary read-only with the shared menu actions disabled", () => {
    const onHistory = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        status: "finished",
        eventSequence: 12,
      },
      failed: [
        {
          action: { event: { operationId: "operation-9", delta: 5 } },
          reason: "Game is not active",
        },
      ],
    }
    render(
      themed(
        <ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} onHistory={onHistory} />,
      ),
    )
    expect(screen.getByTestId("connected-game-board")).toBeTruthy()
    reviewSyncIssues()
    expect(screen.getByText("Game over")).toBeTruthy()
    expect(screen.getByText("12 life changes accepted · final")).toBeTruthy()
    expect(screen.queryByTestId("life-seat-1-1")).toBeNull()
    expect(screen.getByTestId("life-seat-2-1").props.accessibilityState.disabled).toBe(true)
    expect(screen.queryByTestId("end-game-button")).toBeNull()
    fireEvent.press(screen.getByText("Close"))
    openConnectedMenu()
    expect(screen.queryByTestId("connected-history-button")).toBeNull()
    expect(screen.getByTestId("end-game-button").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("setup-button").props.accessibilityState.disabled).toBeFalsy()
  })

  it("falls back to ruleset and singular counter copy for legacy projections", () => {
    const failed = [
      {
        action: { event: { operationId: "operation-9", delta: 5 } },
        reason: "Game is not active",
      },
    ]
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        format: "",
        ruleset: "commander",
        eventSequence: 1,
      } as typeof connectedHarness.runtime.projection,
      failed,
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    reviewSyncIssues()
    expect(screen.getByText("Commander · starts with 40 life")).toBeTruthy()
    fireEvent.press(screen.getByText("Close"))

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, status: "finished" },
      failed,
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    reviewSyncIssues()
    expect(screen.getByText("1 life change accepted · final")).toBeTruthy()
    view.unmount()
  })

  it("reports an opponent from the board and confirms the block took effect", async () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} />))
    openConnectedPlayers()

    expect(screen.queryByTestId("report-player-seat-1")).toBeNull()
    fireEvent.press(screen.getByTestId("report-player-seat-2"))
    fireEvent.press(screen.getByText("Harassment or abuse"))
    await act(async () => {
      fireEvent.press(screen.getByTestId("submit-player-report-button"))
    })

    expect(mockReportPlayer).toHaveBeenCalledWith({
      publicId: "game-public",
      playerId: "player-2",
      reason: "harassment",
    })
    expect(screen.getByTestId("player-actions-confirmation")).toHaveTextContent(/blocked them/)
  })

  it("blocks an opponent without filing a report", async () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} />))
    openConnectedPlayers()
    await act(async () => {
      fireEvent.press(screen.getByTestId("block-player-seat-2"))
    })

    expect(mockBlockPlayer).toHaveBeenCalledWith({
      publicId: "game-public",
      playerId: "player-2",
    })
    expect(mockReportPlayer).not.toHaveBeenCalled()
  })

  it("keeps the board usable when a report fails", async () => {
    mockReportPlayer.mockRejectedValueOnce(new Error("Network unavailable") as never)
    render(themed(<ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} />))
    openConnectedPlayers()
    fireEvent.press(screen.getByTestId("report-player-seat-2"))
    await act(async () => {
      fireEvent.press(screen.getByTestId("submit-player-report-button"))
    })

    expect(screen.getByTestId("player-actions-error")).toHaveTextContent(
      /Could not complete that request/,
    )
    expect(screen.getByTestId("submit-player-report-button")).toBeTruthy()
  })

  it("uses a connected end-game pop-up that cancels and offers to abandon until a result is chosen, then to finish", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedFinish()
    expect(screen.getByTestId("connected-finish-confirmation").props.accessibilityRole).toBe(
      "alert",
    )
    fireEvent.press(screen.getByTestId("cancel-connected-finish-button"))
    expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull()
    expect(mockFinish).not.toHaveBeenCalled()

    openConnectedFinish()
    expect(screen.getByText("Abandon")).toBeTruthy()
    fireEvent.press(within(screen.getByTestId("connected-finish-confirmation")).getByText("Ada"))
    expect(screen.getByText("Finish")).toBeTruthy()
    expect(screen.queryByText("Abandon")).toBeNull()
  })

  it("lets a cloud guest leave once the server lets them go", async () => {
    const onLeave = jest.fn()
    mockLeave.mockRejectedValueOnce(new Error("Could not reach the server"))
    render(themed(<ConnectedBoardScreen publicId="game-public" onLeave={onLeave} />))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityLabel).toBe("Leave")
    fireEvent.press(screen.getByTestId("end-game-button"))
    fireEvent.press(screen.getByTestId("confirm-connected-leave"))
    expect(await screen.findByTestId("connected-leave-error")).toBeTruthy()
    expect(onLeave).not.toHaveBeenCalled()

    fireEvent.press(screen.getByTestId("confirm-connected-leave"))
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId("confirm-connected-leave").props.accessibilityState.disabled).toBe(
      true,
    )
    expect(mockLeave).toHaveBeenLastCalledWith(
      expect.objectContaining({ publicId: "game-public", deviceId: expect.any(String) }),
    )
  })

  it("lets a nearby guest leave from the menu slot a host uses to end the game", () => {
    const onLeave = jest.fn()
    function NearbyBoard() {
      const runtime = useConnectedGame("game-public", "owner")
      return (
        <ConnectedBoardWithRuntime
          publicId="game-public"
          ownerId="owner"
          cloud={false}
          runtime={runtime}
          onLeave={onLeave}
        />
      )
    }
    render(themed(<NearbyBoard />))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityLabel).toBe("Leave")
    fireEvent.press(screen.getByTestId("end-game-button"))
    fireEvent.press(screen.getByTestId("cancel-connected-leave"))
    expect(onLeave).not.toHaveBeenCalled()

    openConnectedMenu()
    fireEvent.press(screen.getByTestId("end-game-button"))
    fireEvent.press(screen.getByTestId("confirm-connected-leave"))
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it("splits a nearby attacker's mark into its partners only when the host keeps partners apart", () => {
    const commanders = jest.spyOn(seatCommander, "useSeatCommanders").mockReturnValue([
      { name: "Tymna", power: 2 },
      { name: "Kraum", power: 4 },
    ])
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        commanderDamage: { totals: [], pendingClaims: [], eliminatedPlayerIds: [] },
      },
    }
    function NearbyBoard({ partners }: { partners: boolean }) {
      const runtime = useConnectedGame("game-public", "owner")
      return (
        <ConnectedBoardWithRuntime
          publicId="game-public"
          ownerId="owner"
          cloud={false}
          partners={partners}
          runtime={runtime}
        />
      )
    }
    try {
      render(themed(<NearbyBoard partners={false} />))
      fireEvent.press(screen.getByTestId("life-seat-2--1"))
      expect(screen.getByTestId("commander-mark-seat-1")).toBeTruthy()
      expect(screen.queryByTestId("commander-mark-seat-1-partner")).toBeNull()

      screen.rerender(themed(<NearbyBoard partners />))
      expect(screen.getByTestId("commander-mark-seat-1-partner")).toBeTruthy()
      expect(screen.queryByTestId("commander-mark-seat-1-partner-name")).toBeNull()
    } finally {
      commanders.mockRestore()
    }
  })

  it("preselects the last seat standing as the winner", async () => {
    const { projection } = connectedHarness.runtime
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...projection,
        isHost: true,
        players: projection.players.map((player) =>
          player.playerId === "player-2" ? { ...player, currentLife: 0 } : player,
        ),
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedFinish()
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))

    await waitFor(() =>
      expect(mockFinish).toHaveBeenCalledWith({ kind: "win", winnerPlayerIds: ["player-1"] }),
    )
  })

  it("navigates to the connected summary after finishing with a result", async () => {
    jest.useFakeTimers()
    try {
      const onGameEnded = jest.fn()
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: { ...connectedHarness.runtime.projection, isHost: true },
      }
      render(themed(<ConnectedBoardScreen publicId="game-public" onGameEnded={onGameEnded} />))
      openConnectedFinish()
      fireEvent.press(within(screen.getByTestId("connected-finish-confirmation")).getByText("Ada"))
      fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))

      await waitFor(() => expect(mockFinish).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull())
      act(() => jest.runAllTimers())
      expect(onGameEnded).toHaveBeenCalledWith("game-public")
    } finally {
      jest.useRealTimers()
    }
  })

  it("shows the match score and lets the host call the match between games", async () => {
    const match = {
      bestOf: 3 as const,
      gameNumber: 2,
      seats: connectedHarness.runtime.projection.players.map(({ seat }, index) => ({
        seat,
        gamesWon: index === 0 ? 1 : 0,
        gamesDrawn: 0,
      })),
    }
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true, match },
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    fireEvent.press(screen.getByTestId("game-menu-status-line"))
    expect(screen.getByText("Best of 3 · Game 2")).toBeTruthy()
    expect(screen.getByTestId("end-match-button").props.accessibilityState.disabled).toBe(true)

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, match: { ...match, canEnd: true } },
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    fireEvent.press(screen.getByTestId("end-match-button"))
    fireEvent.press(screen.getByTestId("confirm-end-match-button"))
    await waitFor(() =>
      expect(mockEndMatch).toHaveBeenCalledWith({
        publicId: "game-public",
        seats: match.seats.map(({ seat }, index) => ({
          seat,
          outcome: index === 0 ? "win" : "loss",
        })),
      }),
    )
    await waitFor(() => expect(screen.queryByTestId("end-match-dialog")).toBeNull())
  })

  describe("while a match end is still sending", () => {
    let rejectEnd: (cause: Error) => void = () => undefined
    beforeEach(() => {
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          isHost: true,
          match: {
            bestOf: 3 as const,
            gameNumber: 2,
            canEnd: true,
            seats: connectedHarness.runtime.projection.players.map(({ seat }, index) => ({
              seat,
              gamesWon: index === 0 ? 1 : 0,
              gamesDrawn: 0,
            })),
          },
        },
      }
      mockEndMatch.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectEnd = reject
          }),
      )
      render(themed(<ConnectedBoardScreen publicId="game-public" />))
      openConnectedMenu()
      fireEvent.press(screen.getByTestId("game-menu-status-line"))
      fireEvent.press(screen.getByTestId("end-match-button"))
      fireEvent.press(screen.getByTestId("confirm-end-match-button"))
      fireEvent.press(screen.getByTestId("end-match-backdrop"))
    })

    it("lets the host confirm again after cancelling", () => {
      openConnectedMenu()
      fireEvent.press(screen.getByTestId("game-menu-status-line"))
      fireEvent.press(screen.getByTestId("end-match-button"))
      expect(screen.getByTestId("confirm-end-match-button").props.accessibilityState.disabled).toBe(
        false,
      )
    })

    it("shows a failure without closing the log opened since", async () => {
      openConnectedMenu()
      fireEvent.press(screen.getByTestId("history-button"))
      await act(async () => rejectEnd(new Error("Network unavailable")))
      expect(screen.getByTestId("end-match-dialog")).toBeTruthy()
      expect(screen.getByTestId("game-log-dialog")).toBeTruthy()
    })
  })

  it("follows the table to its rematch instead of the summary", () => {
    const onGameEnded = jest.fn()
    const onRematch = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        status: "finished",
        rematchPublicId: "rematch-public",
      },
    }
    render(
      themed(
        <ConnectedBoardScreen
          publicId="game-public"
          onGameEnded={onGameEnded}
          onRematch={onRematch}
        />,
      ),
    )
    expect(onRematch).toHaveBeenCalledWith("rematch-public")
    expect(onGameEnded).not.toHaveBeenCalled()
  })

  it("sends the host to the rematch the finish started", async () => {
    const onGameEnded = jest.fn()
    const onRematch = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    const board = () =>
      themed(
        <ConnectedBoardScreen
          publicId="game-public"
          onGameEnded={onGameEnded}
          onRematch={onRematch}
        />,
      )
    const view = render(board())
    openConnectedFinish()
    fireEvent.press(within(screen.getByTestId("connected-finish-confirmation")).getByText("Ada"))
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))
    await waitFor(() => expect(mockFinish).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull())

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        status: "finished",
        rematchPublicId: "rematch-public",
      },
    }
    view.rerender(board())
    await waitFor(() => expect(onRematch).toHaveBeenCalledWith("rematch-public"))
    expect(onGameEnded).not.toHaveBeenCalled()
  })

  it("navigates back to fresh connected setup after abandoning without a result", async () => {
    jest.useFakeTimers()
    try {
      const onGameEnded = jest.fn()
      const onGameAbandoned = jest.fn()
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: { ...connectedHarness.runtime.projection, isHost: true },
      }
      render(
        themed(
          <ConnectedBoardScreen
            publicId="game-public"
            onGameEnded={onGameEnded}
            onGameAbandoned={onGameAbandoned}
          />,
        ),
      )
      openConnectedFinish()
      fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))

      await waitFor(() => expect(mockRuntimeAbandon).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull())
      act(() => jest.runAllTimers())
      expect(onGameAbandoned).toHaveBeenCalledTimes(1)
      expect(onGameEnded).not.toHaveBeenCalled()
      expect(mockFinish).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("submits connected finish only once while the mutation is pending", async () => {
    let resolveFinish: (finished: boolean) => void = () => undefined
    mockFinish.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveFinish = resolve
      }),
    )
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedFinish()
    fireEvent.press(within(screen.getByTestId("connected-finish-confirmation")).getByText("Ada"))
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))
    expect(mockFinish).toHaveBeenCalledTimes(1)

    await act(async () => resolveFinish(true))
    await waitFor(() => expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull())
  })

  it("keeps connected finish unavailable while offline or life changes are pending", () => {
    const failed = [
      {
        action: { event: { operationId: "operation-9", delta: 5 } },
        reason: "Game is not active",
      },
    ]
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "offline",
      projection: { ...connectedHarness.runtime.projection, isHost: true },
      failed,
    }
    const offline = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityLabel).toBe(
      "End, needs connection",
    )
    fireEvent.press(screen.getByTestId("end-game-button"))
    expect(screen.getByTestId("connected-status-dialog")).toBeTruthy()
    expect(screen.getByText("Needs a connection")).toBeTruthy()
    expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull()
    offline.unmount()

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "syncing",
      pending: [
        { event: { type: "life.changed", operationId: "operation-1", playerId: "player-1" } },
      ],
      projection: { ...connectedHarness.runtime.projection, isHost: true },
      failed,
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityLabel).toBe(
      "End, sending changes",
    )
    fireEvent.press(screen.getByTestId("end-game-button"))
    expect(screen.getByText("After your changes send")).toBeTruthy()
    expect(screen.queryByText("1 pending")).toBeNull()
  })

  it("leaves a moment of sending off the End action but still explains it when pressed", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "syncing",
      pending: [
        {
          event: { type: "life.changed", operationId: "operation-1", playerId: "player-1" },
          queuedAt: Date.now(),
        },
      ],
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityLabel).toBe("End")

    fireEvent.press(screen.getByTestId("end-game-button"))
    expect(screen.getByTestId("connected-status-dialog")).toBeTruthy()
    expect(screen.getByText("After your changes send")).toBeTruthy()
    expect(screen.getByText("Sending 1")).toBeTruthy()
    expect(screen.queryByTestId("connected-finish-confirmation")).toBeNull()
  })

  it("shows another seat's new life on its card and in the winner picker", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        eventSequence: 1,
        players: connectedHarness.runtime.projection.players.map((player) =>
          player.playerId === "player-2" ? { ...player, currentLife: 33 } : player,
        ),
      },
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))

    expect(screen.getByTestId("life-total-seat-1").props.children).toBe("33")
    openConnectedFinish()
    expect(
      within(screen.getByTestId("connected-finish-confirmation")).getByLabelText(/^Grace, 33 /),
    ).toBeTruthy()
  })

  it("does not explain a blocked End to a player who cannot end the game", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "offline",
      projection: { ...connectedHarness.runtime.projection, isHost: false },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    const end = screen.getByTestId("end-game-button")
    expect(end.props.accessibilityLabel).toBe("End")
    expect(end.props.accessibilityState.disabled).toBe(true)
  })

  it("does not imply an in-flight connected finish can be cancelled", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedFinish()
    connectedHarness.runtime = { ...connectedHarness.runtime, finishing: true }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(
      screen.getByTestId("cancel-connected-finish-button").props.accessibilityState.disabled,
    ).toBe(true)
    expect(screen.getByText("Ending…")).toBeTruthy()
  })

  it("keeps finish confirmation open and shows a mutation error there", async () => {
    const onHistory = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, isHost: true },
    }
    const view = render(
      themed(
        <ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} onHistory={onHistory} />,
      ),
    )
    mockFinish.mockResolvedValueOnce(false)
    openConnectedFinish()
    fireEvent.press(within(screen.getByTestId("connected-finish-confirmation")).getByText("Ada"))
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))
    await waitFor(() => expect(mockFinish).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId("connected-finish-confirmation")).toBeTruthy()

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      finishError: "Could not finish the game",
    }
    view.rerender(
      themed(
        <ConnectedBoardScreen publicId="game-public" onBack={jest.fn()} onHistory={onHistory} />,
      ),
    )
    expect(screen.getByTestId("connected-finish-error").props.accessibilityRole).toBe("alert")
    expect(screen.getByText("Could not finish the game")).toBeTruthy()
    expect(screen.getByTestId("confirm-connected-finish-button")).toBeTruthy()
    expect(onHistory).not.toHaveBeenCalled()
  })

  it("keeps a directly linked lobby board read-only without queuing invalid actions", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, status: "lobby", isHost: true },
      failed: [
        {
          action: { event: { operationId: "operation-9", delta: 5 } },
          reason: "Game is not active",
        },
      ],
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    const ownedAddOne = screen.getByTestId("life-seat-2-1")
    expect(ownedAddOne.props.accessibilityState.disabled).toBe(true)
    expect(screen.queryByTestId("life-seat-1-1")).toBeNull()
    reviewSyncIssues()
    expect(
      screen.getByText("This game hasn't started yet, so the board is read-only."),
    ).toBeTruthy()
    fireEvent.press(screen.getByText("Close"))
    openConnectedMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityState.disabled).toBe(true)
  })

  it("remounts runtime state when the dynamic route switches games", () => {
    mockUseConnectedGame.mockImplementation((publicId: string) => {
      const React = jest.requireActual<typeof import("react")>("react")
      const [mountedPublicId] = React.useState(publicId)
      return {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          publicId: mountedPublicId,
          players: connectedHarness.runtime.projection.players.map((player, index) => ({
            ...player,
            displayName: index === 0 ? mountedPublicId : player.displayName,
          })),
        },
      }
    })
    const view = render(themed(<ConnectedBoardScreen publicId="game-a" />))
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("game-a")
    view.rerender(themed(<ConnectedBoardScreen publicId="game-b" />))
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).not.toContain("game-a")
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("game-b")
  })

  it("withholds account-A cache until account B has its own ready projection", () => {
    let userBReady = false
    mockUseConnectedGame.mockImplementation((_publicId: string, ownerId?: string) => {
      const loading = ownerId === "user-b" && !userBReady
      return {
        ...connectedHarness.runtime,
        status: loading ? "loading" : "ready",
        source: ownerId === "user-a" ? "cache" : "remote",
        projection: {
          ...connectedHarness.runtime.projection,
          players: connectedHarness.runtime.projection.players.map((player, index) => ({
            ...player,
            displayName: index === 0 ? (ownerId ?? "") : player.displayName,
          })),
        },
      }
    })
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("user-a")
    connectedHarness.userId = "user-b"
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByText("user-a")).toBeNull()
    expect(screen.queryByTestId("life-card-seat-1")).toBeNull()
    expect(screen.getByTestId("connected-board-loading-status")).toBeTruthy()
    expect(mockUseConnectedGame).toHaveBeenLastCalledWith("game-public", "user-b")

    userBReady = true
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("life-card-seat-2").props.accessibilityLabel).toContain("user-b")
  })

  it.each([
    [5, 3],
    [6, 4],
  ])(
    "keeps the outer board geometry stable when a %i-player projection arrives",
    (playerCount, expectedRows) => {
      const originalWindow = Dimensions.get("window")
      const originalScreen = Dimensions.get("screen")
      try {
        Dimensions.set({
          window: { width: 844, height: 390, scale: 1, fontScale: 1 },
          screen: { width: 844, height: 390, scale: 1, fontScale: 1 },
        })
        const players = Array.from({ length: playerCount }, (_, index) => ({
          playerId: `player-${index + 1}`,
          seat: index + 1,
          displayName: `Player ${index + 1}`,
          color: index % 2 === 0 ? "#7C3AED" : "#2563EB",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: index === 0,
        }))
        connectedHarness.runtime = { ...connectedHarness.runtime, status: "loading" }
        const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
        const loadingBoardStyle = StyleSheet.flatten(
          screen.getByTestId("connected-game-board").props.style,
        )

        connectedHarness.runtime = {
          ...connectedHarness.runtime,
          status: "ready",
          projection: {
            ...connectedHarness.runtime.projection,
            playerCount,
            players,
          },
        }
        view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))

        expect(screen.getByTestId("player-grid").props.accessibilityLabel).toBe(
          `${playerCount} player life grid`,
        )
        expect(screen.getAllByTestId(/^player-grid-row-/)).toHaveLength(expectedRows)
        expect(
          screen.getByTestId(`life-card-seat-${playerCount}`).props.accessibilityLabel,
        ).toContain("Your seat")
        expect(StyleSheet.flatten(screen.getByTestId("connected-game-board").props.style)).toEqual(
          loadingBoardStyle,
        )
        view.unmount()
      } finally {
        act(() => Dimensions.set({ window: originalWindow, screen: originalScreen }))
      }
    },
  )

  it("retries a thrown board query without replacing the player-grid shell", () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined)
    const onBack = jest.fn()
    let unavailable = true
    mockUseConnectedGame.mockImplementation(() => {
      if (unavailable) throw new Error("Network unavailable")
      return connectedHarness.runtime
    })
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))

    expect(view.getByText("Connected board unavailable")).toBeTruthy()
    expect(
      view.getByTestId("connected-board-shell-surface", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(
      StyleSheet.flatten(view.getByTestId("connected-board-status-layer").props.style),
    ).toMatchObject({ position: "absolute" })
    fireEvent.press(view.getByTestId("back-from-connected-board-button"))
    expect(onBack).toHaveBeenCalledTimes(1)

    unavailable = false
    fireEvent.press(view.getByTestId("retry-connected-board-button"))
    expect(view.getByTestId("life-seat-2-1")).toBeTruthy()
    expect(view.queryByTestId("connected-board-unavailable-status")).toBeNull()
    consoleError.mockRestore()
  })

  it("leaves a missing game without offering a futile retry", () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined)
    const onBack = jest.fn()
    mockUseConnectedGame.mockImplementation(() => {
      throw new Error(
        "[CONVEX Q(games:lobbyProjection)] Server Error Uncaught Error: Game unavailable Called by client",
      )
    })
    new ConnectedGameRepository(
      undefined,
      "user-1",
      {},
      connectedDeploymentScope(),
    ).syncResumeIndex(
      [
        {
          publicId: "game-public",
          status: "active",
          isHost: true,
          playerCount: 2,
          ruleset: "standard",
          updatedAt: 1,
        },
      ],
      true,
    )
    try {
      render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))
      expect(screen.getByText("This game no longer exists.")).toBeTruthy()
      expect(screen.queryByTestId("retry-connected-board-button")).toBeNull()
      expect(loadNewestResumeGame("user-1")?.publicId).toBe("game-public")
      fireEvent.press(screen.getByTestId("back-from-connected-board-button"))
      expect(loadNewestResumeGame("user-1")).toBeNull()
      expect(onBack).toHaveBeenCalledTimes(1)
    } finally {
      consoleError.mockRestore()
    }
  })

  it("offers a way back to local play when the Clerk session is signed out", () => {
    const onBack = jest.fn()
    connectedHarness.userId = undefined

    render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))

    expect(screen.getByText("Connected session unavailable")).toBeTruthy()
    expect(screen.getByLabelText("Back to local play")).toBeTruthy()
    fireEvent.press(screen.getByTestId("back-from-connected-board-button"))
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(mockUseConnectedGame).not.toHaveBeenCalled()
  })

  it("runs the hinted owner's board while Clerk hydrates", () => {
    connectedHarness.userLoaded = false
    connectedHarness.userId = undefined
    mockSessionHint = { userId: "user-hinted" }
    try {
      render(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(screen.queryByText("Checking connected session…")).toBeNull()
      expect(mockUseConnectedGame).toHaveBeenCalledWith("game-public", "user-hinted")
    } finally {
      mockSessionHint = undefined
    }
  })

  it("does not mount a runtime before Clerk hydration and keeps the board shell stable", () => {
    const onBack = jest.fn()
    connectedHarness.userLoaded = false
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))
    expect(screen.getByText("Checking connected session…")).toBeTruthy()
    expect(
      screen.getByTestId("connected-board-shell-surface", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(
      StyleSheet.flatten(screen.getByTestId("connected-board-status-layer").props.style),
    ).toMatchObject({ position: "absolute" })
    expect(mockUseConnectedGame).not.toHaveBeenCalled()
    expect(screen.queryByTestId("life-seat-2-1")).toBeNull()
    expect(screen.getByTestId("back-from-connected-board-button")).toBeTruthy()
    connectedHarness.userLoaded = true
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(mockUseConnectedGame).toHaveBeenCalledWith("game-public", "user-a")
  })

  it("uses a neutral full-board surface with a way back to local play while the first projection loads", () => {
    const onBack = jest.fn()
    connectedHarness.runtime = { ...connectedHarness.runtime, status: "loading" }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))

    expect(
      screen.getByTestId("connected-board-shell-surface", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(
      screen.queryByTestId("connected-board-shell-cell", { includeHiddenElements: true }),
    ).toBeNull()
    expect(
      StyleSheet.flatten(screen.getByTestId("connected-game-board").props.style),
    ).toMatchObject({ flex: 1, width: "100%" })
    expect(
      StyleSheet.flatten(screen.getByTestId("connected-board-status-layer").props.style),
    ).toMatchObject({ position: "absolute" })
    expect(view.getByText("Loading connected board…")).toBeTruthy()
    expect(screen.queryByTestId("life-seat-2-1")).toBeNull()
    fireEvent.press(view.getByTestId("back-from-connected-board-button"))
    expect(onBack).toHaveBeenCalledTimes(1)

    connectedHarness.runtime = { ...connectedHarness.runtime, status: "ready" }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" onBack={onBack} />))
    expect(screen.queryByTestId("connected-board-shell")).toBeNull()
    expect(view.queryByTestId("back-from-connected-board-button")).toBeNull()
    expect(view.getByTestId("life-seat-2-1")).toBeTruthy()
  })

  it("opens your hidden role from the players dialog and reveals it after a confirm", async () => {
    const { projection } = connectedHarness.runtime
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...projection,
        players: projection.players.map((player) =>
          player.controlledByMe ? { ...player, role: "assassin", roleRevealed: false } : player,
        ),
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    fireEvent.press(screen.getByTestId("role-from-players-button"))
    const fadingSheet = screen.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)
    act(() => fadingSheet?.props.onDismiss())

    expect(screen.getByTestId("treachery-role").props.children).toBe("Assassin")
    fireEvent.press(screen.getByTestId("reveal-role-button"))
    expect(mockSyncUser).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId("reveal-role-button"))
    await waitFor(() =>
      expect(mockSyncUser).toHaveBeenCalledWith({
        publicId: "game-public",
        deviceId: expect.any(String),
      }),
    )
  })

  it("shows guests a read-only setup summary with host-only note and no invite button", () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    expect(screen.getByTestId("connected-game-sheet")).toBeTruthy()
    expect(screen.getByTestId("connected-game-setup-summary")).toBeTruthy()
    expect(screen.getByTestId("connected-game-host-only-note")).toHaveTextContent(
      "Only the host can change game setup.",
    )
    expect(screen.queryByTestId("invite-from-players-button")).toBeNull()
    expect(screen.queryByTestId("turns-choice-chess")).toBeNull()
    expect(screen.getByTestId("report-player-seat-2")).toBeTruthy()
  })

  it("lets a host edit setup in-place before play and hides empty moderation when solo-hosting", async () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        playerCount: 4,
        startingLife: 40,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
        players: [
          {
            playerId: "player-1",
            seat: 1,
            displayName: "Ada",
            color: "#7C3AED",
            currentLife: 40,
            pendingDelta: 0,
            controlledByMe: true,
          },
          {
            playerId: "player-2",
            seat: 2,
            displayName: "Sam",
            color: "#2563EB",
            currentLife: 40,
            pendingDelta: 0,
            controlledByMe: true,
          },
          {
            playerId: "player-3",
            seat: 3,
            displayName: "Jordan",
            color: "#16A34A",
            currentLife: 40,
            pendingDelta: 0,
            controlledByMe: true,
          },
          {
            playerId: "player-4",
            seat: 4,
            displayName: "Alex",
            color: "#D97706",
            currentLife: 40,
            pendingDelta: 0,
            controlledByMe: true,
          },
        ],
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()

    expect(screen.getByTestId("connected-game-sheet")).toBeTruthy()
    expect(screen.queryByTestId("invite-from-players-button")).toBeNull()
    expect(screen.queryByText("No other players in this game.")).toBeNull()
    expect(screen.queryByTestId("game-sheet-next-game")).toBeNull()
    expect(screen.getByTestId("watch-from-players-button")).toBeTruthy()

    fireEvent.press(screen.getByTestId("starting-counter-30"))
    await waitFor(() =>
      expect(mockUpdateGameSetup).toHaveBeenCalledWith({
        publicId: "game-public",
        setup: expect.objectContaining({ startingLife: 30, playerCount: 4 }),
      }),
    )
  })

  it("asks to finish/discard when a host changes next-game setup mid-game, while upgrading match live", async () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        eventSequence: 3,
        match: {
          bestOf: 3,
          gameNumber: 2,
          seats: [
            { seat: 1, gamesWon: 1, gamesDrawn: 0 },
            { seat: 2, gamesWon: 0, gamesDrawn: 0 },
          ],
        },
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()

    expect(screen.getAllByTestId("game-sheet-next-game").length).toBeGreaterThan(1)
    expect(screen.getByTestId("match-mode-off").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("match-best-of-1").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("match-best-of-5").props.accessibilityState.disabled).toBe(false)

    fireEvent.press(screen.getByTestId("match-best-of-5"))
    await waitFor(() =>
      expect(mockUpdateGameSetup).toHaveBeenCalledWith({
        publicId: "game-public",
        setup: { matchBestOf: 5 },
      }),
    )

    fireEvent.press(screen.getByTestId("starting-counter-30"))
    const fadingSheet = screen.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)
    act(() => fadingSheet?.props.onDismiss())
    expect(screen.getByTestId("connected-finish-confirmation")).toBeTruthy()
    fireEvent.press(screen.getByTestId("confirm-connected-finish-button"))
    await waitFor(() =>
      expect(mockRuntimeAbandon).toHaveBeenCalledWith(
        expect.objectContaining({ startingLife: 30 }),
      ),
    )
  })

  it("opens the Game sheet on a nearby board without calling Convex useMutation", () => {
    const mutationSpy = jest.spyOn(convexReact, "useMutation").mockImplementation(() => {
      throw new Error("Could not find Convex client!")
    })
    function NearbyBoard() {
      const runtime = useConnectedGame("game-public", "owner")
      return (
        <ConnectedBoardWithRuntime
          publicId="game-public"
          ownerId="owner"
          cloud={false}
          runtime={runtime}
        />
      )
    }
    try {
      render(themed(<NearbyBoard />))
      openConnectedPlayers()
      expect(screen.getByTestId("connected-game-sheet")).toBeTruthy()
      expect(screen.getByTestId("connected-game-setup-summary")).toBeTruthy()
      expect(mutationSpy).not.toHaveBeenCalled()
    } finally {
      mutationSpy.mockRestore()
    }
  })

  it("prevents dismissing the Game sheet while a moderation request is in flight", async () => {
    let finishBlock: () => void = () => undefined
    mockBlockPlayer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBlock = () => resolve({ blocked: true })
        }),
    )
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    expect(screen.UNSAFE_getByType(Sheet).props.dismissible).toBe(true)

    fireEvent.press(screen.getByTestId("block-player-seat-2"))
    expect(screen.UNSAFE_getByType(Sheet).props.dismissible).toBe(false)

    await act(async () => finishBlock())
    expect(screen.UNSAFE_getByType(Sheet).props.dismissible).toBe(true)
  })

  it("applies staged setup atomically on endMatch and preserves it when endMatch fails", async () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        eventSequence: 0,
        match: {
          bestOf: 3,
          gameNumber: 2,
          canEnd: true,
          seats: [
            { seat: 1, gamesWon: 1, gamesDrawn: 0 },
            { seat: 2, gamesWon: 0, gamesDrawn: 0 },
          ],
        },
      },
    }
    mockEndMatch.mockRejectedValueOnce(new Error("Setup rejected"))

    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    fireEvent.press(screen.getByTestId("starting-counter-30"))
    const fadingSheet = screen.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)
    act(() => fadingSheet?.props.onDismiss())

    expect(screen.getByTestId("end-match-dialog")).toBeTruthy()
    fireEvent.press(screen.getByTestId("confirm-end-match-button"))
    await waitFor(() =>
      expect(mockEndMatch).toHaveBeenCalledWith({
        publicId: "game-public",
        seats: [
          { seat: 1, outcome: "win" },
          { seat: 2, outcome: "loss" },
        ],
        setup: expect.objectContaining({ startingLife: 30 }),
      }),
    )
    expect(mockUpdateGameSetup).not.toHaveBeenCalled()
    expect(screen.getByTestId("end-match-dialog")).toBeTruthy()

    fireEvent.press(screen.getByTestId("confirm-end-match-button"))
    await waitFor(() => expect(mockEndMatch).toHaveBeenCalledTimes(2))
    expect(mockEndMatch).toHaveBeenLastCalledWith({
      publicId: "game-public",
      seats: [
        { seat: 1, outcome: "win" },
        { seat: 2, outcome: "loss" },
      ],
      setup: expect.objectContaining({ startingLife: 30 }),
    })
    await waitFor(() => expect(screen.queryByTestId("end-match-dialog")).toBeNull())
  })

  it("matches server allClaimed and minPlayers rules in the Game sheet", () => {
    const fourPlayers = () =>
      Array.from({ length: 4 }, (_, index) => {
        const seat = index + 1
        return {
          playerId: `player-${seat}`,
          seat,
          displayName: `Player ${seat}`,
          color: ["#7C3AED", "#2563EB", "#16A34A", "#D97706"][index],
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: seat === 3,
        }
      })

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        playerCount: 4,
        startingLife: 40,
        allDeviceClaimed: true,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
        players: fourPlayers(),
      },
    }
    const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    expect(screen.getByTestId("player-count-3").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("player-count-4").props.accessibilityState.disabled).toBe(false)
    fireEvent.press(screen.getByTestId("game-picker-trigger"))
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    expect(screen.getByTestId("game-type-treachery")).toBeTruthy()
    fireEvent.press(screen.getByTestId("game-picker-close"))

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        allDeviceClaimed: undefined,
        minSetupPlayers: 3,
        invitation: undefined,
        players: fourPlayers(),
      },
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("player-count-2").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("player-count-3").props.accessibilityState.disabled).toBe(false)
    fireEvent.press(screen.getByTestId("game-picker-trigger"))
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    expect(screen.queryByTestId("game-type-treachery")).toBeNull()
    fireEvent.press(screen.getByTestId("game-picker-close"))

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        minSetupPlayers: 4,
        players: fourPlayers(),
      },
    }
    view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("player-count-2").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("player-count-3").props.accessibilityState.disabled).toBe(true)
    expect(screen.getByTestId("player-count-4").props.accessibilityState.disabled).toBe(false)
  })

  it("re-runs autoTurn when First Player is cleared and the same seat is picked again", () => {
    localGameRepository.saveTurnsEnabled(true)
    const setTurn = jest.fn()
    try {
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        setTurn,
        projection: {
          ...connectedHarness.runtime.projection,
          status: "active",
          isHost: true,
          firstPlayer: { mode: "pick", playerId: "player-1" },
          table: { designations: {}, players: {} },
        },
      }
      const view = render(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(setTurn).toHaveBeenCalledTimes(1)
      expect(setTurn).toHaveBeenLastCalledWith("player-1", "player-1")

      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        setTurn,
        projection: {
          ...connectedHarness.runtime.projection,
          firstPlayer: undefined,
          table: { designations: {}, players: {} },
        },
      }
      view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))

      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        setTurn,
        projection: {
          ...connectedHarness.runtime.projection,
          firstPlayer: { mode: "pick", playerId: "player-1" },
          table: { designations: {}, players: {} },
        },
      }
      view.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(setTurn).toHaveBeenCalledTimes(2)
    } finally {
      localGameRepository.saveTurnsEnabled(false)
    }
  })

  it("treats preplayEventCount as unplayed in connectedBoardView", () => {
    const base = { ...connectedHarness.runtime.projection, system: "mtg" as const }
    expect(
      connectedBoardView({
        ...base,
        eventSequence: 1,
        preplayEventCount: 1,
        table: { designations: {}, players: {} },
      }).played,
    ).toBe(false)
    expect(
      connectedBoardView({
        ...base,
        eventSequence: 2,
        preplayEventCount: 1,
        table: { designations: {}, players: {} },
      }).played,
    ).toBe(true)
  })

  it("reveals the invite on arrival when asked, so a fresh publish can hand out the code", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" initialInviteOpen />))
    expect(screen.getByTestId("invite-dialog")).toBeTruthy()
    expect(screen.getByText("Scan to join or enter code AB12CD.")).toBeTruthy()
  })

  it("lets the host open a seat from its name: a QR that claims an open seat, the phone on a claimed one", () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("seat-name-seat-1")).toBeNull()

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
      },
    }
    screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    fireEvent.press(screen.getByTestId("seat-name-seat-1"))
    expect(screen.getByTestId("seat-panel-phone-1")).toHaveTextContent("On Grace's phone")
    fireEvent.press(screen.getByTestId("seat-panel-close-1"))

    fireEvent.press(screen.getByTestId("seat-name-seat-2"))
    fireEvent.press(screen.getByTestId("seat-panel-phone-2"))
    expect(screen.getByTestId("invite-qr").props.children).toBe("scryve://join/AB12CD?seat=1")
    expect(screen.queryByTestId("seat-panel-name-2")).toBeNull()
    fireEvent.press(screen.getByTestId("seat-panel-close-2"))

    // why: the host's own seat is claimed, so its QR stays game-wide.
    const projection = connectedHarness.runtime.projection
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...projection,
        players: projection.players.map((player) =>
          player.seat === 1 ? { ...player, editsAnySeat: true } : player,
        ),
      },
    }
    screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    fireEvent.press(screen.getByTestId("seat-name-seat-2"))
    fireEvent.press(screen.getByTestId("seat-panel-phone-2"))
    expect(screen.getByTestId("invite-qr").props.children).toBe("scryve://join/AB12CD")
  })

  it("opens the seat a local game sent to a phone once its QR arrives", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        isHost: true,
        playerCount: 4,
        players: Array.from({ length: 4 }, (_, index) => ({
          playerId: `player-${index + 1}`,
          seat: index + 1,
          displayName: `Player ${index + 1}`,
          color: "#7C3AED",
          currentLife: 40,
          pendingDelta: 0,
          controlledByMe: true,
          editsAnySeat: index === 0 ? true : undefined,
        })),
      },
    }
    const board = () => <ConnectedBoardScreen publicId="game-public" initialSeatPanel={3} />
    render(themed(board()))
    const seat = screen
      .UNSAFE_getAllByType(LifeCard)
      .find(({ props }) => props.playerId === "player-3")
    expect(seat).toBeDefined()
    fireEvent(screen.getByTestId(`life-card-seat-${seat?.props.seatNumber}`), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } },
    })
    expect(screen.queryByTestId("invite-qr")).toBeNull()

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
      },
    }
    screen.rerender(themed(board()))
    expect(screen.getByTestId("invite-qr").props.children).toBe("scryve://join/AB12CD?seat=3")

    fireEvent.press(screen.getByTestId(`seat-panel-close-${seat?.props.seatNumber}`))
    screen.rerender(themed(board()))
    expect(screen.queryByTestId("invite-qr")).toBeNull()
  })

  it("releases the board when the invitation disappears with the dialog open", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" initialInviteOpen />))
    expect(screen.getByTestId("invite-dialog")).toBeTruthy()
    expect(screen.getByTestId("life-seat-2-1").props.accessibilityState.disabled).toBe(true)

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, invitation: undefined },
    }
    screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("invite-dialog")).toBeNull()
    expect(screen.getByTestId("life-seat-2-1").props.accessibilityState.disabled).toBe(false)
  })

  it("waits for a leaving invite sheet before showing that the game was abandoned", () => {
    const sheets = jest.requireMock<{
      holdSheetDismissals: () => void
      finishSheetDismissals: () => void
      releaseSheetDismissals: () => void
    }>("@expo/ui/swift-ui")
    sheets.holdSheetDismissals()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        invitation: { token: "t".repeat(43), manualCode: "AB12CD", expiresAt: Date.now() + 60_000 },
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" initialInviteOpen />))
    expect(screen.getByTestId("invite-dialog")).toBeTruthy()

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: {
        ...connectedHarness.runtime.projection,
        status: "abandoned",
        invitation: undefined,
      },
    }
    screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("abandoned-game-dialog")).toBeNull()

    act(() => sheets.finishSheetDismissals())
    expect(screen.getByTestId("abandoned-game-dialog")).toBeTruthy()
    sheets.releaseSheetDismissals()
  })

  it("takes a finished board to its summary without a second trip", () => {
    const onGameEnded = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, status: "finished" },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" onGameEnded={onGameEnded} />))
    expect(onGameEnded).toHaveBeenCalledTimes(1)
    expect(onGameEnded).toHaveBeenCalledWith("game-public")
    screen.rerender(
      themed(<ConnectedBoardScreen publicId="game-public" onGameEnded={onGameEnded} />),
    )
    expect(onGameEnded).toHaveBeenCalledTimes(1)
  })

  it("offers the way out when the host ends the game elsewhere", () => {
    const onGameAbandoned = jest.fn()
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, status: "abandoned" },
    }
    render(
      themed(<ConnectedBoardScreen publicId="game-public" onGameAbandoned={onGameAbandoned} />),
    )
    expect(screen.getByTestId("abandoned-game-dialog")).toBeTruthy()
    fireEvent.press(screen.getByText("Leave"))
    expect(onGameAbandoned).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("abandoned-game-dialog")).toBeNull()
  })

  it("keeps a report in progress when the host abandons the game", () => {
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedPlayers()
    fireEvent.press(screen.getByTestId("report-player-seat-2"))

    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...connectedHarness.runtime.projection, status: "abandoned" },
    }
    screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.getByTestId("abandoned-game-dialog")).toBeTruthy()
    expect(screen.getByTestId("submit-player-report-button")).toBeTruthy()
  })

  it("opens the game log with this device's unsent change, and Undo takes it back", () => {
    connectedHarness.activeGames = []
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      pending: [
        {
          event: {
            type: "life.changed",
            operationId: "operation-unsent-01",
            gameId: "game-public",
            playerId: "player-1",
            delta: -3,
            clientCreatedAt: Date.now(),
          },
        },
      ],
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    openConnectedMenu()
    fireEvent.press(screen.getByTestId("history-button"))
    expect(screen.getByTestId("game-log-row-operation-unsent-01")).toBeTruthy()
    fireEvent.press(screen.getByTestId("game-log-undo"))
    expect(mockUndoLife).toHaveBeenCalledWith([
      { operationId: "operation-unsent-01", playerId: "player-1", delta: -3 },
    ])
  })
})

describe("ConnectedBoardScreen before play", () => {
  beforeEach(() => resetConnectedHarness())

  type Seat = (typeof connectedHarness.runtime.projection.players)[number]
  function withGame(game: Record<string, unknown>, players: (player: Seat) => Seat = (p) => p) {
    const { projection } = connectedHarness.runtime
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      projection: { ...projection, ...game, players: projection.players.map(players) },
    }
  }

  function PregameBoard({
    pregame,
  }: {
    pregame: ComponentProps<typeof ConnectedBoardWithRuntime>["pregame"]
  }) {
    const runtime = useConnectedGame("game-public", "owner")
    return (
      <ConnectedBoardWithRuntime
        publicId="game-public"
        ownerId="owner"
        runtime={runtime}
        pregame={pregame}
      />
    )
  }

  function layout() {
    for (const card of screen.queryAllByTestId(/^life-card-seat-\d+$/))
      fireEvent(card, "layout", {
        nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 400 } },
      })
  }

  const actions = () => ({
    rollFirst: jest.fn(),
    chooseFirst: jest.fn(),
    skipFirst: jest.fn(),
    keepHand: jest.fn(),
  })

  it("rolls on the server from any seat in a roll game, and shows the roll everywhere", () => {
    const pregame = actions()
    withGame({ firstPlayer: { mode: "roll" } })
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    expect(screen.getByTestId("dice-seat-1").props.accessibilityLabel).toBe(
      "Roll for who goes first",
    )
    fireEvent.press(screen.getByTestId("dice-seat-1"))
    expect(pregame.rollFirst).toHaveBeenCalledTimes(1)

    withGame({
      firstPlayer: { mode: "roll", playerId: "player-2", rolls: { "player-1": 4, "player-2": 17 } },
    })
    jest.useFakeTimers()
    screen.rerender(themed(<PregameBoard pregame={pregame} />))
    expect(screen.getByTestId("dice-seat-1")).toHaveTextContent(/17/)
    expect(screen.queryByTestId("dice-chip-1-first")).toBeNull()

    act(() => jest.advanceTimersByTime(2500))
    expect(screen.getByTestId("dice-chip-1-first")).toBeTruthy()

    fireEvent.press(screen.getByTestId("dice-chip-1-first"))
    expect(screen.queryByTestId("dice-chip-1-first")).toBeNull()
  })

  it("picks the tapped seat in a pick game", () => {
    const pregame = actions()
    withGame({ firstPlayer: { mode: "pick" } })
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    fireEvent.press(screen.getByTestId("dice-seat-1"))
    expect(pregame.chooseFirst).toHaveBeenCalledWith("player-2")
  })

  it("lets a player skip deciding first player on an offer and unlocks play when cleared", () => {
    const pregame = actions()
    withGame({ firstPlayer: { mode: "roll" } })
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    fireEvent.press(screen.getByTestId("first-player-skip-1"))
    expect(pregame.skipFirst).toHaveBeenCalledTimes(1)
    expect(pregame.rollFirst).not.toHaveBeenCalled()

    withGame({ firstPlayer: undefined })
    screen.rerender(themed(<PregameBoard pregame={pregame} />))
    expect(screen.queryByTestId("dice-seat-1")).toBeNull()
    expect(screen.queryByTestId("dice-seat-2")).toBeNull()
    fireEvent.press(screen.getByTestId("life-seat-2-1"))
    expect(mockChangeLife).toHaveBeenCalledWith("player-1", 1)
  })

  it("asks only the loser's own device to choose, leaves other seats playable, and going second hands first to the next seat", () => {
    const pregame = actions()
    withGame({ firstPlayer: { mode: "roll", chooser: { playerId: "player-1", reason: "loss" } } })
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    expect(screen.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
    expect(screen.queryByTestId("dice-seat-1")).toBeNull()
    fireEvent.press(screen.getByTestId("dice-go-second"))
    expect(pregame.chooseFirst).toHaveBeenCalledWith("player-2")
  })

  it("keeps this device's seat playable while another device's chooser never answers", () => {
    withGame({ firstPlayer: { mode: "roll", chooser: { playerId: "player-2", reason: "loss" } } })
    render(themed(<PregameBoard pregame={actions()} />))
    layout()
    expect(screen.queryByTestId("dice-seat-2")).toBeNull()
    fireEvent.press(screen.getByTestId("life-seat-2-1"))
    expect(mockChangeLife).toHaveBeenCalledWith("player-1", 1)
  })

  it("logs mulligans on this device's deck seat once first player is settled", () => {
    const pregame = actions()
    withGame(
      { freeMulligans: "none", firstPlayer: { mode: "pick", playerId: "player-2" } },
      (player) =>
        "playerId" in player && player.playerId === "player-1"
          ? { ...player, deckVersionId: "deck" }
          : player,
    )
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    expect(screen.getByTestId("dice-seat-2")).toHaveTextContent(/^Keep 7\?/)
    expect(screen.queryByTestId("dice-seat-1")).toBeNull()
    fireEvent.press(screen.getByTestId("mulligan-mulligan"))
    expect(screen.getByTestId("dice-seat-2")).toHaveTextContent(/^Keep 6\?Draw 7, bottom 1/)
    fireEvent.press(screen.getByTestId("mulligan-keep"))
    expect(pregame.keepHand).toHaveBeenCalledWith(1, 1)
  })

  it("shows a roll that arrives with its winner before the 1st chip", () => {
    withGame({
      firstPlayer: { mode: "roll", playerId: "player-2", rolls: { "player-1": 4, "player-2": 17 } },
    })
    const firstChipShown: boolean[] = []
    renderHook(() => {
      const { projection } = useConnectedGame("game-public", "owner")
      if (!projection) throw new Error("the harness game has no projection")
      const seat = useConnectedPregame({
        publicId: "game-public",
        game: connectedBoardView(projection),
        controlled: new Set(["player-1"]),
        actions: actions(),
      })
      firstChipShown.push(seat.showsFirstChip("player-2"))
    })
    expect(firstChipShown.length).toBeGreaterThan(0)
    expect(firstChipShown).not.toContain(true)
  })

  it("shows the roll again when an undone first change reopens pregame", () => {
    jest.useFakeTimers()
    withGame({
      firstPlayer: { mode: "roll", playerId: "player-2", rolls: { "player-1": 4, "player-2": 17 } },
    })
    const unplayed = connectedHarness.runtime.projection.eventSequence
    const { result, rerender } = renderHook(() => {
      const { projection } = useConnectedGame("game-public", "owner")
      if (!projection) throw new Error("the harness game has no projection")
      return useConnectedPregame({
        publicId: "game-public",
        game: connectedBoardView(projection),
        controlled: new Set(["player-1"]),
        actions: actions(),
      })
    })
    act(() => jest.advanceTimersByTime(2500))
    expect(result.current.showsFirstChip("player-2")).toBe(true)

    withGame({ eventSequence: unplayed + 1 })
    rerender({})
    withGame({ eventSequence: unplayed })
    rerender({})
    expect(result.current.showsFirstChip("player-2")).toBe(false)
  })

  it("counts the free mulligan on top of a full hand, as the local board does", () => {
    const pregame = actions()
    withGame(
      { freeMulligans: "first", firstPlayer: { mode: "pick", playerId: "player-2" } },
      (player) =>
        "playerId" in player && player.playerId === "player-1"
          ? { ...player, deckVersionId: "deck" }
          : player,
    )
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    for (let taken = 0; taken < 8; taken++) fireEvent.press(screen.getByTestId("mulligan-mulligan"))
    fireEvent.press(screen.getByTestId("mulligan-keep"))
    expect(pregame.keepHand).toHaveBeenCalledWith(1, 8)
  })

  it("keeps the mulligan step while turn 1 waits on the first player, and ends it at the first change", () => {
    const pregame = actions()
    const waiting = {
      playerId: "player-2",
      number: 1,
      startedAt: 1,
      operationId: "turn-1",
      waiting: true as const,
    }
    const deckSeat = (player: Seat) =>
      player.playerId === "player-1" ? { ...player, deckVersionId: "deck" } : player
    withGame(
      {
        freeMulligans: "none",
        firstPlayer: { mode: "pick", playerId: "player-2" },
        eventSequence: 1,
        table: { designations: {}, players: {}, turn: waiting },
      },
      deckSeat,
    )
    render(themed(<PregameBoard pregame={pregame} />))
    layout()
    expect(screen.getByTestId("dice-seat-2")).toHaveTextContent(/^Keep 7\?/)

    withGame({ eventSequence: 2 })
    screen.rerender(themed(<PregameBoard pregame={pregame} />))
    expect(screen.queryByTestId("dice-seat-2")).toBeNull()
  })

  it("lets a commander player toggle Partners from their seat sheet, splits that seat once synced, keeps the switch if the server didn't split their deck, and hides it when deckPartners is set", () => {
    const commanders = jest.spyOn(seatCommander, "useSeatCommanders").mockReturnValue([])
    try {
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          commanderDamage: { totals: [], pendingClaims: [], eliminatedPlayerIds: [] },
        },
      }
      render(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(screen.queryByTestId("seat-name-seat-1")).toBeNull()
      fireEvent.press(screen.getByTestId("seat-name-seat-2"))
      fireEvent.press(screen.getByTestId("seat-panel-partners-2"))
      expect(mockSetSeatPartners).toHaveBeenCalledWith({
        publicId: "game-public",
        seat: 1,
        partners: true,
        deviceId: expect.any(String),
      })

      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          lifeEditing: "anyone",
          players: connectedHarness.runtime.projection.players.map((player) =>
            player.seat === 1 ? { ...player, partners: true } : player,
          ),
        },
      }
      screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
      fireEvent.press(screen.getByTestId("seat-panel-close-2"))
      expect(screen.getByTestId("commander-mark-seat-2-partner")).toHaveAccessibleName(
        "Assign commander damage from Partner",
      )

      commanders.mockReturnValue([{ name: "Tymna" }, { name: "Kraum" }])
      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          players: connectedHarness.runtime.projection.players.map((player) =>
            player.seat === 1
              ? { ...player, deckVersionId: "deck-v1", partners: undefined }
              : player,
          ),
        },
      }
      screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(screen.getByTestId("seat-name-seat-2")).toBeTruthy()

      connectedHarness.runtime = {
        ...connectedHarness.runtime,
        projection: {
          ...connectedHarness.runtime.projection,
          players: connectedHarness.runtime.projection.players.map((player) =>
            player.seat === 1 ? { ...player, deckPartners: true } : player,
          ),
        },
      }
      screen.rerender(themed(<ConnectedBoardScreen publicId="game-public" />))
      expect(screen.queryByTestId("seat-name-seat-2")).toBeNull()
    } finally {
      commanders.mockRestore()
    }
  })

  it("hides Partners on another player's two-commander deck in any-seat games, and disables the switch while runtime is offline", () => {
    connectedHarness.runtime = {
      ...connectedHarness.runtime,
      connectionStatus: "offline",
      projection: {
        ...connectedHarness.runtime.projection,
        lifeEditing: "anyone",
        commanderDamage: { totals: [], pendingClaims: [], eliminatedPlayerIds: [] },
        players: connectedHarness.runtime.projection.players.map((player) =>
          player.seat === 2 ? { ...player, deckPartners: true } : player,
        ),
      },
    }
    render(themed(<ConnectedBoardScreen publicId="game-public" />))
    expect(screen.queryByTestId("seat-name-seat-1")).toBeNull()
    expect(screen.getByTestId("commander-mark-seat-1-partner")).toHaveAccessibleName(
      "Assign commander damage from Partner",
    )

    fireEvent.press(screen.getByTestId("seat-name-seat-2"))
    expect(screen.getByTestId("seat-panel-partners-2")).toBeDisabled()
  })
})
