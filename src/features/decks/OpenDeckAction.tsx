import { useEffect, useRef } from "react"

import type { DeckAction } from "@/components/DeckActionsSheet"

export const OPEN_DECK_ACTIONS = ["built", "share"] as const
export type OpenDeckActionId = (typeof OPEN_DECK_ACTIONS)[number]

export function OpenDeckAction({
  requested,
  actions,
}: {
  requested: OpenDeckActionId | undefined
  actions: readonly DeckAction[]
}) {
  const waiting = useRef(requested)
  useEffect(() => {
    const action = actions.find(({ id }) => id === waiting.current)
    if (!action || action.blocked) return
    waiting.current = undefined
    action.onPress()
  })
  return null
}
