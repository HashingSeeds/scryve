import { useEffect, useRef } from "react"

import type { SearchSurface } from "@/utils/analytics"
import { captureAnalytics } from "@/utils/analytics"

const SETTLE_MS = 1500

type Search = { query: string; results: readonly string[] }

export type SearchTelemetry = { midGame?: boolean; searchSurface?: SearchSurface }

/** why: search runs per keystroke, so it counts once typing settles, a result opens, or the screen closes (clearing first drops it); opens are numbered so a wrong first pick shows as a second open. */
export function useRulesSearchAnalytics(
  system: string,
  search: Search | undefined,
  { midGame = false, searchSurface }: SearchTelemetry = {},
) {
  const latest = useRef({ system, search, midGame, searchSurface })
  latest.current = { system, search, midGame, searchSurface }
  const pending = useRef<Search | undefined>(undefined)
  const counted = useRef<string | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const opens = useRef(0)
  const picks = useRef(0)

  const flush = useRef(() => {
    clearTimeout(timer.current)
    timer.current = undefined
    const settled = pending.current
    if (!settled) return
    pending.current = undefined
    counted.current = settled.query
    opens.current = 0
    picks.current = 0
    captureAnalytics("rules_search", {
      system: latest.current.system,
      result_count: settled.results.length,
      top_results: settled.results.slice(0, 3).join(","),
      query: settled.query,
      mid_game: latest.current.midGame,
      search_surface: latest.current.searchSurface,
    })
  }).current

  const key = search ? `${search.query}\n${search.results.join(",")}` : ""
  useEffect(() => {
    const next = latest.current.search
    // why: results can reorder after a search was counted, which is not another search.
    if (next && next.query === counted.current) return
    clearTimeout(timer.current)
    counted.current = undefined
    pending.current = next
    if (pending.current) timer.current = setTimeout(flush, SETTLE_MS)
  }, [key, flush])
  useEffect(() => flush, [flush])

  return {
    openRule: (rank: number, rule: string) => {
      const query = latest.current.search?.query ?? ""
      flush()
      opens.current += 1
      captureAnalytics("rules_opened", {
        system: latest.current.system,
        rank,
        open_count: opens.current,
        rule,
        query,
        mid_game: latest.current.midGame,
        search_surface: latest.current.searchSurface,
      })
    },
    pickCard: (rank: number, card: string) => {
      const query = latest.current.search?.query ?? ""
      flush()
      picks.current += 1
      captureAnalytics("card_picked", {
        system: latest.current.system,
        rank,
        pick_count: picks.current,
        card,
        query,
        mid_game: latest.current.midGame,
        search_surface: latest.current.searchSurface,
      })
    },
  }
}
