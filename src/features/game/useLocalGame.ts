import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Alert, Platform } from "react-native"
import * as Haptics from "expo-haptics"

import { translate } from "@/i18n/translate"
import { captureGame, type GameEndSource } from "@/utils/analytics"
import { ErrorType, reportCrash } from "@/utils/crashReporting"
import { useReducedMotion } from "@/utils/useReducedMotion"

import {
  applyGameCommand,
  applyLocalTableAction,
  createClientId,
  defaultCommandContext,
  localTableRules,
  newMatch,
  startTurnOnChange,
  withAccountDeck,
  withFirstTurn,
} from "./domain"
import {
  localGameRepository,
  type LocalGameAccountInput,
  type LocalGameRepository,
} from "./localPersistence"
import {
  boardAfterEnd,
  discardActiveGame,
  discardMatchGame,
  endMatch,
  finishGame,
  hasPlayBegun,
  isUnplayed,
  leaveMatch,
  startGame,
  startsPlay,
  type Landing,
} from "./localSession"
import { newestLogUndo, rollBack, rollbackFloor, undoLogStep } from "./logUndo"
import type { PlayerGridLayoutVariant, SeatOrder } from "./playerLayouts"
import type { LocalSetup } from "./recentSetups"
import { withRoundClockAfter, type RoundClock } from "./roundClock"
import { createTableActions, type TableRuntime } from "./tableRuntime"
import type {
  CommanderSlot,
  GameCommand,
  LifeDelta,
  LocalGame,
  LocalGameResult,
  MatchSeatOutcome,
  PlayerId,
} from "./types"
import { canSetMatchBestOf, type MatchBestOf } from "../../../convex/lib/matchResults"
import { EMPTY_TABLE } from "../../../convex/lib/table"

/**
 * why: `storedGame` is the game as the route last read it from storage. The route rereads on
 * focus, so a board left open under setup adopts renames and ended games instead of saving
 * its older copy over them. A new read wins because the board saves before it updates. The
 * exception is a board storage refused: a read of the same game no newer than the board is
 * its own last good save, so the board keeps its unsaved state. A finished game also stays
 * through any read of the board saved to follow it, until the player picks that board. Once its
 * summary is put away, a read after the player returns to the board moves on, as setup's Continue
 * match does; a read from the app coming back to the foreground never does. `returns` counts the
 * player's returns to the board; without it every read is one. Each read is a new object, so
 * callers must keep it stable between reads. `ownerId` is the signed-in account, so a finished
 * game is filed under it for upload.
 */
export function useLocalGame(
  storedGame: LocalGame,
  repository: LocalGameRepository = localGameRepository,
  ownerId?: string,
  { summaryOpen = true, returns }: { summaryOpen?: boolean; returns?: number } = {},
) {
  const [game, setGame] = useState(storedGame)
  const [readGame, setReadGame] = useState(storedGame)
  const [unsavedGameId, setUnsavedGameId] = useState<string>()
  const [waiting, setWaiting] = useState<LocalGame>()
  const [heldSince, setHeldSince] = useState(returns)
  const waitingNow = useRef(waiting)
  waitingNow.current = waiting
  const returnsNow = useRef(returns)
  returnsNow.current = returns
  if (storedGame !== readGame) {
    setReadGame(storedGame)
    const staleRead = storedGame.id === unsavedGameId && storedGame.updatedAt <= game.updatedAt
    const movesOn = !summaryOpen && (returns === undefined || returns !== heldSince)
    if (!movesOn && storedGame.id === waiting?.id) setWaiting(storedGame)
    else if (!staleRead) {
      setGame(storedGame)
      setWaiting(undefined)
    }
  }
  const reduceMotion = useReducedMotion()
  const deviceId = useMemo(() => repository.getDeviceId(), [repository])
  const context = useMemo(() => defaultCommandContext(deviceId), [deviceId])
  const gameRef = useRef(game)
  gameRef.current = game
  const discardedId = useRef<string>(undefined)
  const saveFailureShown = useRef(false)

  // why: a full web storage quota (SCRYVE-23) throws on every save, which dropped each tap. Ending a game still throws so the end dialog reports the history write.
  const unsaved = useRef<string>(undefined)
  const landedHeld = useRef<LocalGame>(undefined)
  const save = useCallback(
    (next: LocalGame) => {
      try {
        repository.saveActiveGame(next)
        saveFailureShown.current = false
        unsaved.current = undefined
        setUnsavedGameId(undefined)
      } catch (cause) {
        unsaved.current = next.id
        setUnsavedGameId(next.id)
        if (saveFailureShown.current) return
        saveFailureShown.current = true
        reportCrash(cause instanceof Error ? cause : new Error(String(cause)), ErrorType.HANDLED, {
          fingerprint: ["local-game-save-failed"],
        })
        showSaveFailure()
      }
    },
    [repository],
  )

  const dispatch = useCallback(
    (command: GameCommand, endSource?: GameEndSource): LocalGame => {
      const changed = applyGameCommand(gameRef.current, command, context)
      if (changed === gameRef.current) return changed
      const applied =
        command.type === "life.change" || command.type === "commanderDamage.assign"
          ? startTurnOnChange(changed, Date.now())
          : changed
      const next = withFirstPlayerSettled(applied)
      if (next.status === "active") {
        save(next)
        if (startsPlay(gameRef.current, next))
          captureGame("game_started", { ...next, playerCount: next.players.length }, "local")
      } else repository.archiveGame(next, endSource, ownerId)
      gameRef.current = next
      setGame(next)
      return next
    },
    [context, ownerId, repository, save],
  )

  const assignCommanderDamage = useCallback(
    (fromPlayerId: PlayerId, toPlayerId: PlayerId, delta: number, commander?: CommanderSlot) => {
      const previous = gameRef.current
      const next = dispatch({
        type: "commanderDamage.assign",
        fromPlayerId,
        toPlayerId,
        commander,
        delta,
      })
      if (next === previous) return
      if (reduceMotion === false && repository.hapticsEnabled()) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined)
      }
    },
    [dispatch, reduceMotion, repository],
  )

  // why: a finished game shown on the board is in history, and saving it would put it back in the slot over the board waiting to follow it.
  const changeBoard = useCallback(
    (board: { layout?: PlayerGridLayoutVariant; seatOrder?: SeatOrder }) => {
      const current = gameRef.current
      if (current.status !== "active") return
      const next = { ...current, ...board, updatedAt: Date.now() }
      save(next)
      gameRef.current = next
      setGame(next)
    },
    [save],
  )
  const changeLayout = useCallback(
    (layout: PlayerGridLayoutVariant) => {
      if (gameRef.current.layout !== layout) changeBoard({ layout })
    },
    [changeBoard],
  )
  const changeMatch = useCallback(
    (bestOf: MatchBestOf | undefined) => {
      const current = gameRef.current
      if (current.status !== "active" || current.match?.result) return
      if (!canSetMatchBestOf(bestOf, current.match)) return
      if (current.match?.bestOf === bestOf) return
      const now = Date.now()
      const { match: existing, ...rest } = current
      const next: LocalGame = {
        ...rest,
        ...(bestOf !== undefined
          ? {
              match: existing
                ? { ...existing, bestOf }
                : newMatch(bestOf, current.players.length, now),
            }
          : {}),
        updatedAt: now,
      }
      save(next)
      gameRef.current = next
      setGame(next)
    },
    [save],
  )
  // why: the seat panel edits one seat on the board, through the same save setup uses, and returns its error to show beside the field.
  const updatePlayer = useCallback(
    (playerId: PlayerId, change: { name: string } | { color: string } | { partners: boolean }) => {
      const current = gameRef.current
      if (current.status !== "active") return undefined
      const unsavedFreshBoard = repository.loadActiveGame()?.id !== current.id
      if (unsavedFreshBoard) save(current)
      try {
        repository.updateActivePlayers(
          current.id,
          current.players.map(({ id, name, color, shape }) =>
            id === playerId ? { name, color, shape, ...change } : { name, color, shape },
          ),
        )
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause)
      }
      const next = repository.loadActiveGame()
      if (!next) return undefined
      gameRef.current = next
      setGame(next)
      return undefined
    },
    [repository, save],
  )
  const changeSeatOrder = useCallback(
    (seatOrder: SeatOrder) => changeBoard({ seatOrder }),
    [changeBoard],
  )

  // why: a round clock runs before the first tap, so an unsaved timed board would restart its clock when the route rebuilds it.
  const timedBoardId = game.clock && game.status === "active" ? game.id : undefined
  useEffect(() => {
    if (timedBoardId) save(gameRef.current)
  }, [save, timedBoardId])

  const [discarded, setDiscarded] = useState<LocalGame>()
  const endDiscardOffer = useCallback(() => {
    setDiscarded(undefined)
    repository.forgetDiscarded()
  }, [repository])

  // why: clock changes are rare taps, so saving each one stays off the per-tick path.
  const changeClock = useCallback(
    (update: (clock: RoundClock) => RoundClock | undefined) => {
      const current = gameRef.current
      if (current.status !== "active" || !current.clock) return
      const { clock: _previous, ...rest } = current
      const clock = update(current.clock)
      const next: LocalGame = { ...rest, ...(clock ? { clock } : {}), updatedAt: Date.now() }
      save(next)
      gameRef.current = next
      setGame(next)
      endDiscardOffer()
    },
    [endDiscardOffer, save],
  )

  const changeLife = useCallback(
    (playerId: PlayerId, delta: LifeDelta) => {
      if (gameRef.current.status !== "active") return
      dispatch({ type: "life.change", playerId, delta })
      if (reduceMotion === false && repository.hapticsEnabled()) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
      }
    },
    [dispatch, reduceMotion, repository],
  )

  const tableActions = useMemo(
    () =>
      createTableActions(
        () => {
          const current = gameRef.current
          if (current.status !== "active") return null
          const table = current.table ?? EMPTY_TABLE
          return {
            table: {
              ...table,
              ...(current.turn ? { turn: current.turn } : {}),
              ...(current.turnGroups ? { turnGroups: current.turnGroups } : {}),
            },
            rules: localTableRules(current),
            playerIds: current.players.map(({ id }) => id),
            lifeOf: (playerId) => current.players.find(({ id }) => id === playerId)?.life,
            canAct: () => true,
          }
        },
        (action, operationId) => {
          const previous = gameRef.current
          const applied = applyLocalTableAction(previous, action, { operationId, now: Date.now() })
          if (applied === previous) return false
          const next = withFirstPlayerSettled(withRoundClockAfter(applied, action, operationId))
          save(next)
          if (startsPlay(previous, next))
            captureGame("game_started", { ...next, playerCount: next.players.length }, "local")
          gameRef.current = next
          setGame(next)
          return true
        },
      ),
    [save],
  )

  const replaceBoard = useCallback(
    (next: LocalGame) => {
      save(next)
      gameRef.current = next
      setGame(next)
      return next
    },
    [save],
  )

  // why: a board started or settled from the board itself replaces what it shows, as the next game does, without going through setup.
  const adopt = useCallback((next: LocalGame) => {
    setWaiting(undefined)
    gameRef.current = next
    setGame(next)
  }, [])

  const startBoard = useCallback(
    (
      setup: LocalSetup & { account?: LocalGameAccountInput },
      options?: { replacesDiscarded?: boolean; pregameFrom?: LocalGame },
    ) => {
      const result = startGame(setup, options, repository)
      if ("started" in result) adopt(result.started)
      return result
    },
    [adopt, repository],
  )

  // why: the Finish current game question reads storage, so before anything carries on, the board it shows, or the one waiting to follow a finished game, retries a save storage refused, and nothing carries on until it lands.
  const persist = useCallback(() => {
    const held = [gameRef.current, waitingNow.current].find(
      (board) => board?.status === "active" && board.id === unsaved.current,
    )
    if (!held) return true
    // why: another tab may have put its own game in the slot since the refusal, and a retry must never write over it.
    const stored = repository.loadActiveGame()
    if (held === landedHeld.current && stored?.id === held.id) {
      unsaved.current = undefined
      return true
    }
    if (stored && stored.id !== held.id) {
      alertPlayer(translate("play:newGame.gameChanged"))
      return false
    }
    // why: save speaks up only once per streak of refusals; this change was the player's own ask, so it always says the change didn't apply, in place of the general warning.
    saveFailureShown.current = true
    save(held)
    if (unsaved.current !== held.id) return true
    showSaveFailure("board:gameSheet.notApplied")
    return false
  }, [repository, save])

  const markFirstPlayerUsed = useCallback(() => {
    const current = gameRef.current
    if (!current.firstPlayerOffered) replaceBoard({ ...current, firstPlayerOffered: true })
  }, [replaceBoard])

  const keepHand = useCallback(
    (mulligans: number) => {
      const current = gameRef.current
      const account = current.account
      if (
        current.status !== "active" ||
        !account?.freeMulligans ||
        account.mulligans !== undefined ||
        hasPlayBegun(current)
      )
        return
      replaceBoard({ ...current, account: { ...account, mulligans } })
    },
    [replaceBoard],
  )

  const setFirstPlayer = useCallback(
    (playerId: PlayerId | undefined) => {
      const current = gameRef.current
      if (
        current.status !== "active" ||
        hasPlayBegun(current) ||
        current.firstPlayerId === playerId ||
        (playerId !== undefined && !current.players.some(({ id }) => id === playerId))
      )
        return
      const { firstPlayerId: _previous, ...board } = current
      replaceBoard(
        withFirstTurn(
          playerId === undefined ? board : { ...board, firstPlayerId: playerId },
          playerId,
          {
            operationId: createClientId("operation"),
            now: Date.now(),
          },
        ),
      )
    },
    [replaceBoard],
  )

  const finish = useCallback(
    (result?: LocalGameResult, endSource?: GameEndSource) => {
      const ended = finishGame(gameRef.current, result, { endSource, ownerId }, repository)
      if (ended === gameRef.current) return ended
      gameRef.current = ended
      setGame(ended)
      return ended
    },
    [ownerId, repository],
  )

  // why: the finished game stays on the board until the player picks the next one, which waits in storage so a relaunch finds it.
  const holdFinished = useCallback((finished: LocalGame, following: LocalGame | undefined) => {
    setWaiting(following)
    setHeldSince(returnsNow.current)
    gameRef.current = finished
    setGame(finished)
  }, [])

  const showFinished = useCallback(
    (finished: LocalGame, following: LocalGame | undefined) => {
      if (following) save(following)
      holdFinished(finished, following)
    },
    [holdFinished, save],
  )

  // why: the Finish current game question settles in storage and saves what follows itself, so the board only shows where that leaves it (`landingAfter`).
  const land = useCallback(
    ({ game: landed, waiting: following, savedByQuestion }: Landing) => {
      if (!savedByQuestion) {
        if (landed.status === "active") adopt(landed)
        else showFinished(landed, following)
        return
      }
      // why: the question saves this board, so until storage holds it `persist` treats it as held, and knows it by this exact board.
      const held = landed.status === "active" ? landed : following
      if (held) {
        unsaved.current = held.id
        landedHeld.current = held
      }
      if (landed.status === "active") adopt(landed)
      else holdFinished(landed, following)
    },
    [adopt, holdFinished, showFinished],
  )

  // why: at a match's game cap there is no next board, and `finishGame` leaves the match end waiting in storage, so a relaunch asks again.
  const end = useCallback(
    (result: LocalGameResult, endSource?: GameEndSource) => {
      const ended = finish(result, endSource)
      if (ended.status === "active") return ended
      showFinished(ended, boardAfterEnd(ended))
      return ended
    },
    [finish, showFinished],
  )

  const restartMatchGame = useCallback(
    (endSource: GameEndSource = "game_menu") =>
      replaceBoard(discardMatchGame(gameRef.current, endSource, repository)),
    [replaceBoard, repository],
  )

  // why: setup starts the next game under this board without remounting, so re-read the offer when the game changes.
  useEffect(() => {
    const held = repository.recentlyDiscarded()
    setDiscarded(held && held.id !== game.id ? held : undefined)
  }, [game.id, repository])
  // why: some boards start with the first-player offer closed (Archenemy), so only closing it here counts as an action.
  const [boardStart, setBoardStart] = useState({
    id: game.id,
    offered: game.firstPlayerOffered === true,
  })
  if (boardStart.id !== game.id)
    setBoardStart({ id: game.id, offered: game.firstPlayerOffered === true })
  const offeredAtStart = boardStart.id === game.id ? boardStart.offered : game.firstPlayerOffered
  // why: a finished game shown on the board is where a settle landed, not an action on it, so only a board in play ends the offer.
  const boardTouched =
    game.status === "active" &&
    ((game.firstPlayerOffered === true && !offeredAtStart) || !isUnplayed(game))
  useEffect(() => {
    if (discarded && boardTouched) endDiscardOffer()
  }, [discarded, boardTouched, endDiscardOffer])
  // why: a refused write keeps the offer for another try, and once the game is back in the slot the board shows it even if a later write failed.
  const undoDiscard = useCallback(() => {
    const offered = discarded
    let held: LocalGame | undefined
    try {
      held = repository.restoreDiscarded()
    } catch {
      showSaveFailure()
      const active = repository.loadActiveGame()
      if (!offered || active?.id !== offered.id) return
      held = active
    }
    setDiscarded(undefined)
    if (!held) return
    gameRef.current = held
    setGame(held)
  }, [discarded, repository])

  const endBoardMatch = useCallback(
    (matchId: string, outcomes: MatchSeatOutcome[]) => {
      const ended = endMatch(gameRef.current, matchId, outcomes, { rematch: true }, repository)
      if (!ended.last) {
        if (ended.next) replaceBoard(ended.next)
        return undefined
      }
      showFinished(ended.last, ended.next)
      return ended.last
    },
    [replaceBoard, repository, showFinished],
  )

  const latestMatchGame = useCallback(
    (matchId: string) => {
      const latest = repository.latestMatchGame(matchId)
      return latest ? repository.loadHistoryDetail(latest.id)?.game : undefined
    },
    [repository],
  )

  // why: the Pokémon seats memoize on this object, so it only changes when the table itself does, not on every life tap.
  const tableState = game.table ?? EMPTY_TABLE
  const tableRules = localTableRules(game)
  const tableRuntime = useMemo(
    (): TableRuntime => ({ ...tableActions, table: tableState, tableRules }),
    [tableActions, tableState, tableRules],
  )

  return {
    game,
    ...tableRuntime,
    tableRuntime,
    canUndo: (turns: boolean) =>
      game.status === "active" && newestLogUndo(game, { turns }) !== undefined,
    changeLife,
    assignCommanderDamage,
    changeLayout,
    changeMatch,
    changeSeatOrder,
    changeClock,
    updatePlayer,
    undo: (turns = true) => {
      const current = gameRef.current
      const undo = current.status === "active" ? newestLogUndo(current, { turns }) : undefined
      if (!undo) return
      const next = undoLogStep(current, undo, context)
      if (next !== current) replaceBoard(next)
    },
    rollbackFloor: (turns: boolean) => rollbackFloor(game, { turns }),
    rollBack: (place: number, turns: boolean) => {
      const current = gameRef.current
      if (current.status !== "active") return
      const next = rollBack(current, place, { turns }, context).game
      if (next !== current) replaceBoard(next)
    },
    finish,
    end,
    next: waiting,
    // why: setup or a sign-in may have changed the waiting board in storage since it was saved.
    playNext: () => {
      if (!waiting) return
      const stored = repository.loadActiveGame()
      setWaiting(undefined)
      replaceBoard(stored?.id === waiting.id ? stored : waiting)
    },
    leaveMatch: () => replaceBoard(leaveMatch(gameRef.current)),
    startBoard,
    persist,
    land,
    restartMatchGame,
    endMatch: endBoardMatch,
    markFirstPlayerUsed,
    // why: a deck pins asynchronously, so it lands only on the same board while play hasn't begun and it wasn't discarded.
    attachDeck: (gameId: string, account: LocalGameAccountInput, life?: number) => {
      const current = gameRef.current
      if (current.id !== gameId || current.id === discardedId.current || !isUnplayed(current))
        return
      replaceBoard(withAccountDeck(current, account, life))
    },
    keepHand,
    setFirstPlayer,
    latestMatchGame,
    pendingMatchEnd: () => {
      const matchId = repository.loadPendingMatchEnd()
      return matchId ? latestMatchGame(matchId) : undefined
    },
    discard: (endSource: GameEndSource = "game_menu") => {
      discardActiveGame(endSource, repository)
      discardedId.current = gameRef.current.id
      return gameRef.current
    },
    discarded: boardTouched ? undefined : discarded,
    undoDiscard,
  }
}

function showSaveFailure(
  messageTx: "board:saveFailed.message" | "board:gameSheet.notApplied" = "board:saveFailed.message",
) {
  alertPlayer(translate("board:saveFailed.title"), translate(messageTx))
}

function alertPlayer(title: string, message?: string) {
  // why: react-native-web's Alert.alert is a no-op.
  if (Platform.OS === "web") globalThis.alert(message ? `${title}\n\n${message}` : title)
  else Alert.alert(title, message)
}

/** why: any board action means cards are drawn, so it closes the first-player offer for good, in the same write. Undo never brings it back. */
function withFirstPlayerSettled(game: LocalGame): LocalGame {
  return game.firstPlayerOffered ? game : { ...game, firstPlayerOffered: true }
}
