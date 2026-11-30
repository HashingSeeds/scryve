import { useCallback, useState } from "react"

import type { GameEndSource } from "@/utils/analytics"

import { LocalGameEndDialog } from "./LocalGameEndDialog"
import { LocalMatchEndDialog } from "./LocalMatchEndDialog"
import {
  settleGame,
  settleMatch,
  unsettledGame,
  type PreviousGame,
  type UnsettledGame,
} from "./localSession"

export type FinishCurrentThen = (next: (previous?: PreviousGame) => void) => void

/**
 * why: every way to start something new asks the same question before it replaces a local game in play
 * or a match without its result, and then carries on with what the player asked for.
 * `onSettled` runs after every answer, Keep playing included, since a match game settled before it changed storage.
 * `onKeepPlaying` runs when the player keeps the game, for a screen that only exists to start something new.
 */
export function useFinishCurrentGame({
  ownerId,
  endSource,
  onSettled,
  onKeepPlaying,
}: {
  ownerId?: string
  endSource?: GameEndSource
  onSettled?: () => void
  onKeepPlaying?: () => void
} = {}) {
  const [asking, setAsking] = useState<{
    current: UnsettledGame
    next: (previous?: PreviousGame) => void
    discarded?: PreviousGame
  }>()

  const finishCurrentThen = useCallback<FinishCurrentThen>((next) => {
    const current = unsettledGame()
    if (current) setAsking({ current, next })
    else next()
  }, [])

  function settled(previous: PreviousGame | undefined) {
    if (!asking) return
    onSettled?.()
    const current = unsettledGame()
    // why: a match game discarded before End match still hands its Undo offer to the next board.
    const discarded = previous?.how === "discarded" ? previous : asking.discarded
    // why: a match game finished or discarded here leaves its match waiting, so the question moves on to End match.
    if (current) setAsking({ ...asking, current, discarded })
    else {
      setAsking(undefined)
      asking.next(discarded ?? previous)
    }
  }

  const keepPlaying = useCallback(() => {
    setAsking(undefined)
    onSettled?.()
    onKeepPlaying?.()
  }, [onSettled, onKeepPlaying])
  function question({ kind, game }: UnsettledGame) {
    if (kind === "match" && game.match) {
      return (
        // why: two matches can wait for results, and each End match starts from its own score.
        <LocalMatchEndDialog
          key={game.id}
          game={game}
          beforeNewGame
          onClose={keepPlaying}
          onEnd={(outcomes) => settled(settleMatch(game, outcomes))}
        />
      )
    }
    return (
      <LocalGameEndDialog
        game={game}
        beforeNewGame
        singleWinner={Boolean(game.match)}
        onClose={keepPlaying}
        onEnd={(result) => settled(settleGame(game.id, result, { endSource, ownerId }))}
        onDiscard={() => settled(settleGame(game.id, undefined, { endSource, ownerId }))}
      />
    )
  }

  return { finishCurrentThen, keepPlaying, sheet: asking ? question(asking.current) : null }
}
