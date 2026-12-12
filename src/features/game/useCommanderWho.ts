import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import {
  awakeWindowMs,
  reduceWho,
  type AwakeWindow,
  type CommanderDamagePort,
  type WhoAction,
  type WhoState,
} from "./commanderWho"
import type { LifeDelta, PlayerId } from "./types"

/** why: the board's − and + go through here in commander games, so a tap on an opponent's mark can say whose commander dealt the change, before or after it. */
export function useCommanderWho(
  changeLife: (playerId: PlayerId, delta: LifeDelta) => void,
  commit: CommanderDamagePort["commit"] | undefined,
) {
  // why: `window` is the timer's own window, so the marks' rings drain over exactly the time left before the state lapses.
  const [state, setState] = useState<WhoState & { window?: AwakeWindow }>({})
  // why: two taps can land before a render, so each reduces from the last tap's state rather than the rendered one.
  const current = useRef<WhoState>({})
  const writers = useRef({ changeLife, commit })
  useLayoutEffect(() => {
    writers.current = { changeLife, commit }
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const clear = useCallback(() => {
    clearTimeout(timer.current)
    current.current = {}
    setState({})
  }, [])
  const dispatch = useCallback((action: WhoAction) => {
    const step = reduceWho(current.current, action)
    current.current = step.state
    clearTimeout(timer.current)
    const ms = awakeWindowMs(step.state)
    setState(
      ms === undefined ? step.state : { ...step.state, window: { ms, startedAt: Date.now() } },
    )
    if (ms !== undefined)
      timer.current = setTimeout(() => {
        current.current = {}
        setState({})
      }, ms)
    for (const write of step.writes)
      if (write.kind === "life") writers.current.changeLife(write.playerId, write.delta)
      else writers.current.commit?.(write.from, write.changes)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { ...state, dispatch, clear }
}
