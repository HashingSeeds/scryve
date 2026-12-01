import * as analytics from "@/utils/analytics"

import { applyGameCommand, asDeviceId, createLocalGame, defaultCommandContext } from "./domain"
import { LocalGameRepository } from "./localPersistence"
import {
  blocksNewGame,
  boardAfterEnd,
  discardActiveGame,
  discardMatchGame,
  endMatch,
  finishGame,
  handOffActiveGame,
  isMatchInProgress,
  localGamePhase,
  settleGame,
  settleMatch,
  startGame,
  unsettledGame,
  writeSuccessor,
} from "./localSession"
import type { LocalGame, LocalGameResult, MatchSeatOutcome } from "./types"
import { MemoryStorage } from "../../../test/support/memoryStorage"

/** why: the Finish current game question settles, then writes what follows as its own step. */
function settleAndFollow(
  gameId: string,
  result: LocalGameResult | undefined,
  repository: LocalGameRepository,
) {
  const settlement = settleGame(gameId, result, {}, repository)
  if (settlement.successor) writeSuccessor(settlement.successor, repository)
  return settlement.previous
}

const players = [
  { name: "Ada", color: "#000" },
  { name: "Grace", color: "#111" },
]
const board = (match?: { bestOf: 3 }) =>
  createLocalGame({ players, startingLife: 20, ...(match ? { match } : {}) })
const played = (game: LocalGame) =>
  applyGameCommand(
    game,
    { type: "life.change", playerId: game.players[0].id, delta: -1 },
    defaultCommandContext(asDeviceId("device")),
  )
const atGame = (game: LocalGame, gameNumber: number): LocalGame =>
  game.match ? { ...game, match: { ...game.match, gameNumber } } : game
const adaWins = (game: LocalGame) => ({
  kind: "win" as const,
  winnerPlayerIds: [game.players[0].id],
})

function setup() {
  return new LocalGameRepository(new MemoryStorage())
}

describe("localGamePhase", () => {
  const repository = setup()
  const ended = (game: LocalGame) => finishGame(game, adaWins(game), {}, repository)
  it.each([
    ["an untouched board", board(), "setup", false, false],
    ["the first game of a match before play", board({ bestOf: 3 }), "setup", false, false],
    ["a board with a life change", played(board()), "playing", true, false],
    ["a match game in play", played(board({ bestOf: 3 })), "playing", true, true],
    [
      "the next match game before play",
      atGame(board({ bestOf: 3 }), 2),
      "betweenMatchGames",
      true,
      true,
    ],
    ["a finished game", ended(played(board())), "ended", false, false],
    [
      "a finished match game with games left",
      ended(played(board({ bestOf: 3 }))),
      "ended",
      false,
      true,
    ],
    [
      "an abandoned match game",
      applyGameCommand(
        played(board({ bestOf: 3 })),
        { type: "game.abandon" },
        defaultCommandContext(asDeviceId("device")),
      ),
      "ended",
      false,
      true,
    ],
    [
      "a finished match game at the cap",
      ended(atGame(played(board({ bestOf: 3 })), 10)),
      "awaitingMatchResult",
      false,
      true,
    ],
  ] as const)("%s is %s", (_, game, phase, blocks, inMatch) => {
    expect(localGamePhase(game)).toBe(phase)
    expect(blocksNewGame(game)).toBe(blocks)
    expect(isMatchInProgress(game)).toBe(inMatch)
  })
})

describe("transitions", () => {
  it("keeps a started board when a write after it is refused", () => {
    const repository = setup()
    jest.spyOn(repository, "saveMeSeat").mockImplementation(() => {
      throw new Error("quota")
    })
    const result = startGame(
      { players, startingLife: 20, account: { ownerId: "owner", meSeat: 0 } },
      {},
      repository,
    )
    expect("started" in result && repository.loadActiveGame()?.id).toBe(
      "started" in result && result.started.id,
    )
  })

  it("starts over an unplayed board and refuses one in play", () => {
    const repository = setup()
    const fresh = board()
    repository.saveActiveGame(fresh)
    const first = startGame({ players, startingLife: 40 }, {}, repository)
    expect(first).toMatchObject({ previous: { game: { id: fresh.id }, how: "dropped" } })
    if (!("started" in first)) throw new Error("expected a start")
    expect(repository.loadActiveGame()?.id).toBe(first.started.id)

    repository.saveActiveGame(played(first.started))
    const second = startGame({ players, startingLife: 40 }, {}, repository)
    expect(second).toMatchObject({ blockedBy: { id: first.started.id } })
  })

  it("follows End with a rematch, the next match game, or a wait for the match result", () => {
    const repository = setup()
    const finished = (game: LocalGame) => finishGame(game, adaWins(game), {}, repository)
    expect(boardAfterEnd(finished(played(board())))?.match).toBeUndefined()
    expect(boardAfterEnd(finished(played(board({ bestOf: 3 }))))?.match?.gameNumber).toBe(2)
    expect(boardAfterEnd(finished(atGame(played(board({ bestOf: 3 })), 10)))).toBeUndefined()
    expect(repository.loadHistory()).toHaveLength(3)
  })

  it("archives a finished game once, even when End is retried", () => {
    const repository = setup()
    const game = played(board({ bestOf: 3 }))
    const archive = jest.spyOn(repository, "archiveGame")
    const ended = finishGame(game, adaWins(game), {}, repository)
    expect(finishGame(ended, adaWins(game), {}, repository)).toBe(ended)
    expect(archive).toHaveBeenCalledTimes(1)
    expect(ended.firstPlayerOffered).toBe(true)
    expect(repository.loadHistoryDetail(ended.id)?.game.firstPlayerOffered).toBe(true)
  })

  it("files a started game as discarded and drops an unplayed one", () => {
    const repository = setup()
    const started = played(board())
    repository.saveActiveGame(started)
    expect(discardActiveGame("game_menu", repository)?.how).toBe("discarded")
    expect(repository.recentlyDiscarded()?.id).toBe(started.id)
    expect(repository.loadActiveGame()).toBeNull()

    repository.saveActiveGame(board())
    expect(discardActiveGame("game_menu", repository)?.how).toBe("dropped")
    expect(discardActiveGame("game_menu", repository)).toBeUndefined()
    expect(repository.loadHistory()).toMatchObject([{ id: started.id, status: "abandoned" }])
  })

  it("ends the Undo offer when a later board finishes or its match ends", () => {
    const repository = setup()
    const discardPlayed = () => {
      repository.saveActiveGame(played(board()))
      discardActiveGame("game_menu", repository)
      expect(repository.recentlyDiscarded()).toBeDefined()
    }
    discardPlayed()
    finishGame(board(), adaWins(board()), {}, repository)
    expect(repository.recentlyDiscarded()).toBeUndefined()

    const first = finishGame(played(board({ bestOf: 3 })), adaWins(board()), {}, repository)
    const next = boardAfterEnd(first)!
    discardPlayed()
    endMatch(next, first.match!.id, ["win", "loss"], { rematch: true }, repository)
    expect(repository.recentlyDiscarded()).toBeUndefined()
  })

  it("clears a discarded match game from the slot, so a refused replacement save still reports it", () => {
    const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const repository = setup()
    const game = played(board({ bestOf: 3 }))
    repository.saveActiveGame(game)
    discardMatchGame(game, "game_menu", repository)

    expect(repository.loadActiveGame()).toBeNull()
    repository.forgetDiscarded()
    expect(capture).toHaveBeenCalledWith(
      "game_abandoned",
      expect.objectContaining({ id: game.id }),
      "local",
      "game_menu",
    )
    capture.mockRestore()
  })

  it("replays a discarded match game and keeps it out of the match result", () => {
    const repository = setup()
    const first = finishGame(played(board({ bestOf: 3 })), adaWins(board()), {}, repository)
    const second = played(boardAfterEnd(first)!)
    repository.saveActiveGame(second)
    expect(discardMatchGame(second, "game_menu", repository).match?.gameNumber).toBe(2)
    expect(repository.loadHistory().map(({ status }) => status)).toEqual(["abandoned", "finished"])
    expect(repository.latestMatchGame(first.match!.id)?.id).toBe(first.id)
  })

  it("settles the game the question showed, and refuses one that changed underneath it", () => {
    const repository = setup()
    const game = played(board())
    repository.saveActiveGame(game)
    expect(() => settleGame("other", adaWins(game), {}, repository)).toThrow()
    expect(settleGame(game.id, adaWins(game), {}, repository).previous.how).toBe("finished")
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadHistory()[0]).toMatchObject({ id: game.id, status: "finished" })
  })

  it("asks about a game in play or a match without its result, never an unplayed board", () => {
    const repository = setup()
    expect(unsettledGame(repository)).toBeUndefined()
    repository.saveActiveGame(board())
    expect(unsettledGame(repository)).toBeUndefined()
    const game = played(board({ bestOf: 3 }))
    repository.saveActiveGame(game)
    expect(unsettledGame(repository)).toMatchObject({ kind: "game", game: { id: game.id } })

    settleAndFollow(game.id, adaWins(game), repository)
    expect(repository.loadActiveGame()?.match?.gameNumber).toBe(2)
    expect(unsettledGame(repository)).toMatchObject({ kind: "match", game: { id: game.id } })
    endMatch(
      repository.loadActiveGame()!,
      game.match!.id,
      ["win", "loss"],
      { rematch: false },
      repository,
    )
    expect(unsettledGame(repository)).toBeUndefined()
  })

  it("leaves a match finished at its game cap waiting for End match, even with the board gone", () => {
    const repository = setup()
    const last = atGame(played(board({ bestOf: 3 })), 10)
    repository.saveActiveGame(last)
    settleAndFollow(last.id, adaWins(last), repository)
    expect(repository.loadActiveGame()).toBeNull()
    expect(unsettledGame(repository)).toMatchObject({ kind: "match", game: { id: last.id } })

    repository.saveActiveGame(board())
    expect(unsettledGame(repository)?.kind).toBe("match")
  })

  it("refuses to end a match when another game took the board while the question was open", () => {
    const repository = setup()
    const first = finishGame(played(board({ bestOf: 3 })), adaWins(board()), {}, repository)
    repository.saveActiveGame(boardAfterEnd(first)!)
    const shown = unsettledGame(repository)!.game
    const elsewhere = played(board())
    repository.saveActiveGame(elsewhere)

    expect(() => settleMatch(shown, ["win", "loss"], repository)).toThrow()
    expect(repository.loadActiveGame()?.id).toBe(elsewhere.id)
    expect(repository.latestMatchGame(first.match!.id)?.match?.result).toBeUndefined()
  })

  it("keeps a match game's Undo through End match, as a game on its own", () => {
    const repository = setup()
    const first = finishGame(played(board({ bestOf: 3 })), adaWins(board()), {}, repository)
    const second = played(boardAfterEnd(first)!)
    repository.saveActiveGame(second)
    settleAndFollow(second.id, undefined, repository)
    settleMatch(unsettledGame(repository)!.game, ["win", "loss"], repository)

    expect(repository.recentlyDiscarded()).toMatchObject({ id: second.id })
    expect(repository.recentlyDiscarded()?.match).toBeUndefined()
    startGame({ players, startingLife: 20 }, { replacesDiscarded: true }, repository)
    expect(repository.restoreDiscarded()?.match).toBeUndefined()
  })

  it("replays a match game discarded from the question, keeping it for Undo", () => {
    const repository = setup()
    const first = finishGame(played(board({ bestOf: 3 })), adaWins(board()), {}, repository)
    const second = played(boardAfterEnd(first)!)
    repository.saveActiveGame(second)
    expect(settleAndFollow(second.id, undefined, repository).how).toBe("discarded")
    expect(repository.loadActiveGame()?.match?.gameNumber).toBe(2)
    expect(repository.recentlyDiscarded()?.id).toBe(second.id)
    expect(unsettledGame(repository)).toMatchObject({ kind: "match", game: { id: first.id } })
  })

  it("ends a match with a new one from the board, and clears the board from setup", () => {
    const outcomes: MatchSeatOutcome[] = ["win", "loss"]
    function atGameTwo() {
      const repository = setup()
      const first = played(board({ bestOf: 3 }))
      const next = boardAfterEnd(finishGame(first, adaWins(first), {}, repository))
      if (!next?.match) throw new Error("expected game two")
      repository.saveActiveGame(next)
      return { repository, next, matchId: next.match.id }
    }

    const onBoard = atGameTwo()
    const fromBoard = endMatch(
      onBoard.next,
      onBoard.matchId,
      outcomes,
      { rematch: true },
      onBoard.repository,
    )
    expect(fromBoard.ended.match?.result).toEqual({ outcomes })
    expect(fromBoard.last).toMatchObject({ status: "finished", match: { result: { outcomes } } })
    expect(fromBoard.next?.match).toMatchObject({ gameNumber: 1 })
    expect(fromBoard.next?.match?.id).not.toBe(onBoard.matchId)

    const onSetup = atGameTwo()
    const fromSetup = endMatch(
      onSetup.next,
      onSetup.matchId,
      outcomes,
      { rematch: false },
      onSetup.repository,
    )
    expect(fromSetup).toMatchObject({ previous: { how: "dropped" } })
    expect(onSetup.repository.loadActiveGame()).toBeNull()

    const retried = atGameTwo()
    const set = MemoryStorage.prototype.set
    const failDetail = jest.spyOn(MemoryStorage.prototype, "set").mockImplementation(function (
      this: MemoryStorage,
      key,
      value,
    ) {
      if (key.startsWith("count.local.history.detail.")) throw new Error("disk full")
      set.call(this, key, value)
    })
    expect(() =>
      endMatch(retried.next, retried.matchId, outcomes, { rematch: false }, retried.repository),
    ).toThrow("disk full")
    failDetail.mockRestore()
    expect(retried.repository.latestMatchGame(retried.matchId)?.match?.result).toBeUndefined()
    const changed: MatchSeatOutcome[] = ["loss", "win"]
    endMatch(retried.next, retried.matchId, changed, { rematch: false }, retried.repository)
    expect(retried.repository.loadActiveGame()).toBeNull()
    const last = retried.repository.latestMatchGame(retried.matchId)
    expect(last?.match?.result).toEqual({ outcomes: changed })
    expect(retried.repository.loadHistoryDetail(last!.id)?.game.match?.result).toEqual({
      outcomes: changed,
    })
    expect(() =>
      endMatch(retried.next, retried.matchId, outcomes, { rematch: true }, retried.repository),
    ).toThrow()

    const unclear = atGameTwo()
    unclear.repository.saveActiveGame(unclear.next)
    const failClear = jest
      .spyOn(unclear.repository, "clearActiveGame")
      .mockImplementationOnce(() => {
        throw new Error("disk full")
      })
    expect(() =>
      endMatch(unclear.next, unclear.matchId, outcomes, { rematch: false }, unclear.repository),
    ).toThrow("disk full")
    failClear.mockRestore()
    endMatch(unclear.next, unclear.matchId, outcomes, { rematch: false }, unclear.repository)
    expect(unclear.repository.loadActiveGame()).toBeNull()
  })

  it("hands the slot's game off and clears it", () => {
    const repository = setup()
    const game = played(board())
    repository.saveActiveGame(game)
    expect(handOffActiveGame(repository)).toMatchObject({ game: { id: game.id }, how: "handedOff" })
    expect(repository.loadActiveGame()).toBeNull()
  })
})
