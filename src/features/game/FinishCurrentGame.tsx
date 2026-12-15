import { useCallback, useState } from "react"

import { DIALOG_FADE_REPORTED } from "@/components/DialogCard"
import { translate } from "@/i18n/translate"
import type { GameEndSource } from "@/utils/analytics"

import { LocalGameEndDialog } from "./LocalGameEndDialog"
import { LocalMatchEndDialog } from "./LocalMatchEndDialog"
import { localGameRepository, type LocalGameRepository } from "./localPersistence"
import {
  belongsTo,
  landingAfter,
  settleGame,
  settleMatch,
  unsettledGame,
  type Landing,
  type PreviousGame,
  type Settled,
  type UnsettledGame,
} from "./localSession"
import type { QuestionNoticeContent } from "./QuestionNotice"
import type { LocalGame, LocalGameResult } from "./types"

/**
 * why: `keptPlaying` undoes what a caller did before asking (a seat it already holds) when the player keeps the game.
 * `board` is the game a board shows, so the question settles that game or its match and refuses one another tab put in storage.
 */
export type FinishCurrentThen = (
  next: (previous?: PreviousGame) => void,
  keptPlaying?: () => void,
  board?: LocalGame,
) => void

/**
 * why: `notice` replaces the question once it can't be answered: another tab's game is in storage, or the
 * game is settled and what follows failed, which `retry` tries again without settling anything twice.
 */
type Asking = {
  current: UnsettledGame
  next: (previous?: PreviousGame) => void
  keptPlaying?: () => void
  board?: LocalGame
  discarded?: PreviousGame
  notice?: QuestionNoticeContent
}

/**
 * why: every way to start something new asks the same question before it replaces a local game in play
 * or a match without its result, and then carries on with what the player asked for.
 * `onSettled` runs after every answer, Keep playing included, since a match game settled before it changed storage.
 * For a board's own question it gets where the board lands (`landingAfter`), and nothing for Keep playing.
 * `open` stays true until the question has faded out.
 * `gamesOnly` skips a match waiting between games or for its result, for a path that leads to setup, which offers Continue match and End match itself.
 */
/** why: every question a board opens, first or after a settle, shows only its own game or match; anything else is another tab's. */
function asked(state: Asking): Asking {
  return state.board && !belongsTo(state.current, state.board)
    ? { ...state, notice: { message: translate("play:newGame.gameChanged") } }
    : state
}

export function useFinishCurrentGame({
  ownerId,
  endSource,
  onSettled,
  gamesOnly = false,
  embedded = false,
  repository = localGameRepository,
}: {
  ownerId?: string
  endSource?: GameEndSource
  onSettled?: (landing?: Landing) => void
  gamesOnly?: boolean
  /** why: the board's sheet cannot present a modal over itself, so its question renders inside the sheet. */
  embedded?: boolean
  repository?: LocalGameRepository
} = {}) {
  const [asking, setAsking] = useState<Asking>()
  const [fading, setFading] = useState<UnsettledGame>()

  function close() {
    if (!embedded && DIALOG_FADE_REPORTED && asking) setFading(asking.current)
    setAsking(undefined)
  }

  const unsettled = useCallback(() => {
    const current = unsettledGame(repository)
    return gamesOnly && current?.kind === "match" ? undefined : current
  }, [gamesOnly, repository])

  const finishCurrentThen = useCallback<FinishCurrentThen>(
    (next, keptPlaying, board) => {
      const current = unsettled()
      if (current) setAsking(asked({ current, next, keptPlaying, board }))
      else next()
    },
    [unsettled],
  )

  // why: the board lands as soon as the game is settled; a successor write that fails then retries alone, and nothing settles twice.
  function settled(state: Asking, answer: Settled, previous: PreviousGame | undefined) {
    onSettled?.(state.board ? landingAfter(answer, repository) : undefined)
    // why: a match game discarded before End match still hands its Undo offer to the next board.
    const discarded = previous?.how === "discarded" ? previous : state.discarded
    const after: Asking = { ...state, discarded, notice: undefined }
    const successor = answer.kind === "game" ? answer.successor : undefined
    attempt(
      after,
      () => successor && repository.saveActiveGame(successor),
      () => {
        const current = unsettled()
        // why: a match game finished or discarded here leaves its match waiting, so the question moves on to End match.
        if (current) setAsking(asked({ ...after, current }))
        else attempt(after, () => after.next(discarded ?? previous), close)
      },
    )
  }

  // why: after the game is settled, a write can fail (a full web quota), so the question turns into a notice that retries only that write.
  function attempt(state: Asking, step: () => void, then: () => void) {
    try {
      step()
    } catch (cause) {
      setAsking({
        ...state,
        notice: {
          message: cause instanceof Error ? cause.message : String(cause),
          onRetry: () => attempt(state, step, then),
        },
      })
      return
    }
    then()
  }

  // why: storage can change while the question is open, so the answer settles only what belongs to the board.
  function ofBoard(current: UnsettledGame) {
    if (asking?.board && !belongsTo(current, asking.board))
      throw new Error(translate("play:newGame.gameChanged"))
    return current.game
  }

  const keepPlaying = useCallback(() => {
    if (!embedded && DIALOG_FADE_REPORTED && asking) setFading(asking.current)
    setAsking(undefined)
    onSettled?.()
    asking?.keptPlaying?.()
  }, [asking, embedded, onSettled])

  function question(current: UnsettledGame, open = true) {
    const { kind, game } = current
    const shown = open ? {} : { visible: false, onDismissed: () => setFading(undefined) }
    const notice = open ? asking?.notice : undefined
    // why: once the game is settled there is no playing on; closing leaves the board where it landed.
    const onClose = notice?.onRetry ? close : keepPlaying
    if (kind === "match" && game.match) {
      const matchId = game.match.id
      return (
        // why: two matches can wait for results, and each End match starts from its own score.
        <LocalMatchEndDialog
          key={game.id}
          {...shown}
          game={game}
          beforeNewGame
          embedded={embedded}
          notice={notice}
          onClose={onClose}
          onEnd={(outcomes) => {
            if (!asking) return
            const previous = settleMatch(ofBoard(current), outcomes, repository)
            settled(asking, { kind: "match", matchId }, previous)
          }}
        />
      )
    }
    const settle = (result: LocalGameResult | undefined) => {
      if (!asking) return
      const settlement = settleGame(ofBoard(current).id, result, { endSource, ownerId }, repository)
      settled(asking, { kind: "game", ...settlement }, settlement.previous)
    }
    return (
      <LocalGameEndDialog
        {...shown}
        game={game}
        beforeNewGame
        embedded={embedded}
        notice={notice}
        singleWinner={Boolean(game.match)}
        onClose={onClose}
        onEnd={settle}
        onDiscard={() => settle(undefined)}
      />
    )
  }

  return {
    finishCurrentThen,
    keepPlaying,
    open: asking !== undefined || fading !== undefined,
    sheet: asking ? question(asking.current) : fading ? question(fading, false) : null,
  }
}
