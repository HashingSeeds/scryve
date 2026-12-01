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
