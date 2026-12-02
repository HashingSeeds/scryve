import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { ThemeProvider } from "@/theme/context"

import { NearbyGameList } from "./NearbyGameList"

const mockAccess = jest.fn()
const mockJoin = jest.fn()
let mockSession: object = {}
let mockServices: { name: string; txt: Record<string, string> }[] = []
jest.mock("./lanSession", () => ({
  lanSession: { join: (service: unknown) => mockJoin(service), isReachable: () => true },
  useLanSessionSlice: (select: (state: object) => unknown) => select(mockSession),
}))
jest.mock("./lanTransport", () => ({
  ...jest.requireActual("./lanTransport"),
  checkLocalNetworkAccess: () => mockAccess(),
}))
jest.mock("react-native-tcp-socket", () => ({}))
jest.mock("react-native-zeroconf", () => ({ useZeroconf: () => ({ services: mockServices }) }))

const renderList = (props: { code?: string; findsCode?: boolean; onJoin?: () => void } = {}) =>
  render(
    <ThemeProvider initialContext="dark">
      <NearbyGameList onJoin={jest.fn()} {...props} />
    </ThemeProvider>,
  )

describe("NearbyGameList", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.useRealTimers()
    mockSession = {}
    mockServices = []
    mockJoin.mockReset()
  })

  it("joins the nearby game advertising the entered code", async () => {
    mockAccess.mockResolvedValue("granted")
    const host = { name: "Sam AB23CD", txt: { status: "lobby" } }
    mockServices = [{ name: "Ana XY45ZW", txt: { status: "lobby" } }, host]
    const onJoin = jest.fn()
    renderList({ code: "ab2-3cd", onJoin })

    await act(async () => {})
    expect(mockJoin).toHaveBeenCalledWith(host)
    expect(onJoin).toHaveBeenCalledTimes(1)
  })

  it("says a nearby invite's game isn't on this Wi-Fi once the scan runs long", async () => {
    mockAccess.mockResolvedValue("granted")
    mockServices = [{ name: "Ana XY45ZW", txt: { status: "lobby" } }]
    renderList({ code: "AB23CD", findsCode: true })
    await act(async () => {})
    expect(screen.getByText("Looking for game AB23CD on this Wi-Fi…")).toBeTruthy()
    act(() => jest.advanceTimersByTime(10_000))
    expect(screen.getByText(/Game AB23CD isn't on this Wi-Fi/)).toBeTruthy()
    expect(mockJoin).not.toHaveBeenCalled()
  })

  it("asks about a local game in play before joining, and joins once it is discarded", async () => {
    mockAccess.mockResolvedValue("granted")
    const host = { name: "Ana 1a2b", txt: { status: "lobby" } }
    mockServices = [host]
    const fresh = createLocalGame({
      startingLife: 20,
      players: [
        { name: "Sam", color: "#000" },
        { name: "Lee", color: "#111" },
      ],
    })
    localGameRepository.saveActiveGame(
      applyGameCommand(
        fresh,
        { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
        defaultCommandContext(asDeviceId("device")),
      ),
    )
    const onJoin = jest.fn()
    try {
      renderList({ onJoin })
      await act(async () => {})
      fireEvent.press(screen.getByText("Join Ana 1a2b"))
      expect(screen.getByText("Finish current game?")).toBeTruthy()
      expect(mockJoin).not.toHaveBeenCalled()

      fireEvent.press(screen.getByTestId("discard-game-button"))
      expect(mockJoin).toHaveBeenCalledWith(host)
      expect(onJoin).toHaveBeenCalledTimes(1)
    } finally {
      localGameRepository.restoreDiscarded()
      localGameRepository.clearActiveGame()
    }
  })

  it("asks once for a code's game, even when Zeroconf resolves it again after Keep playing", async () => {
    mockAccess.mockResolvedValue("granted")
    mockServices = [{ name: "Sam AB23CD", txt: { status: "lobby" } }]
    const fresh = createLocalGame({
      startingLife: 20,
      players: [
        { name: "Sam", color: "#000" },
        { name: "Lee", color: "#111" },
      ],
    })
    localGameRepository.saveActiveGame(
      applyGameCommand(
        fresh,
        { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
        defaultCommandContext(asDeviceId("device")),
      ),
    )
    try {
      const view = renderList({ code: "ab2-3cd" })
      await act(async () => {})
      fireEvent.press(screen.getByText("Keep playing"))
      expect(screen.queryByText("Finish current game?")).toBeNull()

      const rerender = async () => {
        view.rerender(
          <ThemeProvider initialContext="dark">
            <NearbyGameList code="ab2-3cd" onJoin={jest.fn()} />
          </ThemeProvider>,
        )
        await act(async () => {})
      }
      mockServices = [{ name: "Sam AB23CD", txt: { status: "lobby" } }]
      await rerender()
      expect(screen.queryByText("Finish current game?")).toBeNull()

      // why: discovery can drop a service and report it again while the code stays the same.
      mockServices = []
      await rerender()
      mockServices = [{ name: "Sam AB23CD", txt: { status: "lobby" } }]
      await rerender()
      expect(screen.queryByText("Finish current game?")).toBeNull()
      expect(mockJoin).not.toHaveBeenCalled()

      view.rerender(
        <ThemeProvider initialContext="dark">
          <NearbyGameList code="" onJoin={jest.fn()} />
        </ThemeProvider>,
      )
      await act(async () => {})
      await rerender()
      expect(screen.getByText("Finish current game?")).toBeTruthy()
    } finally {
      localGameRepository.clearActiveGame()
    }
  })

  it("lists open tables but not finished ones, which only wait for their own players", async () => {
    mockAccess.mockResolvedValue("granted")
    mockServices = [
      { name: "Ana 1a2b", txt: { status: "lobby" } },
      { name: "Bo 3c4d", txt: { status: "finished" } },
    ]
    renderList()

    await act(async () => {})
    expect(screen.getByText("Join Ana 1a2b")).toBeTruthy()
    expect(screen.queryByText("Join Bo 3c4d")).toBeNull()
  })

  it("keeps other tables in view beside the way back to its own finished one", async () => {
    mockAccess.mockResolvedValue("granted")
    mockSession = { role: "host", lobby: { status: "finished" } }
    mockServices = [{ name: "Ana 1a2b", txt: { status: "lobby" } }]
    renderList()

    await act(async () => {})
    expect(screen.getByTestId("back-to-nearby-game")).toBeTruthy()
    expect(screen.getByText("Join Ana 1a2b")).toBeTruthy()
  })

  it("points at the Wi-Fi once a scan keeps finding nothing", async () => {
    mockAccess.mockResolvedValue("granted")
    renderList()

    await act(async () => {})
    expect(screen.getByText("No games on this network yet.")).toBeTruthy()
    await act(() => jest.advanceTimersByTimeAsync(10_000))
    expect(screen.getByText(/same Wi-Fi as the host/)).toBeTruthy()
  })

  it("does not count time spent waiting for local network access", async () => {
    let grant: (value: string) => void = () => {}
    mockAccess.mockReturnValue(new Promise((resolve) => (grant = resolve)))
    renderList()

    await act(() => jest.advanceTimersByTimeAsync(10_000))
    await act(async () => grant("granted"))
    await waitFor(() => expect(screen.getByText("No games on this network yet.")).toBeTruthy())
    expect(screen.queryByText(/same Wi-Fi as the host/)).toBeNull()
  })
})
