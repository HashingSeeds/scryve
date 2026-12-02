import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { reduceWho, type CommanderDamagePort, type Who, type WhoAction } from "./commanderWho"
import type { LifeDelta, PlayerId } from "./types"

/** why: how long opponents' marks stay awake after a −. One place to lengthen it if crowded boards need longer. */
export const WHO_MS = 3000

/** why: the board's − and + go through here in commander games, so a tap on an opponent's mark can say whose commander dealt the change. */
export function useCommanderWho(
  changeLife: (playerId: PlayerId, delta: LifeDelta) => void,
  commit: CommanderDamagePort["commit"] | undefined,
) {
  const [who, setWho] = useState<Who>()
  // why: two taps can land before a render, so each reduces from the last tap's state rather than the rendered one.
  const current = useRef<Who>(undefined)
  const writers = useRef({ changeLife, commit })
  useLayoutEffect(() => {
    writers.current = { changeLife, commit }
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dispatch = useCallback((action: WhoAction) => {
    const step = reduceWho(current.current, action)
    current.current = step.who
    setWho(step.who)
    clearTimeout(timer.current)
    if (step.who)
      timer.current = setTimeout(() => {
        current.current = undefined
        setWho(undefined)
      }, WHO_MS)
    for (const write of step.writes)
      if (write.kind === "life") writers.current.changeLife(write.playerId, write.delta)
      else writers.current.commit?.(write.from, write.changes)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { who, dispatch }
}
