import { Alert, Modal } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { createLocalGame, teamSeats, withFirstChooser } from "@/features/game/domain"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { boardAfterEnd, finishGame } from "@/features/game/localSession"
import type { LocalGame } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

import { CurrentGameScreen } from "./CurrentGameScreen"
import { MAX_GAMES_PER_MATCH } from "../../convex/lib/matchResults"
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
      <CurrentGameScreen
        initialGame={initialGame}
        repository={repository}
        onGameDiscarded={() => undefined}
      />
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

function leaveForNewGame(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("game-sheet-new-game"))
}

function startDraft(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByTestId("game-sheet-start"))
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

  it("mid-game changes the layout at once and keeps the next game behind Start new game", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository, 3)
    openSheet(view)

    expect(view.queryByTestId("game-sheet-next-game")).toBeNull()
    expect(view.getByTestId("game-sheet-current")).toBeTruthy()
    expect(view.queryByTestId("player-count-3")).toBeNull()
    fireEvent.press(view.getByTestId("player-layout-even-grid"))
    expect(repository.loadActiveGame()).toMatchObject({ id: played.id, layout: "even-grid" })
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
  })

  it("asks before a new game, and Keep playing changes nothing", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    openSheet(view)

    leaveForNewGame(view)
    expect(view.getByTestId("game-sheet")).toBeTruthy()
    fireEvent.press(view.getByTestId("cancel-end-game-button"))
    expect(repository.loadActiveGame()).toEqual(played)
    expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(2)
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
  })

  it.each([
    ["Finish", ["end-game-winner-0", "confirm-end-game-button"], "finished"],
    ["Discard", ["discard-game-button"], "abandoned"],
  ])("%s settles the game, then starts the board with the change", (_, buttons, status) => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    openSheet(view)

    leaveForNewGame(view)
    for (const button of buttons) fireEvent.press(view.getByTestId(button))
    fireEvent.press(view.getByTestId("player-count-3"))
    startDraft(view)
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

    leaveForNewGame(view)
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    fireEvent.press(view.getByTestId("player-count-3"))
    startDraft(view)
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

  describe("review round 1", () => {
    function matchBetween(repository: LocalGameRepository) {
      const first = game({ match: { bestOf: 3 } })
      const won = finishGame(
        { ...first, players: first.players.map((player) => ({ ...player, life: 19 })) },
        { kind: "win", winnerPlayerIds: [first.players[0].id] },
        {},
        repository,
      )
      const between = boardAfterEnd(won)!
      repository.saveActiveGame(between)
      return between
    }

    function finishFromMenu(view: ReturnType<typeof render>) {
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fadeOut(view)
    }

    it("at the game cap, Keep playing on End match leaves the board waiting for the match result", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = game({ match: { bestOf: 3 } })
      const capped = { ...created, match: { ...created.match!, gameNumber: MAX_GAMES_PER_MATCH } }
      repository.saveActiveGame(capped)
      const view = renderBoard(capped, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      openSheet(view)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fireEvent.press(view.getByTestId("cancel-end-match-button"))
      fadeOut(view)
      expect(repository.loadActiveGame()).toBeNull()
      expect(repository.loadPendingMatchEnd()).toBe(capped.match!.id)
      expect(view.getByTestId("finished-end-match-button")).toBeTruthy()
      expect(view.queryByTestId("life-seat-1--1")).toBeNull()
    })

    it("asks about a played board storage refused, once the save lands", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      const refuse = jest.spyOn(repository, "saveActiveGame").mockImplementation(() => {
        throw new Error("quota")
      })
      const view = renderBoard(game(), repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      refuse.mockImplementation(save)
      openSheet(view)

      leaveForNewGame(view)
      expect(view.getByTestId("end-game-dialog")).toBeTruthy()
      expect(repository.loadActiveGame()?.players).toHaveLength(2)
      expect(repository.loadActiveGame()?.players[0].life).toBe(19)
    })

    it("takes a typed starting life once the field is done, not at each digit", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = game()
      repository.saveActiveGame(created)
      const view = renderBoard(created, repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("starting-counter-custom"))
      fireEvent.changeText(view.getByTestId("starting-counter-custom-input"), "3")
      fireEvent.changeText(view.getByTestId("starting-counter-custom-input"), "35")
      expect(repository.loadActiveGame()?.startingLife).toBe(20)
      fireEvent(view.getByTestId("starting-counter-custom-input"), "submitEditing")
      expect(repository.loadActiveGame()?.startingLife).toBe(35)
    })

    it("offers no layout on a finished board, so the waiting rematch stays as it is", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view } = playing(repository, 3)
      finishFromMenu(view)
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      const waiting = repository.loadActiveGame()
      openSheet(view)

      expect(view.queryByTestId("player-layout-auto")).toBeNull()
      expect(repository.loadActiveGame()).toEqual(waiting)
    })

    it("keeps a discarded match game's Undo on the board End match starts", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const between = matchBetween(repository)
      const view = renderBoard(between, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      fireEvent.press(view.getByTestId("discard-game-button"))
      const discarded = repository.recentlyDiscarded()
      expect(discarded).toBeDefined()
      openSheet(view)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("confirm-end-match-button"))
      fireEvent.press(view.getByTestId("player-count-3"))
      startDraft(view)
      expect(repository.loadActiveGame()?.players).toHaveLength(3)
      expect(repository.recentlyDiscarded()?.id).toBe(discarded?.id)
    })

    it("leaves a finished match game on the board when Keep playing answers End match", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const first = game({ match: { bestOf: 3 } })
      repository.saveActiveGame(first)
      const view = renderBoard(first, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      finishFromMenu(view)
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      openSheet(view)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("cancel-end-match-button"))
      fadeOut(view)
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      expect(view.getByTestId("next-game-button")).toBeTruthy()
    })

    it("keeps who chooses first and the kept hand when a fresh board changes", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 20,
        system: "mtg",
        format: "standard",
        account: {
          ownerId: "owner",
          meSeat: 0,
          deckKey: "deck",
          deckFingerprint: "print",
          deckName: "Deck",
          freeMulligans: "first",
        },
        now: 1,
      })
      const fresh = withFirstChooser(
        { ...created, account: { ...created.account!, mulligans: 1 } },
        1,
      )
      repository.saveActiveGame(fresh)
      const view = renderBoard(fresh, repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("clock-mode-stopwatch"))
      const board = repository.loadActiveGame()!
      expect(board.id).not.toBe(fresh.id)
      expect(board.clock).toBeDefined()
      expect(board.firstChooserSeat).toBe(1)
      expect(board.account?.mulligans).toBe(1)
    })

    it("swaps Two-Headed Giant teammates, and offers only the layouts two teams can use", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const giant = createLocalGame({
        players: ["Ada", "Grace", "Katherine", "Dorothy"].map((name, seat) => ({
          name,
          color: ["#41476E", "#39755C", "#7B5A91", "#A06A2B"][seat],
        })),
        startingLife: 30,
        system: "mtg",
        format: "standard",
        teams: [
          [0, 1],
          [2, 3],
        ],
        teamVariant: "twoHeadedGiant",
        now: 1,
      })
      repository.saveActiveGame(giant)
      const view = renderBoard(giant, repository)
      openSheet(view)

      expect(view.queryByTestId("player-layout-tabletop")).toBeNull()
      fireEvent.press(view.getByTestId("team-player-2"))
      fireEvent.press(view.getByTestId("team-player-3"))
      expect(teamSeats(repository.loadActiveGame()!)).toEqual([
        [0, 2],
        [1, 3],
      ])
    })

    it("names an added seat so it never collides with a renamed one", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const named = createLocalGame({
        players: [
          { name: "Player 3", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 20,
        now: 1,
      })
      const view = renderBoard(named, repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("player-count-3"))
      expect(repository.loadActiveGame()?.players.map(({ name }) => name)).toEqual([
        "Player 3",
        "Grace",
        "Player 4",
      ])
    })

    it("hides the first-player choice once a game is in play", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const fresh = renderBoard(game(), repository)
      openSheet(fresh)
      expect(fresh.getByTestId("first-player-choice-roll")).toBeTruthy()
      fresh.unmount()

      const { view } = playing(new LocalGameRepository(new MemoryStorage()))
      openSheet(view)
      expect(view.queryByTestId("first-player-choice-roll")).toBeNull()
    })
  })

  describe("review round 2", () => {
    function failSaves(repository: LocalGameRepository, keep: (game: LocalGame) => boolean) {
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      return jest.spyOn(repository, "saveActiveGame").mockImplementation((next) => {
        if (!keep(next)) throw new Error("quota")
        save(next)
      })
    }

    it("refuses to settle a game another tab put in storage", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view, played } = playing(repository)
      openSheet(view)
      const other = game({ seats: 3 })
      const elsewhere = { ...other, players: other.players.map((p) => ({ ...p, life: 15 })) }
      repository.saveActiveGame(elsewhere)

      leaveForNewGame(view)
      expect(view.queryByTestId("discard-game-button")).toBeNull()
      expect(view.getByTestId("question-notice-close")).toBeTruthy()
      expect(repository.loadActiveGame()?.id).toBe(elsewhere.id)
      expect(repository.loadHistoryDetail(elsewhere.id)).toBeNull()
      expect(repository.loadHistoryDetail(played.id)).toBeNull()
    })

    it("counts a planar roll as play, so a change asks first", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 20,
        system: "mtg",
        format: "standard",
        modeSetup: { planechase: {} },
        now: 1,
      })
      const rolled: LocalGame = {
        ...created,
        table: {
          ...created.table!,
          modes: {
            ...created.table!.modes,
            log: [{ kind: "rolled", playerId: created.players[0].id, at: 2, face: "chaos" }],
          },
        },
      }
      repository.saveActiveGame(rolled)
      const view = renderBoard(rolled, repository)
      openSheet(view)

      leaveForNewGame(view)
      expect(view.getByTestId("end-game-dialog")).toBeTruthy()
      expect(repository.loadActiveGame()?.id).toBe(rolled.id)
    })

    it("keeps the question until the next board saves, then answering again starts it", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view, played } = playing(repository)
      openSheet(view)
      const saves = failSaves(repository, (next) => next.id === played.id)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
      fireEvent.press(view.getByTestId("player-count-3"))
      startDraft(view)
      expect(view.getByText("quota")).toBeTruthy()
      expect(repository.loadActiveGame()?.players ?? []).not.toHaveLength(3)
      saves.mockRestore()
      startDraft(view)
      expect(repository.loadActiveGame()?.players).toHaveLength(3)
      expect(repository.loadHistoryDetail(played.id)?.game.status).toBe("finished")
    })

    it("leaves a working Rematch when the next board can't save and the player keeps playing", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view, played } = playing(repository)
      openSheet(view)
      const saves = failSaves(repository, (next) => next.id === played.id)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      fadeOut(view)
      saves.mockRestore()
      fireEvent.press(view.getByTestId("rematch-button"))
      const rematch = repository.loadActiveGame()!
      expect(rematch.id).not.toBe(played.id)
      expect(rematch.players).toHaveLength(2)
    })

    it("saves a waiting match game storage refused before asking, and asks End match", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const first = game({ match: { bestOf: 3 } })
      repository.saveActiveGame(first)
      const view = renderBoard(first, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      const saves = failSaves(repository, (next) => next.id === first.id)
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fadeOut(view)
      fireEvent.press(view.getByTestId("sheet-swipe-down"))

      openSheet(view)
      leaveForNewGame(view)
      expect(view.queryByTestId("end-match-dialog")).toBeNull()
      expect(repository.loadActiveGame()).toBeNull()

      saves.mockRestore()
      openSheet(view)
      leaveForNewGame(view)
      expect(view.getByTestId("end-match-dialog")).toBeTruthy()
      expect(repository.loadActiveGame()?.match?.gameNumber).toBe(2)
    })

    it("keeps a Flesh and Blood hero's health when the table's changes", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const hero = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E", startingLife: 40 },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 40,
        system: "fab",
        format: "cc",
        account: {
          ownerId: "owner",
          meSeat: 0,
          deckKey: "deck",
          deckFingerprint: "print",
          deckName: "Hero deck",
        },
        now: 1,
      })
      repository.saveActiveGame(hero)
      const view = renderBoard(hero, repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("starting-counter-20"))
      const board = repository.loadActiveGame()!
      expect(board.startingLife).toBe(20)
      expect(board.players.map(({ life }) => life)).toEqual([40, 20])
    })

    it("keeps a paused round clock when a fresh board changes", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = createLocalGame({
        players: [
          { name: "Ada", color: "#41476E" },
          { name: "Grace", color: "#39755C" },
        ],
        startingLife: 20,
        system: "mtg",
        format: "standard",
        clock: { mode: "countdown", minutes: 50 },
        now: 1,
      })
      const paused = { ...created, clock: { ...created.clock!, pausedAt: 600_001 } }
      repository.saveActiveGame(paused)
      const view = renderBoard(paused, repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("starting-counter-30"))
      const board = repository.loadActiveGame()!
      expect(board.startingLife).toBe(30)
      expect(board.clock).toEqual(paused.clock)
    })
  })

  describe("review round 3", () => {
    function failSaves(repository: LocalGameRepository, keep: (game: LocalGame) => boolean) {
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      return jest.spyOn(repository, "saveActiveGame").mockImplementation((next) => {
        if (!keep(next)) throw new Error("quota")
        save(next)
      })
    }

    it("after a Discard whose next board can't save, Close leaves the discarded game gone, its Undo held", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view, played } = playing(repository)
      openSheet(view)
      const saves = failSaves(repository, (next) => next.id === played.id)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("discard-game-button"))
      expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      saves.mockRestore()
      expect(repository.recentlyDiscarded()?.id).toBe(played.id)
      expect(repository.loadHistoryDetail(played.id)?.game.status).toBe("abandoned")
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      expect(repository.loadActiveGame()?.id).not.toBe(played.id)
    })

    it("after End match whose next board can't save, Close shows the match result, not the next game", () => {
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
      const saves = failSaves(repository, () => false)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("confirm-end-match-button"))
      expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      fadeOut(view)
      saves.mockRestore()
      expect(repository.latestMatchGame(won.match!.id)?.match?.result).toBeDefined()
      expect(view.queryByTestId("life-seat-1--1")).toBeNull()
      expect(view.getByTestId("rematch-button")).toBeTruthy()
      expect(view.queryByTestId("next-game-button")).toBeNull()
    })

    it("after Finish then End match whose next board can't save, Close never offers the ended match's next game", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const first = game({ match: { bestOf: 3 } })
      repository.saveActiveGame(first)
      const view = renderBoard(first, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      openSheet(view)
      const saves = failSaves(repository, (next) => next.match?.id === first.match!.id)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fireEvent.press(view.getByTestId("confirm-end-match-button"))
      expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      fadeOut(view)
      saves.mockRestore()
      expect(view.queryByTestId("next-game-button")).toBeNull()
      expect(view.getByTestId("rematch-button")).toBeTruthy()
      expect(repository.loadActiveGame()?.match?.id).not.toBe(first.match!.id)
    })

    it("refuses another tab's later game in the same match", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const first = game({ match: { bestOf: 3 } })
      repository.saveActiveGame(first)
      const view = renderBoard(first, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fadeOut(view)
      fireEvent.press(view.getByTestId("sheet-swipe-down"))
      const second = repository.loadActiveGame()!
      const elsewhere = { ...second, players: second.players.map((p) => ({ ...p, life: 12 })) }
      repository.saveActiveGame(elsewhere)
      openSheet(view)

      leaveForNewGame(view)
      expect(view.getByTestId("question-notice-close")).toBeTruthy()
      expect(view.queryByTestId("discard-game-button")).toBeNull()
      expect(repository.loadActiveGame()).toEqual(elsewhere)
    })

    it("keeps a fresh board in place, and says so, when its replacement can't save", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const fresh = game()
      repository.saveActiveGame(fresh)
      const view = renderBoard(fresh, repository)
      openSheet(view)
      failSaves(repository, (next) => next.id === fresh.id)

      fireEvent.press(view.getByTestId("player-count-3"))
      expect(repository.loadActiveGame()?.id).toBe(fresh.id)
      expect(view.getByText("quota")).toBeTruthy()
      expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(2)
    })
  })

  describe("review round 4", () => {
    function failSaves(repository: LocalGameRepository, keep: (game: LocalGame) => boolean) {
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      return jest.spyOn(repository, "saveActiveGame").mockImplementation((next) => {
        if (!keep(next)) throw new Error("quota")
        save(next)
      })
    }

    it("after settling its own game, refuses another tab's match waiting for its result", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const created = game({ match: { bestOf: 3 } })
      const capped = finishGame(
        {
          ...created,
          match: { ...created.match!, gameNumber: MAX_GAMES_PER_MATCH },
          players: created.players.map((player) => ({ ...player, life: 19 })),
        },
        { kind: "win", winnerPlayerIds: [created.players[0].id] },
        {},
        repository,
      )
      const { view } = playing(repository)
      repository.savePendingMatchEnd(capped.match!.id)
      openSheet(view)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("discard-game-button"))
      expect(view.getByTestId("question-notice-close")).toBeTruthy()
      expect(view.queryByTestId("confirm-end-match-button")).toBeNull()
      expect(repository.latestMatchGame(capped.match!.id)?.match?.result).toBeUndefined()
    })

    it("keeps a discarded match game's Undo while End match's next board retries", () => {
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
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      fireEvent.press(view.getByTestId("game-menu-button"))
      fireEvent.press(view.getByTestId("end-game-button"))
      fireEvent.press(view.getByTestId("discard-game-button"))
      const discarded = repository.recentlyDiscarded()
      expect(discarded?.id).toBe(between.id)
      openSheet(view)
      const saves = failSaves(repository, () => false)

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("confirm-end-match-button"))
      fireEvent.press(view.getByTestId("player-count-3"))
      startDraft(view)
      expect(view.getByText("quota")).toBeTruthy()
      saves.mockRestore()
      startDraft(view)
      expect(repository.loadActiveGame()?.players).toHaveLength(3)
      expect(repository.recentlyDiscarded()?.id).toBe(discarded?.id)
    })
  })

  describe("review round 4, CodeRabbit", () => {
    it("says a change didn't apply when the board still can't save, and leaves it to try again", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      const refuse = jest.spyOn(repository, "saveActiveGame").mockImplementation(() => {
        throw new Error("quota")
      })
      const view = renderBoard(game(), repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      openSheet(view)

      leaveForNewGame(view)
      expect(alert).toHaveBeenLastCalledWith(
        "Can't save this game",
        "The change didn't apply. Try it again from Game.",
      )
      expect(view.queryByTestId("end-game-dialog")).toBeNull()
      refuse.mockImplementation(save)
      openSheet(view)
      leaveForNewGame(view)
      expect(view.getByTestId("end-game-dialog")).toBeTruthy()
    })
  })

  describe("review round 3, Sol (late)", () => {
    it("never retries a refused save over another tab's game", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const save = repository.saveActiveGame.bind(repository)
      const refuse = jest.spyOn(repository, "saveActiveGame").mockImplementation(() => {
        throw new Error("quota")
      })
      const view = renderBoard(game(), repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      const other = game({ seats: 3 })
      const elsewhere = { ...other, players: other.players.map((p) => ({ ...p, life: 15 })) }
      save(elsewhere)
      refuse.mockImplementation(save)
      openSheet(view)

      leaveForNewGame(view)
      expect(alert).toHaveBeenLastCalledWith(
        "The current game changed. Check it before ending it.",
        undefined,
      )
      expect(repository.loadActiveGame()).toEqual(elsewhere)
      expect(view.queryByTestId("end-game-dialog")).toBeNull()
    })

    it("keeps the rolled Archenemy when an unrelated setting changes", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const random = jest.spyOn(Math, "random").mockReturnValue(0)
      const rolled = createLocalGame({
        players: ["Ada", "Grace", "Katherine", "Dorothy"].map((name, seat) => ({
          name,
          color: ["#41476E", "#39755C", "#7B5A91", "#A06A2B"][seat],
        })),
        startingLife: 20,
        system: "mtg",
        format: "standard",
        modeSetup: { archenemy: {} },
        now: 1,
      })
      const archenemySeat = (board: LocalGame) =>
        board.players.findIndex(({ id }) => id === board.table?.modes?.archenemy?.playerId)
      expect(archenemySeat(rolled)).toBe(0)
      repository.saveActiveGame(rolled)
      const view = renderBoard(rolled, repository)
      openSheet(view)
      random.mockReturnValue(0.99)

      fireEvent.press(view.getByTestId("clock-mode-stopwatch"))
      const board = repository.loadActiveGame()!
      expect(board.id).not.toBe(rolled.id)
      expect(board.clock).toBeDefined()
      expect(archenemySeat(board)).toBe(0)
      expect(board.players[0].life).toBe(rolled.players[0].life)
      expect(board.modeSetup?.archenemy?.seat).toBeUndefined()
      random.mockRestore()
    })
  })

  describe("review round 5", () => {
    it("writes a finished match game's next board once", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const first = game({ match: { bestOf: 3 } })
      repository.saveActiveGame(first)
      const view = renderBoard(first, repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      openSheet(view)
      const saves = jest.spyOn(repository, "saveActiveGame")

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      const nextGame = saves.mock.calls.filter(([saved]) => saved.match?.gameNumber === 2)
      expect(nextGame).toHaveLength(1)
      expect(view.getByTestId("end-match-dialog")).toBeTruthy()
      saves.mockRestore()
    })
  })

  describe("review round 6", () => {
    it("retries a refused save even when the stored copy has the same timestamp", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const now = jest.spyOn(Date, "now").mockReturnValue(5_000)
      const view = renderBoard(game(), repository)
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      const save = repository.saveActiveGame.bind(repository)
      const refuse = jest.spyOn(repository, "saveActiveGame").mockImplementation(() => {
        throw new Error("quota")
      })
      fireEvent.press(view.getByTestId("life-seat-1--1"))
      expect(repository.loadActiveGame()?.players[0].life).toBe(19)
      refuse.mockImplementation(save)
      openSheet(view)

      leaveForNewGame(view)
      expect(repository.loadActiveGame()?.players[0].life).toBe(18)
      expect(view.getByTestId("end-game-dialog")).toBeTruthy()
      now.mockRestore()
    })

    it("keeps the rematch in storage when a single game's replacement can't save", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
      const { view, played } = playing(repository)
      openSheet(view)
      const save = repository.saveActiveGame.bind(repository)
      const refuse = jest.spyOn(repository, "saveActiveGame").mockImplementation((next) => {
        if (next.players.length === 3) throw new Error("quota")
        save(next)
      })

      leaveForNewGame(view)
      fireEvent.press(view.getByTestId("end-game-winner-0"))
      fireEvent.press(view.getByTestId("confirm-end-game-button"))
      fireEvent.press(view.getByTestId("player-count-3"))
      startDraft(view)
      expect(view.getByText("quota")).toBeTruthy()
      const rematch = repository.loadActiveGame()
      expect(rematch?.id).not.toBe(played.id)
      expect(rematch?.players).toHaveLength(2)
      refuse.mockRestore()
    })

    it("upgrades a match in-place mid-game and disables downgrades past games played", () => {
      const repository = new LocalGameRepository(new MemoryStorage())
      const { view, played } = playing(repository)
      openSheet(view)

      fireEvent.press(view.getByTestId("match-mode-on"))
      expect(view.queryByTestId("end-game-dialog")).toBeNull()
      expect(repository.loadActiveGame()).toMatchObject({
        id: played.id,
        match: { bestOf: 3, gameNumber: 1 },
      })

      fireEvent.press(view.getByTestId("match-best-of-5"))
      expect(repository.loadActiveGame()).toMatchObject({
        id: played.id,
        match: { bestOf: 5, gameNumber: 1 },
      })

      const game4: LocalGame = {
        ...repository.loadActiveGame()!,
        match: { id: "m-4", bestOf: 5, gameNumber: 4, wins: [2, 1], draws: 0 },
      }
      repository.saveActiveGame(game4)
      const view4 = renderBoard(game4, repository)
      openSheet(view4)
      expect(view4.getByTestId("match-mode-off").props.accessibilityState.disabled).toBe(true)
      expect(view4.getByTestId("match-best-of-1").props.accessibilityState.disabled).toBe(true)
      expect(view4.getByTestId("match-best-of-3").props.accessibilityState.disabled).toBe(true)
      expect(view4.getByTestId("match-best-of-5").props.accessibilityState.disabled).toBe(false)
    })
  })

  it("browses the next game's system in the sheet and applies it from Start", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const { view, played } = playing(repository)
    openSheet(view)

    leaveForNewGame(view)
    fireEvent.press(view.getByTestId("discard-game-button"))
    expect(view.getByTestId("game-sheet-setup")).toBeTruthy()
    expect(repository.loadHistoryDetail(played.id)?.game.status).toBe("abandoned")
    expect(repository.loadActiveGame()?.system).not.toBe("ygo")

    fireEvent.press(view.getByTestId("game-picker-trigger"))
    expect(view.getByTestId("game-picker-games")).toBeTruthy()
    fireEvent.press(view.getByTestId("game-tab-ygo"))
    expect(view.getByTestId("game-picker-formats")).toBeTruthy()
    fireEvent.press(view.getByTestId("game-picker-back"))
    fireEvent.press(view.getByTestId("game-picker-close"))
    expect(repository.loadActiveGame()?.system).not.toBe("ygo")

    fireEvent.press(view.getByTestId("game-picker-trigger"))
    fireEvent.press(view.getByTestId("game-tab-ygo"))
    fireEvent.press(view.getByTestId("game-type-ygo-advanced"))
    expect(view.getByTestId("game-sheet")).toBeTruthy()
    expect(repository.loadActiveGame()?.system).not.toBe("ygo")
    startDraft(view)
    expect(repository.loadActiveGame()?.system).toBe("ygo")
    expect(repository.loadActiveGame()?.format).toBe("advanced")
  })
})
