import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { reduceWho, type CommanderDamagePort, type WhoAction, type WhoState } from "./commanderWho"
import type { LifeDelta, PlayerId } from "./types"

/** why: how long opponents' marks stay awake after a −, and an armed mark after its last tap. One place to lengthen it if crowded boards need longer. */
export const WHO_MS = 3000

/** why: the board's − and + go through here in commander games, so a tap on an opponent's mark can say whose commander dealt the change, before or after it. */
export function useCommanderWho(
  changeLife: (playerId: PlayerId, delta: LifeDelta) => void,
  commit: CommanderDamagePort["commit"] | undefined,
) {
  const [state, setState] = useState<WhoState>({})
  // why: two taps can land before a render, so each reduces from the last tap's state rather than the rendered one.
  const current = useRef<WhoState>({})
  const writers = useRef({ changeLife, commit })
  useLayoutEffect(() => {
    writers.current = { changeLife, commit }
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dispatch = useCallback((action: WhoAction) => {
    const step = reduceWho(current.current, action)
    current.current = step.state
    setState(step.state)
    clearTimeout(timer.current)
    if (step.state.who || step.state.armed)
      timer.current = setTimeout(() => {
        current.current = {}
        setState({})
      }, WHO_MS)
    for (const write of step.writes)
      if (write.kind === "life") writers.current.changeLife(write.playerId, write.delta)
      else writers.current.commit?.(write.from, write.changes)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { ...state, dispatch }
}
