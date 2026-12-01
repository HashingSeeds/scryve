import { translate } from "@/i18n/translate"
import type { GameEndSource } from "@/utils/analytics"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import {
  applyGameCommand,
  canContinueMatch,
  createLocalGame,
  createNextMatchGame,
  createRematch,
  defaultCommandContext,
  hasLocalGameStarted,
  meSeatOf,
  restartMatchGame,
  soleLoserSeat,
  withFirstChooser,
} from "./domain"
import {
  localGameRepository,
  type LocalGameAccountInput,
  type LocalGameRepository,
} from "./localPersistence"
import type { LocalSetup } from "./recentSetups"
import type { RoundClockSetup } from "./roundClock"
import { turnsPassed } from "./turnTab"
import type { LocalGame, LocalGameResult, MatchSeatOutcome } from "./types"

/**
 * why: where a local game stands, decided here once so screens stop re-deriving it.
 * `setup`: nothing played yet, so a new setup may replace it.
 * `playing`: something was recorded (`hasLocalGameStarted`).
 * `betweenMatchGames`: the next game of a match, saved before anything is played on it.
 * `awaitingMatchResult`: a finished match game at the game cap, waiting for End match.
 * `ended`: finished or abandoned, with nothing left to decide.
 */
export type LocalGamePhase =
  "setup" | "playing" | "betweenMatchGames" | "awaitingMatchResult" | "ended"

export function localGamePhase(game: LocalGame): LocalGamePhase {
  const match = game.match?.result ? undefined : game.match
  if (game.status !== "active")
    return match && game.status === "finished" && !canContinueMatch(game)
      ? "awaitingMatchResult"
      : "ended"
  if (hasLocalGameStarted(game)) return "playing"
  return match && match.gameNumber > 1 ? "betweenMatchGames" : "setup"
}

/** why: a board nobody has played on yet; it may still change seats and decks. */
export function isUnplayed(game: LocalGame) {
  const phase = localGamePhase(game)
  return phase === "setup" || phase === "betweenMatchGames"
}

/** why: a match between games has nothing played yet, but a new setup must continue it rather than replace it. */
export function blocksNewGame(game: LocalGame | null | undefined): game is LocalGame {
  if (!game) return false
  const phase = localGamePhase(game)
  return phase === "playing" || phase === "betweenMatchGames"
}

/**
 * why: a change to the board's setup that needs a new board asks to settle first unless nothing has been played
 * on the board it replaces. A finished board shows its game while `waiting`, the board saved to follow it, is the
 * one replaced, so a finished match game still asks for End match; at the game cap there is none and it asks too.
 */
export function settlesFirst(shown: LocalGame, waiting?: LocalGame): boolean {
  const phase = localGamePhase(shown)
  if (phase === "ended")
    return waiting !== undefined && localGamePhase(waiting) === "betweenMatchGames"
  return phase !== "setup"
}

/** why: the board that follows the Finish current game question keeps the Undo offer while a game it settled, or one End match kept, is still held. */
export function keepsDiscardOffer(
  previous: PreviousGame | undefined,
  repository: LocalGameRepository = localGameRepository,
) {
  return previous !== undefined && repository.recentlyDiscarded() !== undefined
}

/** why: a board replaced before play keeps who chooses first, the kept hand, and a round clock already running or paused, where its seats, deck and clock setup still hold them. */
export function withPregameOf(next: LocalGame, from: LocalGame): LocalGame {
  const chooser = from.firstChooserSeat
  const kept = from.account?.mulligans
  const sameHand =
    kept !== undefined &&
    next.account !== undefined &&
    meSeatOf(next) === meSeatOf(from) &&
    next.account.deckVersionId === from.account?.deckVersionId &&
    next.account.deckKey === from.account?.deckKey
  const board = withFirstChooser(
    next,
    chooser !== undefined && chooser < next.players.length ? chooser : undefined,
  )
  const clock =
    from.clock && next.clock && sameClockSetup(from.clock.setup, next.clock.setup)
      ? { clock: from.clock }
      : {}
  return sameHand && board.account
    ? { ...board, ...clock, account: { ...board.account, mulligans: kept } }
    : { ...board, ...clock }
}

/** why: a board replaced before play keeps the Archenemy it rolled while the setup still rolls one, so an unrelated change never rerolls who it is. The new board still records the roll, not the seat. */
function withRolledArchenemy<Setup extends Pick<LocalSetup, "modeSetup" | "players">>(
  setup: Setup,
  from: LocalGame,
): Setup {
  const chosen = setup.modeSetup?.archenemy
  const rolled = from.players.findIndex(({ id }) => id === from.table?.modes?.archenemy?.playerId)
  const stillRolls =
    chosen !== undefined &&
    chosen.seat === undefined &&
    from.modeSetup?.archenemy !== undefined &&
    from.modeSetup.archenemy.seat === undefined
  return stillRolls && rolled >= 0 && rolled < setup.players.length
    ? { ...setup, modeSetup: { ...setup.modeSetup, archenemy: { ...chosen, seat: rolled + 1 } } }
    : setup
}

function sameClockSetup(one: RoundClockSetup, other: RoundClockSetup) {
  return one.mode === "countdown" && other.mode === "countdown"
    ? one.minutes === other.minutes
    : one.mode === other.mode
}

export function isMatchInProgress(game: LocalGame) {
  return game.match !== undefined && localGamePhase(game) !== "setup"
}

export function startsPlay(previous: LocalGame, next: LocalGame) {
  return localGamePhase(previous) !== "playing" && localGamePhase(next) === "playing"
}

/** why: narrower than `playing`: dice, names and seat choices don't count, only a turn or a change to life or the table. It locks the first player and the kept hand. */
export function hasPlayBegun(game: LocalGame): boolean {
  if (turnsPassed(game.turn) > 0) return true
  if (
    game.events.some(({ type }) => type === "life.changed" || type === "commanderDamage.assigned")
  )
    return true
  if (game.players.some((player) => player.life !== (player.startingLife ?? game.startingLife)))
    return true
  const table = game.table
  if (!table) return false
  if (Object.keys(table.designations).length > 0) return true
  return Object.values(table.players).some(
    ({ counters, pokemon }) =>
      Object.values(counters ?? {}).some((value) => value !== 0) ||
      [pokemon?.active, ...(pokemon?.bench ?? [])].some((card) => (card?.damage ?? 0) > 0),
  )
}

/**
 * why: every transition says what became of the game that held the slot, so a caller never
 * has to guess whether it reached history or can still come back.
 * `dropped`: an unplayed board, replaced with nothing recorded.
 * `finished`: written to history.
 * `discarded`: written to history as unfinished, and offered back until the next board's first action.
 * `handedOff`: moved to a connected game, which owns it now.
 */
export type PreviousGame = {
  game: LocalGame
  how: "dropped" | "finished" | "discarded" | "handedOff"
}

export type StartResult = { started: LocalGame; previous?: PreviousGame } | { blockedBy: LocalGame }

/** why: a discarded game is offered back only on the board that replaced it, so any other start ends the offer. `replacesDiscarded` marks a start that is that board: setup's own Discard, or an event match replacing the game. */
export function startGame(
  setup: LocalSetup & { account?: LocalGameAccountInput },
  {
    replacesDiscarded = false,
    pregameFrom,
  }: { replacesDiscarded?: boolean; pregameFrom?: LocalGame } = {},
  repository: LocalGameRepository = localGameRepository,
): StartResult {
  const current = repository.loadActiveGame()
  if (blocksNewGame(current)) return { blockedBy: current }
  const created = createLocalGame(pregameFrom ? withRolledArchenemy(setup, pregameFrom) : setup)
  const started = pregameFrom
    ? withPregameOf(
        setup.modeSetup ? { ...created, modeSetup: setup.modeSetup } : created,
        pregameFrom,
      )
    : created
  // why: saving replaces the slot, so a refused save leaves the board it would have replaced in place, and nothing else changes.
  repository.saveActiveGame(started)
  // why: once the board is saved it has started, so a refused write of what it remembers only reports.
  try {
    if (!replacesDiscarded) repository.forgetDiscarded()
    const { account, ...game } = setup
    if (account) repository.saveMeSeat(account.meSeat)
    repository.rememberSetup({ mode: "local", game })
    // why: a team's shared life and seat count would become every later game's defaults.
    if (!started.variant) repository.saveDefaultsFrom(started)
  } catch (cause) {
    reportCrash(cause instanceof Error ? cause : new Error(String(cause)), ErrorType.HANDLED, {
      fingerprint: ["local-game-start-bookkeeping-failed"],
    })
  }
  return { started, ...(current ? { previous: { game: current, how: "dropped" } } : {}) }
}

/** why: returns the game unchanged when the finish is refused, so callers can tell nothing ended. */
export function finishGame(
  game: LocalGame,
  result: LocalGameResult | undefined,
  { endSource, ownerId }: { endSource?: GameEndSource; ownerId?: string },
  repository: LocalGameRepository = localGameRepository,
): LocalGame {
  const ended = applyGameCommand(
    game,
    { type: "game.finish", result },
    defaultCommandContext(repository.getDeviceId()),
  )
  // why: a retry after a failed later step gets the finished game back unchanged, and archiving it again would requeue its publish.
  if (ended === game || ended.status === "active") return ended
  // why: ending closes the first-player offer like any board action, so the finished board never shows the picker.
  const settled: LocalGame = ended.firstPlayerOffered
    ? ended
    : { ...ended, firstPlayerOffered: true }
  // why: the board that follows a finish is a new game, which never offers back one discarded before. It goes first, while a game cut short in its restore is still on the board.
  repository.forgetDiscarded()
  repository.archiveGame(settled, endSource, ownerId)
  return settled
}

/** why: the board that follows a finished game: the next match game, or a rematch. At a match's game cap there is none, and the board waits for the match result. */
export function boardAfterEnd(ended: LocalGame): LocalGame | undefined {
  if (!ended.match || ended.match.result) return createRematch(ended)
  return canContinueMatch(ended) ? createNextMatchGame(ended) : undefined
}

export function discardActiveGame(
  endSource: GameEndSource,
  repository: LocalGameRepository = localGameRepository,
): PreviousGame | undefined {
  const game = repository.loadActiveGame()
  repository.discardActiveGame(endSource)
  if (!game) return undefined
  return { game, how: repository.recentlyDiscarded()?.id === game.id ? "discarded" : "dropped" }
}

/**
 * why: Discard in a match replays the same game number. The discarded game leaves the slot
 * before its replacement saves, so a refused save never leaves it there looking restored.
 */
export function discardMatchGame(
  game: LocalGame,
  endSource: GameEndSource,
  repository: LocalGameRepository = localGameRepository,
) {
  repository.discardGame(game, endSource)
  if (repository.loadActiveGame()?.id === game.id) repository.clearActiveGame()
  return restartMatchGame(game)
}

/**
 * why: what a new game, lobby, or event match has to settle before it takes over.
 * `game`: a board in play, settled by Finish or Discard.
 * `match`: a match between games or waiting for its result, settled by End match. `game` is its latest finished game.
 */
export type UnsettledGame = { kind: "game" | "match"; game: LocalGame }

/** why: a board's question settles only the game it shows, or that game's match; anything else in storage is another tab's. */
export function belongsTo(current: UnsettledGame, board: LocalGame) {
  return current.kind === "game"
    ? current.game.id === board.id
    : current.game.match !== undefined && board.match?.id === current.game.match.id
}

/**
 * why: a settled match game's next board (its next game, or a Discard's replay) is written as its own step,
 * since that write can fail after the game is filed, and a retry writes only it.
 */
export type Settlement = { previous: PreviousGame; successor?: LocalGame }

/** why: what the question settled: a game (finished or set aside) or a match ended with its result. */
export type Settled = ({ kind: "game" } & Settlement) | { kind: "match"; matchId: string }

/**
 * why: once the question has settled a game it can't go back, so the board lands where that settle leaves it,
 * whatever follows: a Finish's finished game and summary with its next board waiting, the board a Discard
 * leaves (its Undo held), or an ended match's result. `waiting` is the board saved to follow a finished one.
 */
export type Landing = {
  game: LocalGame
  waiting?: LocalGame
  summary?: { expanded: boolean }
  /** why: the question writes the settlement's successor itself, so the board saves only a waiting board it doesn't. */
  savedByQuestion?: true
}

export function landingAfter(
  settled: Settled,
  repository: LocalGameRepository = localGameRepository,
): Landing | undefined {
  if (settled.kind === "match") {
    const latest = repository.latestMatchGame(settled.matchId)
    const last = latest && repository.loadHistoryDetail(latest.id)?.game
    return last && { game: last, waiting: boardAfterEnd(last), summary: { expanded: true } }
  }
  const { previous, successor } = settled
  const byQuestion = successor ? { savedByQuestion: true as const } : {}
  if (previous.how !== "finished") {
    const after = successor ?? boardAfterEnd(previous.game)
    return after && { game: after, ...byQuestion }
  }
  const finished = repository.loadHistoryDetail(previous.game.id)?.game
  return (
    finished && {
      game: finished,
      // why: a single game's settle files no rematch, so the finished board waits with the one its own Finish would; at a match's game cap there is none.
      waiting: successor ?? (finished.match ? undefined : boardAfterEnd(finished)),
      summary: { expanded: false },
      ...byQuestion,
    }
  )
}

export function unsettledGame(
  repository: LocalGameRepository = localGameRepository,
): UnsettledGame | undefined {
  const active = repository.loadActiveGame()
  const phase = active ? localGamePhase(active) : undefined
  if (active && phase === "playing") return { kind: "game", game: active }
  const matchId =
    phase === "betweenMatchGames" ? active?.match?.id : repository.loadPendingMatchEnd()
  const latest = matchId ? repository.latestMatchGame(matchId) : undefined
  const ended = latest && repository.loadHistoryDetail(latest.id)?.game
  return ended ? { kind: "match", game: ended } : undefined
}

/**
 * why: settles the game the question showed, so a board that changed underneath it is refused rather than ended blind.
 * Finish records `result`; no result discards. A match game leaves its match as End does: its next board (the next
 * game, or a Discard's replay) is returned as the `successor` for the caller to save. At the game cap the wait for the
 * match result is written before the game is filed, so a refused write leaves the game in play, never filed with
 * nothing waiting for its match.
 */
export function settleGame(
  gameId: string | undefined,
  result: LocalGameResult | undefined,
  { endSource = "new_game_prompt", ownerId }: { endSource?: GameEndSource; ownerId?: string },
  repository: LocalGameRepository = localGameRepository,
): Settlement {
  const current = repository.loadActiveGame()
  if (!current || current.id !== gameId || localGamePhase(current) !== "playing")
    throw new Error(translate("play:newGame.gameChanged"))
  if (!result && !current.match) {
    const previous = discardActiveGame(endSource, repository)
    return { previous: previous ?? { game: current, how: "dropped" } }
  }
  if (!result) {
    const replay = discardMatchGame(current, endSource, repository)
    const how = repository.recentlyDiscarded()?.id === current.id ? "discarded" : "dropped"
    return { previous: { game: current, how }, successor: replay }
  }
  const capped =
    current.match !== undefined &&
    !boardAfterEnd(
      applyGameCommand(
        current,
        { type: "game.finish", result },
        defaultCommandContext(repository.getDeviceId()),
      ),
    )
  if (capped) repository.savePendingMatchEnd(current.match?.id)
  const ended = finishGame(current, result, { endSource, ownerId }, repository)
  if (ended.status === "active") {
    if (capped) repository.savePendingMatchEnd(undefined)
    throw new Error(translate("board:endGame.failed"))
  }
  const previous: PreviousGame = { game: current, how: "finished" }
  const next = ended.match ? boardAfterEnd(ended) : undefined
  return next ? { previous, successor: next } : { previous }
}

/** why: the question ends the match it showed, so a board that changed underneath it (a game started in another tab) is refused rather than cleared. */
export function settleMatch(
  shown: LocalGame,
  outcomes: MatchSeatOutcome[],
  repository: LocalGameRepository = localGameRepository,
): PreviousGame | undefined {
  const current = unsettledGame(repository)
  if (current?.kind !== "match" || current.game.id !== shown.id || !shown.match)
    throw new Error(translate("play:newGame.gameChanged"))
  const active = repository.loadActiveGame() ?? undefined
  return endMatch(active, shown.match.id, outcomes, { rematch: false }, repository).previous
}

/**
 * why: ending a match from the board offers a new match of the same shape, with the last
 * game's loser choosing first, and `last` is the finished game the board shows meanwhile.
 * From setup the between-games board is dropped.
 */
export function endMatch(
  current: LocalGame | undefined,
  matchId: string,
  outcomes: MatchSeatOutcome[],
  { rematch }: { rematch: boolean },
  repository: LocalGameRepository = localGameRepository,
) {
  // why: setup retrying after the board failed to clear finds the result saved, and clears the board as before; the board's own End match never ends one match twice.
  const saved = rematch ? undefined : repository.latestMatchGame(matchId)
  const ended =
    repository.finishMatch(matchId, outcomes) ?? (saved?.match?.result ? saved : undefined)
  if (!ended) throw new Error(translate("board:matchEnd.noFinishedGame"))
  // why: a game discarded mid-match must not come back into a match whose result is recorded. The board's End match ends the offer like any board action; from setup the next board keeps it, as the game alone.
  if (rematch) repository.forgetDiscarded()
  else repository.detachDiscarded(matchId)
  const onBoard = current?.match?.id === matchId ? current : undefined
  if (!rematch) {
    if (!onBoard) return { ended }
    repository.clearActiveGame()
    return { ended, previous: { game: onBoard, how: "dropped" } satisfies PreviousGame }
  }
  const last = repository.loadHistoryDetail(ended.id)?.game
  const from = onBoard ?? last
  return {
    ended,
    last,
    next: from && withFirstChooser(createRematch(from), last ? soleLoserSeat(last) : undefined),
  }
}

export function leaveMatch(game: LocalGame): LocalGame {
  if (isMatchInProgress(game)) throw new Error("A match in progress ends with End match.")
  const { match: _match, ...board } = game
  return board
}

/** why: a published game is owned by the server, so the local copy goes. */
export function handOffActiveGame(
  repository: LocalGameRepository = localGameRepository,
): PreviousGame | undefined {
  const game = repository.loadActiveGame()
  repository.clearActiveGame()
  return game ? { game, how: "handedOff" } : undefined
}
