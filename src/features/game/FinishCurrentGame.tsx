import { useCallback, useState } from "react"

import type { GameEndSource } from "@/utils/analytics"

import { LocalGameEndDialog } from "./LocalGameEndDialog"
import { LocalMatchEndDialog } from "./LocalMatchEndDialog"
import { localGameRepository, type LocalGameRepository } from "./localPersistence"
import {
  settleGame,
  settleMatch,
  unsettledGame,
  type PreviousGame,
  type UnsettledGame,
} from "./localSession"

/** why: `keptPlaying` undoes what a caller did before asking (a seat it already holds) when the player keeps the game. */
export type FinishCurrentThen = (
  next: (previous?: PreviousGame) => void,
  keptPlaying?: () => void,
) => void

/**
 * why: every way to start something new asks the same question before it replaces a local game in play
 * or a match without its result, and then carries on with what the player asked for.
 * `onSettled` runs after every answer, Keep playing included, since a match game settled before it changed storage.
 * `gamesOnly` skips a match waiting between games or for its result, for a path that leads to setup, which offers Continue match and End match itself.
 */
export function useFinishCurrentGame({
  ownerId,
  endSource,
  onSettled,
  gamesOnly = false,
  repository = localGameRepository,
}: {
  ownerId?: string
  endSource?: GameEndSource
  onSettled?: () => void
  gamesOnly?: boolean
  repository?: LocalGameRepository
} = {}) {
  const [asking, setAsking] = useState<{
    current: UnsettledGame
    next: (previous?: PreviousGame) => void
    keptPlaying?: () => void
    discarded?: PreviousGame
  }>()

  const unsettled = useCallback(() => {
    const current = unsettledGame(repository)
    return gamesOnly && current?.kind === "match" ? undefined : current
  }, [gamesOnly, repository])

  const finishCurrentThen = useCallback<FinishCurrentThen>(
    (next, keptPlaying) => {
      const current = unsettled()
      if (current) setAsking({ current, next, keptPlaying })
      else next()
    },
    [unsettled],
  )

  function settled(previous: PreviousGame | undefined) {
    if (!asking) return
    onSettled?.()
    const current = unsettled()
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
    asking?.keptPlaying?.()
  }, [asking, onSettled])
  function question({ kind, game }: UnsettledGame) {
    if (kind === "match" && game.match) {
      return (
        // why: two matches can wait for results, and each End match starts from its own score.
        <LocalMatchEndDialog
          key={game.id}
          game={game}
          beforeNewGame
          onClose={keepPlaying}
          onEnd={(outcomes) => settled(settleMatch(game, outcomes, repository))}
        />
      )
    }
    return (
      <LocalGameEndDialog
        game={game}
        beforeNewGame
        singleWinner={Boolean(game.match)}
        onClose={keepPlaying}
        onEnd={(result) => settled(settleGame(game.id, result, { endSource, ownerId }, repository))}
        onDiscard={() =>
          settled(settleGame(game.id, undefined, { endSource, ownerId }, repository))
        }
      />
    )
  }

  return { finishCurrentThen, keepPlaying, sheet: asking ? question(asking.current) : null }
}
