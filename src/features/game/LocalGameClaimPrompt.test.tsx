import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  createNextMatchGame,
  defaultCommandContext,
} from "./domain"
import { LocalGameClaimPrompt, registerActiveHistorySurface } from "./LocalGameClaimPrompt"
import { LocalGameRepository } from "./localPersistence"
import { MemoryStorage } from "../../../test/support/memoryStorage"

let mockAuth: { configured: boolean; isLoaded: boolean; isSignedIn: boolean; userId?: string }
let mockAuthVisible = false
let mockAuthDismissing = false
let mockPathname = "/"
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({
    ...mockAuth,
    authVisible: mockAuthVisible,
    authDismissing: mockAuthDismissing,
  }),
}))
jest.mock("expo-router", () => ({ usePathname: () => mockPathname }))

function finishedGame(now: number, names = ["Ada", "Grace"]) {
  const game = createLocalGame({
    now,
    startingLife: 20,
    players: names.map((name, index) => ({ name, color: index ? "#111111" : "#000000" })),
  })
  return applyGameCommand(
    game,
    { type: "game.finish", result: { kind: "win", winnerPlayerIds: [game.players[0].id] } },
    { ...defaultCommandContext(asDeviceId("device_test")), now: () => now + 1 },
  )
}

function setup(repository: LocalGameRepository) {
  return render(
    <ThemeProvider initialContext="dark">
      <LocalGameClaimPrompt repository={repository} />
    </ThemeProvider>,
  )
}

describe("LocalGameClaimPrompt", () => {
  beforeEach(() => {
    mockAuth = { configured: true, isLoaded: true, isSignedIn: true, userId: "owner-a" }
    mockAuthVisible = false
    mockAuthDismissing = false
    mockPathname = "/"
  })

  it("shows only while signed in with undecided signed-out games and the sign-in sheet closed", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.archiveGame(finishedGame(1), "game_menu", "owner-a")
    expect(setup(repository).queryByTestId("claim-games-dialog")).toBeNull()

    repository.archiveGame(finishedGame(10))
    expect(setup(repository).getByTestId("claim-games-dialog")).toBeTruthy()

    mockAuthVisible = true
    expect(setup(repository).queryByTestId("claim-games-dialog")).toBeNull()
    mockAuthVisible = false
    mockAuthDismissing = true
    expect(setup(repository).queryByTestId("claim-games-dialog")).toBeNull()
    mockAuthDismissing = false
    mockAuth = { configured: true, isLoaded: true, isSignedIn: false }
    expect(setup(repository).queryByTestId("claim-games-dialog")).toBeNull()

    mockAuth = { configured: true, isLoaded: true, isSignedIn: true, userId: "owner-a" }
    repository.resolveClaims("owner-a", [{ id: repository.loadHistory()[0].id, claim: false }])
    expect(setup(repository).queryByTestId("claim-games-dialog")).toBeNull()
    mockAuth = { ...mockAuth, userId: "owner-b" }
    expect(setup(repository).getByTestId("claim-games-dialog")).toBeTruthy()
  })

  it("claims the selected games with their me seat and skips the deselected one", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const older = finishedGame(1)
    const newer = finishedGame(10, ["Katherine", "Grace"])
    repository.archiveGame(older)
    repository.archiveGame(newer)
    setup(repository)

    expect(screen.getByText("Add 2 games")).toBeTruthy()
    fireEvent.press(screen.getByTestId(`claim-game-${older.id}`))
    expect(screen.getByText("Add 1 game")).toBeTruthy()
    expect(screen.queryByTestId(`claim-me-${older.id}-seat-0`)).toBeNull()
    fireEvent.press(screen.getByTestId(`claim-me-${newer.id}-seat-1`))
    fireEvent.press(screen.getByTestId("claim-games-confirm"))

    expect(screen.queryByTestId("claim-games-dialog")).toBeNull()
    expect(repository.loadHistory()).toEqual([
      expect.objectContaining({
        id: newer.id,
        account: { ownerId: "owner-a", mePlayerId: newer.players[1].id },
        publish: "pending",
      }),
      expect.objectContaining({ id: older.id, skippedBy: ["owner-a"] }),
    ])
  })

  it("sets one seat for every game, which each game can override or clear", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveMeSeat(1)
    const pair = finishedGame(1)
    const trio = finishedGame(10, ["Ada", "Grace", "Katherine"])
    const quad = finishedGame(20, ["Ada", "Grace", "Katherine", "Dorothy"])
    repository.archiveGame(pair)
    repository.archiveGame(trio)
    repository.archiveGame(quad)
    setup(repository)

    const mark = (id: string, seat: number) => screen.getByTestId(`claim-me-${id}-seat-${seat}`)
    expect(mark(trio.id, 1)).not.toBeChecked()
    fireEvent.press(screen.getByTestId("claim-me-all-seat-2"))
    expect(mark(trio.id, 2)).toBeChecked()
    expect(mark(quad.id, 2)).toBeChecked()
    fireEvent.press(screen.getByTestId(`claim-me-${quad.id}-seat-0`))
    fireEvent.press(screen.getByTestId(`claim-me-${trio.id}-seat-2`))
    fireEvent.press(screen.getByTestId("claim-games-confirm"))

    const account = (id: string) => repository.loadHistory().find((game) => game.id === id)?.account
    expect(account(quad.id)).toEqual({ ownerId: "owner-a", mePlayerId: quad.players[0].id })
    expect(account(trio.id)).toEqual({ ownerId: "owner-a" })
    expect(account(pair.id)).toEqual({ ownerId: "owner-a" })
  })

  it("waits for a game in progress to end or the route to change", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.archiveGame(finishedGame(1))
    const fresh = createLocalGame({
      now: 20,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000000" },
        { name: "Grace", color: "#111111" },
      ],
    })
    const running = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      defaultCommandContext(asDeviceId("device_test")),
    )
    repository.saveActiveGame(running)
    const view = setup(repository)
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    act(() => {
      repository.archiveGame(
        applyGameCommand(
          running,
          { type: "game.abandon" },
          { ...defaultCommandContext(asDeviceId("device_test")), now: () => 30 },
        ),
      )
      mockPathname = "/history"
    })
    let releaseHistory: (() => void) | undefined
    act(() => {
      releaseHistory = registerActiveHistorySurface()
    })
    view.rerender(
      <ThemeProvider initialContext="dark">
        <LocalGameClaimPrompt repository={repository} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("claim-games-dialog")).toBeTruthy()
    act(() => {
      releaseHistory?.()
    })
  })

  it("stays open with an error when saving fails, and the retry finishes the claim", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const game = finishedGame(1)
    repository.archiveGame(game)
    const set = storage.set.bind(storage)
    let failDetailWrites = true
    storage.set = (key, value) => {
      if (failDetailWrites && key.includes("history.detail")) throw new Error("disk full")
      set(key, value)
    }
    setup(repository)
    fireEvent.press(screen.getByTestId("claim-games-confirm"))
    expect(screen.getByText("Could not save your choice. Try again.")).toBeTruthy()
    expect(repository.loadHistory()[0]).toMatchObject({ account: { ownerId: "owner-a" } })
    expect(repository.loadHistoryDetail(game.id)?.game.account).toBeUndefined()

    failDetailWrites = false
    fireEvent.press(screen.getByTestId("claim-games-confirm"))
    expect(screen.queryByTestId("claim-games-dialog")).toBeNull()
    expect(repository.loadHistoryDetail(game.id)?.game.account).toEqual({ ownerId: "owner-a" })
  })

  it("offers a signed-out match as one row and claims all of its games with one seat", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const first = createLocalGame({
      now: 1,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000000" },
        { name: "Grace", color: "#111111" },
      ],
      match: { bestOf: 3 },
    })
    const context = defaultCommandContext(asDeviceId("device_test"))
    const firstDone = applyGameCommand(
      first,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [first.players[1].id] } },
      { ...context, now: () => 2 },
    )
    const second = createNextMatchGame(firstDone, 3)
    const secondDone = applyGameCommand(
      second,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [second.players[1].id] } },
      { ...context, now: () => 4 },
    )
    repository.archiveGame(firstDone)
    repository.archiveGame(secondDone)
    repository.archiveGame(finishedGame(10, ["Katherine", "Dorothy"]))
    setup(repository)

    const matchId = first.match!.id
    expect(screen.getByText("Add 3 games")).toBeTruthy()
    expect(screen.getAllByRole("checkbox")).toHaveLength(2)
    expect(screen.getByTestId(`claim-game-${matchId}`)).toHaveAccessibleName(
      /Best of 3 · 0-2 · Won by Grace/,
    )
    fireEvent.press(screen.getByTestId(`claim-me-${matchId}-seat-1`))
    fireEvent.press(screen.getByTestId("claim-games-confirm"))

    const history = repository.loadHistory()
    expect(history.find((game) => game.id === secondDone.id)).toMatchObject({
      account: { ownerId: "owner-a", mePlayerId: second.players[1].id },
      publish: "pending",
      matchPublish: "pending",
    })
    expect(history.find((game) => game.id === firstDone.id)).toMatchObject({
      account: { ownerId: "owner-a", mePlayerId: first.players[1].id },
      publish: "pending",
    })
    expect(repository.pendingPublishes("owner-a")).toHaveLength(3)
  })

  it("stays away after Not now or Decide later until a new game can be added", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    repository.archiveGame(finishedGame(1))
    const before = repository.loadHistory()
    const first = setup(repository)
    fireEvent.press(screen.getByTestId("claim-games-dismiss"))
    expect(screen.queryByTestId("claim-games-dialog")).toBeNull()
    expect(repository.loadHistory()).toEqual(before)
    first.unmount()

    const reloaded = new LocalGameRepository(storage)
    const second = setup(reloaded)
    expect(second.queryByTestId("claim-games-dialog")).toBeNull()
    second.unmount()

    reloaded.archiveGame(finishedGame(10, ["Katherine", "Dorothy"]))
    const third = setup(reloaded)
    expect(screen.getByText("Add 1 game")).toBeTruthy()
    fireEvent.press(screen.getByTestId("claim-games-backdrop"))
    third.unmount()
    expect(setup(new LocalGameRepository(storage)).queryByTestId("claim-games-dialog")).toBeNull()
  })

  it("reopens on request, but only for the account that asked", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.archiveGame(finishedGame(1))
    const view = setup(repository)
    fireEvent.press(screen.getByTestId("claim-games-dismiss"))
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    act(() => repository.reopenClaims("owner-b"))
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()
    act(() => repository.reopenClaims("owner-a"))
    expect(view.getByTestId("claim-games-dialog")).toBeTruthy()
  })

  it("defers the prompt on setup, join, and lobby routes until returning to Play or History", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.archiveGame(finishedGame(1))
    mockPathname = "/game/new"
    const view = setup(repository)
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    mockPathname = "/connected/join"
    view.rerender(
      <ThemeProvider initialContext="dark">
        <LocalGameClaimPrompt repository={repository} />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    mockPathname = "/"
    view.rerender(
      <ThemeProvider initialContext="dark">
        <LocalGameClaimPrompt repository={repository} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("claim-games-dialog")).toBeTruthy()
  })

  it("opens only while History is the active tab under /cards or /history and closes once another tab takes focus", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.archiveGame(finishedGame(1))
    mockPathname = "/history"
    const view = setup(repository)
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    mockPathname = "/cards"
    view.rerender(
      <ThemeProvider initialContext="dark">
        <LocalGameClaimPrompt repository={repository} />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()

    let release: (() => void) | undefined
    act(() => {
      release = registerActiveHistorySurface()
    })
    expect(view.getByTestId("claim-games-dialog")).toBeTruthy()

    act(() => {
      release?.()
    })
    expect(view.queryByTestId("claim-games-dialog")).toBeNull()
  })
})
