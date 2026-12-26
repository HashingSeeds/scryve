export type SearchEvent = {
  event: "rules_search" | "card_search" | "rules_opened" | "card_picked"
  person: string
  at: number
  system: string
  surface: string
  query: string
  rank: number
  opened: string
  results: number
}
export type Attempt = {
  person: string
  system: string
  surface: string
  query: string
  lastAt: number
  results: Map<SearchEvent["event"], number>
  opens: { what: string; rank: number }[]
}

const TYPING_GAP_MS = 60_000
const READING_GAP_MS = 10 * 60_000

const continues = (before: string, after: string) =>
  before.startsWith(after) || after.startsWith(before)

// why: board search reports its rules and its cards separately for one query, so counting events would count each board search twice.
export function searchAttempts(events: readonly SearchEvent[]) {
  const attempts: Attempt[] = []
  const latest = new Map<string, Attempt>()
  for (const event of events.toSorted((a, b) => a.at - b.at)) {
    const { person, system, surface, query, at } = event
    const place = [person, system, surface].join(" ")
    const open = latest.get(place)
    const quiet = open ? at - open.lastAt : Infinity
    const opens = event.event === "rules_opened" || event.event === "card_picked"
    const same = open?.query === query
    const typing = open?.opens.length === 0 && quiet < TYPING_GAP_MS
    // why: one search settles once, so the same report after an open means the player searched again.
    const searchedAgain = same && open.opens.length > 0 && open.results.has(event.event)
    const joins = same
      ? quiet < READING_GAP_MS && !searchedAgain
      : typing && continues(open.query, query)
    const attempt: Attempt =
      open && joins
        ? open
        : { person, system, surface, query, lastAt: at, results: new Map(), opens: [] }
    if (attempt !== open) {
      attempts.push(attempt)
      latest.set(place, attempt)
    }
    if (!same) attempt.results.clear()
    attempt.query = query
    attempt.lastAt = at
    if (opens) attempt.opens.push({ what: event.opened, rank: event.rank })
    else attempt.results.set(event.event, event.results)
  }
  return attempts
}
