import { useCallback, useState } from "react"

import type { GameEndSource } from "@/utils/analytics"

import { LocalGameEndDialog } from "./LocalGameEndDialog"
import { LocalMatchEndDialog } from "./LocalMatchEndDialog"
import { localGameRepository } from "./localPersistence"
import {
  endMatch,
  settleGame,
  unsettledGame,
  type PreviousGame,
  type UnsettledGame,
} from "./localSession"

export type FinishCurrentThen = (next: (previous?: PreviousGame) => void) => void

/**
 * why: every way to start something new asks the same question before it replaces a local game in play
 * or a match without its result, and then carries on with what the player asked for.
 * `onSettled` runs after every answer, Keep playing included, since a match game settled before it changed storage.
 */
export function useFinishCurrentGame({
  ownerId,
  endSource,
  onSettled,
}: { ownerId?: string; endSource?: GameEndSource; onSettled?: () => void } = {}) {
  const [asking, setAsking] = useState<{
    current: UnsettledGame
    next: (previous?: PreviousGame) => void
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
    // why: a match game finished or discarded here leaves its match waiting, so the question moves on to End match.
    if (current) setAsking({ ...asking, current })
    else {
      setAsking(undefined)
      asking.next(previous)
    }
  }

  function keepPlaying() {
    setAsking(undefined)
    onSettled?.()
  }
  function question({ kind, game }: UnsettledGame) {
    if (kind === "match" && game.match) {
      const matchId = game.match.id
      return (
        <LocalMatchEndDialog
          game={game}
          beforeNewGame
          onClose={keepPlaying}
          onEnd={(outcomes) => {
            const active = localGameRepository.loadActiveGame() ?? undefined
            settled(endMatch(active, matchId, outcomes, { rematch: false }).previous)
          }}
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

  return { finishCurrentThen, sheet: asking ? question(asking.current) : null }
}
