import { Pressable } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { createLocalGame } from "./domain"
import { useFinishCurrentGame } from "./FinishCurrentGame"
import { localGameRepository } from "./localPersistence"
import { boardAfterEnd, finishGame } from "./localSession"
import type { LocalGame } from "./types"
import { MAX_GAMES_PER_MATCH } from "../../../convex/lib/matchResults"

function Harness({ next }: { next: () => void }) {
  const { finishCurrentThen, sheet } = useFinishCurrentGame()
  return (
    <>
      <Pressable testID="start-something" onPress={() => finishCurrentThen(next)} />
      {sheet}
    </>
  )
}

const matchBoard = (gameNumber = 1): LocalGame => {
  const game = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Ada", color: "#000" },
      { name: "Grace", color: "#111" },
    ],
    match: { bestOf: 3 },
  })
  return {
    ...game,
    match: { ...game.match!, gameNumber },
    players: game.players.map((player, seat) => (seat ? player : { ...player, life: 19 })),
  }
}
const won = (game: LocalGame, seat: number) =>
  finishGame(game, { kind: "win", winnerPlayerIds: [game.players[seat].id] }, {})

afterEach(() => localGameRepository.clearActiveGame())

it("starts each match's End match from its own score when two matches wait for results", () => {
  const capped = won(matchBoard(MAX_GAMES_PER_MATCH), 1)
  localGameRepository.savePendingMatchEnd(capped.match!.id)
  const between = won(matchBoard(), 0)
  localGameRepository.saveActiveGame(boardAfterEnd(between)!)
  const next = jest.fn()
  render(
    <ThemeProvider initialContext="dark">
      <Harness next={next} />
    </ThemeProvider>,
  )

  fireEvent.press(screen.getByTestId("start-something"))
  fireEvent.press(screen.getByTestId("confirm-end-match-button"))
  fireEvent.press(screen.getByTestId("confirm-end-match-button"))
  expect(next).toHaveBeenCalledTimes(1)
  expect(localGameRepository.latestMatchGame(between.match!.id)?.match?.result).toEqual({
    outcomes: ["win", "loss"],
  })
  expect(localGameRepository.latestMatchGame(capped.match!.id)?.match?.result).toEqual({
    outcomes: ["loss", "win"],
  })
})

describe("a successor write that fails after the settle", () => {
  function ask() {
    const next = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <Harness next={next} />
      </ThemeProvider>,
    )
    fireEvent.press(screen.getByTestId("start-something"))
    return next
  }

  function refuse(method: "saveActiveGame" | "savePendingMatchEnd") {
    return jest.spyOn(localGameRepository, method).mockImplementation(() => {
      throw new Error("quota")
    })
  }

  afterEach(() => jest.restoreAllMocks())

  it("retries only the next match game after Finish mid-match", () => {
    const game = matchBoard()
    localGameRepository.saveActiveGame(game)
    const next = ask()
    const refused = refuse("saveActiveGame")

    fireEvent.press(screen.getByTestId("end-game-winner-0"))
    fireEvent.press(screen.getByTestId("confirm-end-game-button"))
    expect(screen.getByTestId("question-notice-retry")).toBeTruthy()
    expect(screen.queryByTestId("confirm-end-game-button")).toBeNull()
    refused.mockRestore()
    fireEvent.press(screen.getByTestId("question-notice-retry"))
    expect(localGameRepository.loadActiveGame()?.match?.gameNumber).toBe(2)
    expect(screen.getByTestId("end-match-dialog")).toBeTruthy()
    expect(localGameRepository.loadHistory().filter(({ id }) => id === game.id)).toHaveLength(1)
    expect(next).not.toHaveBeenCalled()
  })

  it("at the game cap, keeps the game in play when the wait for the match result can't be written", () => {
    const game = matchBoard(MAX_GAMES_PER_MATCH)
    localGameRepository.saveActiveGame(game)
    ask()
    const refused = refuse("savePendingMatchEnd")

    fireEvent.press(screen.getByTestId("end-game-winner-0"))
    fireEvent.press(screen.getByTestId("confirm-end-game-button"))
    expect(screen.getByText("quota")).toBeTruthy()
    expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
    expect(localGameRepository.loadHistoryDetail(game.id)).toBeNull()
    refused.mockRestore()
    fireEvent.press(screen.getByTestId("confirm-end-game-button"))
    expect(localGameRepository.loadPendingMatchEnd()).toBe(game.match!.id)
    expect(localGameRepository.loadHistoryDetail(game.id)?.game.status).toBe("finished")
    expect(screen.getByTestId("end-match-dialog")).toBeTruthy()
  })

  it("retries only the replay after a match game's Discard", () => {
    const first = won(matchBoard(), 0)
    const second = boardAfterEnd(first)!
    const played = { ...second, players: second.players.map((p) => ({ ...p, life: 18 })) }
    localGameRepository.saveActiveGame(played)
    ask()
    const refused = refuse("saveActiveGame")

    fireEvent.press(screen.getByTestId("discard-game-button"))
    expect(screen.getByTestId("question-notice-retry")).toBeTruthy()
    refused.mockRestore()
    fireEvent.press(screen.getByTestId("question-notice-retry"))
    const replay = localGameRepository.loadActiveGame()
    expect(replay?.id).not.toBe(played.id)
    expect(replay?.match?.gameNumber).toBe(2)
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(played.id)
    expect(screen.getByTestId("end-match-dialog")).toBeTruthy()
  })
})
