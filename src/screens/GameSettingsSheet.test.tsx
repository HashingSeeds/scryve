import { Modal } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { boardAfterEnd, finishGame } from "@/features/game/localSession"
import type { LocalGame } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

import { CurrentGameScreen } from "./CurrentGameScreen"
import { MemoryStorage } from "../../test/support/memoryStorage"

jest.mock("@/features/rules/rulesSource", () => ({ prefetchRules: jest.fn() }))

function game({ seats = 2, match }: { seats?: number; match?: { bestOf: 3 } } = {}) {
  return createLocalGame({
    players: [
      { name: "Ada", color: "#41476E" },
      { name: "Grace", color: "#39755C" },
      { name: "Katherine", color: "#7B5A91" },
    ].slice(0, seats),
    startingLife: 20,
    system: "mtg",
    format: "standard",
    ...(match ? { match } : {}),
    now: 1,
  })
}

function renderBoard(initialGame: LocalGame, repository: LocalGameRepository) {
  const view = render(
    <ThemeProvider initialContext="dark">
      <CurrentGameScreen initialGame={initialGame} repository={repository} />
    </ThemeProvider>,
  )
  for (const card of view.queryAllByTestId(/^life-card-seat-\d+$/))
    fireEvent(card, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 400 } } })
  return view
}

function openSheet(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("game-menu-button"))
  fireEvent.press(view.getByTestId("setup-button"))
}

// why: the test renderer never fades a Modal out, and the summary sheet waits for the end dialog's fade on iOS.
function fadeOut(view: ReturnType<typeof render>) {
  for (const modal of view.UNSAFE_queryAllByType(Modal))
    if (modal.props.visible === false) act(() => modal.props.onDismiss?.())
}

function playing(repository: LocalGameRepository, seats?: number) {
  const view = renderBoard(game({ seats }), repository)
  fireEvent.press(view.getByTestId("life-seat-1--1"))
  return { view, played: repository.loadActiveGame()! }
}

describe("Game settings sheet", () => {
  it("applies every change in place on a fresh board, without asking", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const view = renderBoard(game(), repository)
    openSheet(view)
    expect(view.queryByTestId("game-sheet-next-game")).toBeNull()

    fireEvent.press(view.getByTestId("player-count-3"))
    fireEvent.press(view.getByTestId("starting-counter-30"))
    const board = repository.loadActiveGame()!
    expect(board.players.map(({ name }) => name)).toEqual(["Ada", "Grace", "Player 3"])
    expect(board.startingLife).toBe(30)
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    expect(view.getByTestId("game-sheet")).toBeTruthy()

    fireEvent.press(view.getByTestId("player-layout-even-grid"))
    expect(repository.loadActiveGame()).toMatchObject({ id: board.id, layout: "even-grid" })
  })

  it("mid-game changes the layout at once and dims next-game settings", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository, 3)
    openSheet(view)

    expect(view.getAllByTestId("game-sheet-next-game").length).toBeGreaterThan(1)
    fireEvent.press(view.getByTestId("player-layout-even-grid"))
    expect(repository.loadActiveGame()).toMatchObject({ id: played.id, layout: "even-grid" })
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
  })

  it("asks before a next-game change, and Keep playing changes nothing", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    openSheet(view)

    fireEvent.press(view.getByTestId("player-count-3"))
    expect(view.queryByTestId("game-sheet")).toBeNull()
    fireEvent.press(view.getByTestId("cancel-end-game-button"))
    expect(repository.loadActiveGame()).toEqual(played)
    expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(2)
  })

  it.each([
    ["Finish", ["end-game-winner-0", "confirm-end-game-button"], "finished"],
    ["Discard", ["discard-game-button"], "abandoned"],
  ])("%s settles the game, then starts the board with the change", (_, buttons, status) => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    openSheet(view)

    fireEvent.press(view.getByTestId("player-count-3"))
    for (const button of buttons) fireEvent.press(view.getByTestId(button))
    const board = repository.loadActiveGame()!
    expect(board.id).not.toBe(played.id)
    expect(board.players).toHaveLength(3)
    expect(repository.loadHistoryDetail(played.id)?.game.status).toBe(status)
    expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(3)
  })

  it("offers End match for a match between games", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const first = game({ match: { bestOf: 3 } })
    const won = finishGame(
      { ...first, players: first.players.map((player) => ({ ...player, life: 19 })) },
      { kind: "win", winnerPlayerIds: [first.players[0].id] },
      {},
      repository,
    )
    const between = boardAfterEnd(won)!
    repository.saveActiveGame(between)
    const view = renderBoard(between, repository)
    openSheet(view)

    fireEvent.press(view.getByTestId("player-count-3"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    expect(repository.latestMatchGame(won.match!.id)?.match?.result).toBeDefined()
    expect(repository.loadActiveGame()?.players).toHaveLength(3)
    expect(repository.loadActiveGame()?.match).toMatchObject({ bestOf: 3, gameNumber: 1 })
    expect(repository.loadActiveGame()?.match?.id).not.toBe(won.match!.id)
  })

  it("starts the next board with the change after a finish, without asking", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fadeOut(view)
    fireEvent.press(view.getByTestId("sheet-swipe-down"))
    openSheet(view)

    expect(view.queryByTestId("game-sheet-next-game")).toBeNull()
    fireEvent.press(view.getByTestId("player-count-3"))
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    expect(repository.loadActiveGame()?.players).toHaveLength(3)
    expect(repository.loadHistoryDetail(played.id)?.game.status).toBe("finished")
    expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(3)
  })
})
