import { useEffect, useState } from "react"
import { useConvex } from "convex/react"

import { LocalGameRepository } from "@/features/game/localPersistence"

import type { SearchCard } from "./searchCardEntry"
import { api } from "../../../convex/_generated/api"

const SUGGESTION_LIMIT = 8
const DEBOUNCE_MS = 250

type Suggestions = { query: string; cards: SearchCard[] }

// why: `ready` stays false until this query answers, so a pending or failed search never reads as "no matches".
export function useCatalogSuggestions(game: string, query: string, enabled: boolean) {
  const convex = useConvex()
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const [answer, setAnswer] = useState<Suggestions>()
  const text = query.trim()
  useEffect(() => {
    if (!enabled || !convex) return
    let active = true
    const timer = setTimeout(() => {
      // why: a failed search (offline, rate limited) stays unanswered rather than claiming no card matches.
      convex.action(api.cards.search, { game, deviceId, query: text }).then(
        (cards) => {
          if (active) setAnswer({ query: text, cards: cards.slice(0, SUGGESTION_LIMIT) })
        },
        () => {},
      )
    }, DEBOUNCE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [convex, deviceId, enabled, game, text])
  const current = enabled && answer?.query === text ? answer : undefined
  return { ready: current !== undefined, suggestions: current?.cards ?? [] }
}
