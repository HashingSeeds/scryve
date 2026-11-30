import { Modal } from "react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { loadMatchSwaps } from "@/features/decks/matchSideboard"
import { createLocalGame, matchContextLabel } from "@/features/game/domain"
import { LOCAL_KEYS, LocalGameRepository } from "@/features/game/localPersistence"
import { ThemeProvider } from "@/theme/context"
import * as crashReporting from "@/utils/crashReporting"

import { CurrentGameScreen } from "./CurrentGameScreen"
import { MemoryStorage, refuseWrites } from "../../test/support/memoryStorage"

jest.mock("@/features/rules/rulesSource", () => ({ prefetchRules: jest.fn() }))

jest.mock("@/features/decks/useSeatDeckCards", () => ({
  useSeatDeckCards: (deck: unknown) =>
    deck
      ? [
          { name: "Searing Blaze", quantity: 2, section: "main" },
          { name: "Rest in Peace", quantity: 2, section: "sideboard" },
        ]
      : [],
}))

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}))

function matchGame(bestOf: 1 | 3 | 5, playerCount = 2) {
  return createLocalGame({
    players: Array.from({ length: playerCount }, (_, index) => ({
      name: ["Ada", "Grace", "Katherine", "Dorothy"][index],
      color: ["#41476E", "#39755C", "#7B5A91", "#A06A2B"][index],
    })),
    startingLife: 2,
    now: 1,
    match: { bestOf },
  })
}

function mount(repository: LocalGameRepository, onGameDiscarded?: () => void) {
  const initial = repository.loadActiveGame()!
  const onViewSummary = jest.fn()
  const view = render(
    <ThemeProvider initialContext="light">
      <CurrentGameScreen
        initialGame={initial}
        repository={repository}
        onViewSummary={onViewSummary}
        onGameDiscarded={onGameDiscarded}
        ownerId="owner"
      />
    </ThemeProvider>,
  )
  return { view, initial, onViewSummary }
}

function endGame(view: ReturnType<typeof render>, winner: number | "draw") {
  fireEvent.press(view.getByTestId("life-seat-1-1"))
  fireEvent.press(view.getByTestId("game-menu-button"))
  fireEvent.press(view.getByTestId("end-game-button"))
  fireEvent.press(
    view.getByTestId(winner === "draw" ? "end-game-result-draw" : `end-game-winner-${winner}`),
  )
  fireEvent.press(view.getByTestId("confirm-end-game-button"))
}

describe("CurrentGameScreen match mode", () => {
  it("sideboards for the rest of the match from the Next game step", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 2,
      system: "mtg",
      format: "modern",
      account: { ownerId: "owner", meSeat: 0, deckVersionId: "version-1", deckName: "Boros Burn" },
      match: { bestOf: 3 },
    })
    repository.saveActiveGame(game)
    const { view } = mount(repository)
    endGame(view, 0)

    expect(view.getByText("Boros Burn · 2 in sideboard")).toBeTruthy()
    fireEvent.press(view.getByTestId("sideboard-first"))
    expect(view.queryByTestId("sideboard-sheet")).toBeNull()
    const fadingPrompt = view.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)
    act(() => fadingPrompt?.props.onDismiss())
    fireEvent.press(view.getByLabelText("Swap one more Searing Blaze"))
    expect(view.getByTestId("sideboard-short")).toHaveTextContent(
      "Main would have 1. Take fewer out or bring more in.",
    )
    fireEvent.press(view.getByLabelText("Swap one more Rest in Peace"))
    fireEvent.press(view.getByTestId("sideboard-apply"))

    expect(view.getByTestId("match-prompt-dialog")).toBeTruthy()
    expect(loadMatchSwaps(game.match?.id)).toEqual({
      in: [{ key: "sideboard:Rest in Peace", name: "Rest in Peace", quantity: 1 }],
      out: [{ key: "main:Searing Blaze", name: "Searing Blaze", quantity: 1 }],
    })
    expect(repository.loadActiveGame()?.account?.deckVersionId).toBe("version-1")
  })

  it("keeps the loser's first choice when a match game is restarted", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(3))
    const { view } = mount(repository, jest.fn())
    endGame(view, 0)
    act(() => repository.saveFirstPlayerMode(undefined, "roll"))
    fireEvent.press(view.getByTestId("next-game-button"))
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)

    fireEvent.press(view.getByTestId("dice-go-first"))
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))

    expect(matchContextLabel(repository.loadActiveGame()!)).toMatch(/^Game 2/)
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
  })

  it("offers the next match's first choice to the loser of the last game", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(3))
    const { view } = mount(repository)
    endGame(view, 0)
    act(() => repository.saveFirstPlayerMode(undefined, "pick"))
    fireEvent.press(view.getByTestId("match-prompt-end-button"))
    fireEvent.press(view.getByTestId("match-outcome-0-win"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))

    expect(view.queryByTestId("end-match-dialog")).toBeNull()
    expect(view.getByTestId("dice-seat-2")).toHaveTextContent(/^Lost the last game/)
  })

  it("plays a best of three to its end and then starts a fresh match", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(3))
    const { view, initial, onViewSummary } = mount(repository)
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 1 · 0-0")

    endGame(view, 0)
    expect(view.getByText("Game 1 saved")).toBeTruthy()
    expect(view.getByText("Ada 1 · Grace 0")).toBeTruthy()
    fireEvent.press(view.getByTestId("next-game-button"))
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 2 · 1-0")
    expect(repository.loadActiveGame()).toMatchObject({
      match: { id: initial.match?.id, gameNumber: 2, wins: [1, 0] },
    })
    expect(repository.loadHistory()[0].matchPublish).toBeUndefined()

    endGame(view, "draw")
    fireEvent.press(view.getByTestId("next-game-button"))
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 3 · 1-0 · 1 draw")

    expect(onViewSummary).not.toHaveBeenCalled()
    const third = repository.loadActiveGame()
    endGame(view, 0)
    expect(view.queryByTestId("match-prompt-dialog")).toBeNull()
    expect(onViewSummary).toHaveBeenCalledWith(third?.id)
    await waitFor(() =>
      expect(repository.loadHistory()[0]).toMatchObject({
        matchPublish: "pending",
        match: { id: initial.match?.id, gameNumber: 3, result: { outcomes: ["win", "loss"] } },
      }),
    )
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 1 · 0-0")
    expect(repository.loadActiveGame()?.match?.id).not.toBe(initial.match?.id)
  })

  it("lets a game inside a match have only one winner", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(1, 3))
    const { view } = mount(repository)
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("end-game-winner-2"))
    expect(view.getByTestId("end-game-winner-0").props.accessibilityState.selected).toBe(false)
    expect(view.getByTestId("end-game-winner-2").props.accessibilityState.selected).toBe(true)
  })

  it("ends a called pod round with a draw for the seats still playing", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(1, 4))
    const { view, initial, onViewSummary } = mount(repository)
    fireEvent.press(view.getByTestId("life-seat-4--1"))
    fireEvent.press(view.getByTestId("life-seat-4--1"))
    endGame(view, "draw")
    fireEvent.press(view.getByTestId("match-prompt-end-button"))
    expect(view.getByTestId("end-match-dialog")).toBeTruthy()
    fireEvent.press(view.getByTestId("match-outcome-0-win"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    expect(view.getByText("The winner must have the most game wins")).toBeTruthy()
    fireEvent.press(view.getByTestId("match-draw-remaining"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))

    expect(view.queryByTestId("end-match-dialog")).toBeNull()
    expect(onViewSummary).toHaveBeenCalledWith(initial.id)
    await waitFor(() =>
      expect(repository.loadHistory()[0]).toMatchObject({
        id: initial.id,
        matchPublish: "pending",
        match: { result: { outcomes: ["draw", "draw", "draw", "loss"] } },
      }),
    )
    expect(repository.loadActiveGame()?.match).toMatchObject({ gameNumber: 1, wins: [0, 0, 0, 0] })
    expect(repository.loadActiveGame()?.match?.id).not.toBe(initial.match?.id)
  })

  it("ends a match from the score dialog on the fresh next board", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(3))
    const { view, initial } = mount(repository)
    endGame(view, 1)
    fireEvent.press(view.getByTestId("next-game-button"))

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByLabelText("Game 2 · 0-1 · Best of 3"))
    expect(view.getByText("Best of 3 · Game 2")).toBeTruthy()
    fireEvent.press(view.getByTestId("end-match-button"))
    expect(view.getByTestId("match-outcome-1-win").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("confirm-end-match-button"))

    await waitFor(() =>
      expect(repository.loadHistory()[0]).toMatchObject({
        id: initial.id,
        match: { result: { outcomes: ["loss", "win"] } },
      }),
    )
    expect(repository.loadActiveGame()?.match?.id).not.toBe(initial.match?.id)
  })

  it("still restarts the match game and reports the crash when Discard cannot write history", () => {
    const crash = jest.spyOn(crashReporting, "reportCrash").mockImplementation(() => undefined)
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    repository.saveActiveGame(matchGame(3))
    const { view, initial } = mount(repository, jest.fn())
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    const refuse = refuseWrites(storage, LOCAL_KEYS.historyIndex)
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))
    refuse.mockRestore()

    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    const restarted = repository.loadActiveGame()!
    expect(restarted.id).not.toBe(initial.id)
    expect(restarted.match?.gameNumber).toBe(1)
    expect(repository.loadHistory()).toEqual([])
    expect(crash).toHaveBeenCalledTimes(1)
    crash.mockRestore()
  })

  it("restarts the same game of the match on Discard instead of dropping the match", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(3))
    const onGameDiscarded = jest.fn()
    const { view, initial } = mount(repository, onGameDiscarded)
    endGame(view, 0)
    fireEvent.press(view.getByTestId("next-game-button"))
    const second = repository.loadActiveGame()!

    fireEvent.press(view.getByTestId("life-seat-2--1"))
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("end-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))

    expect(onGameDiscarded).not.toHaveBeenCalled()
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 2 · 1-0")
    expect(view.getByTestId("life-total-seat-2").props.children).toBe("2")
    const restarted = repository.loadActiveGame()!
    expect(restarted.id).not.toBe(second.id)
    expect(restarted.match).toEqual({ ...initial.match, gameNumber: 2, wins: [1, 0] })
    expect(repository.loadHistory().map(({ id, status }) => [id, status])).toEqual([
      [second.id, "abandoned"],
      [initial.id, "finished"],
    ])
  })

  it("leaves the match from an unstarted first game and keeps the board as a single game", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(matchGame(1))
    const { view, initial } = mount(repository)
    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByLabelText("Game 1 · 0-0 · Best of 1"))

    fireEvent.press(view.getByTestId("leave-match-button"))

    expect(view.queryByTestId("match-dialog")).toBeNull()
    const active = repository.loadActiveGame()!
    expect(active.id).toBe(initial.id)
    expect(active.match).toBeUndefined()
    expect(repository.loadHistory()).toEqual([])
  })

  it("holds the board at the tenth game until the match result is confirmed", async () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const first = matchGame(1)
    repository.saveActiveGame({ ...first, match: { ...first.match!, gameNumber: 10, draws: 9 } })
    const { view, initial } = mount(repository)
    expect(matchContextLabel(repository.loadActiveGame()!)).toBe("Game 10 · 0-0 · 9 draws")
    endGame(view, "draw")
    expect(view.queryByTestId("next-game-button")).toBeNull()
    expect(view.getByText("A match holds at most ten games, so this one ends here.")).toBeTruthy()
    fireEvent.press(view.getByTestId("match-prompt-end-button"))
    fireEvent.press(view.getByTestId("end-match-backdrop"))
    expect(view.getByTestId("match-prompt-dialog")).toBeTruthy()
    expect(repository.loadActiveGame()).toBeNull()

    view.unmount()
    const reopened = render(
      <ThemeProvider initialContext="light">
        <CurrentGameScreen
          initialGame={createLocalGame({
            players: [
              { name: "Ada", color: "#41476E" },
              { name: "Grace", color: "#39755C" },
            ],
            startingLife: 2,
            now: 99,
          })}
          fresh
          repository={repository}
          onViewSummary={jest.fn()}
          ownerId="owner"
        />
      </ThemeProvider>,
    )
    expect(reopened.getByText("Game 10 saved")).toBeTruthy()
    fireEvent.press(reopened.getByTestId("match-prompt-end-button"))
    fireEvent.press(reopened.getByTestId("confirm-end-match-button"))
    expect(repository.loadPendingMatchEnd()).toBeUndefined()

    await waitFor(() =>
      expect(repository.loadHistory()[0]).toMatchObject({
        match: { id: initial.match?.id, gameNumber: 10, result: { outcomes: ["draw", "draw"] } },
      }),
    )
    expect(reopened.queryByTestId("match-prompt-dialog")).toBeNull()
  })
})
