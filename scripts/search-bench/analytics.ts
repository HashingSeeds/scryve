import { execFileSync } from "node:child_process"
import { parseArgs } from "node:util"

import { type Attempt, searchAttempts, type SearchEvent } from "./attempts"

const { values } = parseArgs({
  options: {
    days: { type: "string", default: "90" },
    limit: { type: "string", default: "40" },
    json: { type: "boolean", default: false },
  },
})
const days = Number(values.days)
const limit = Number(values.limit)
const ROWS = 10_000
const EVENTS = ["rules_search", "card_search", "rules_opened", "card_picked"] as const

function readEvents(): SearchEvent[] {
  const query = `SELECT event, toString(person_id), toUnixTimestamp64Milli(timestamp),
    coalesce(toString(properties.system), ''), coalesce(toString(properties.search_surface), 'untagged'),
    coalesce(toString(properties.query), ''), coalesce(toInt(properties.rank), 0),
    coalesce(toString(properties.rule), toString(properties.card), 'glossary entry'),
    coalesce(toInt(properties.result_count), 0)
    FROM events WHERE event IN (${EVENTS.map((name) => `'${name}'`).join(", ")})
    AND timestamp > now() - INTERVAL ${days} DAY ORDER BY timestamp DESC LIMIT ${ROWS}`
  const answer: {
    results: [
      SearchEvent["event"],
      string,
      number,
      string,
      string,
      string,
      number,
      string,
      number,
    ][]
  } = JSON.parse(
    execFileSync("telemetry", ["posthog", "query", query, "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 2 ** 20,
    }),
  )
  if (answer.results.length === ROWS)
    console.error(`Only the latest ${ROWS} events fit; use --days`)
  return answer.results
    .map(([event, person, at, system, surface, query, rank, opened, results]) => ({
      event,
      person,
      at,
      system,
      surface,
      query,
      rank,
      opened,
      results,
    }))
    .filter(({ query }) => query !== "")
}

const share = (count: number, total: number) =>
  `${count}/${total} (${total ? Math.round((count / total) * 100) : 0}%)`

function countBy<T>(list: readonly T[], keyOf: (item: T) => string) {
  const counts = new Map<string, number>()
  for (const item of list) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1)
  return [...counts].sort(([, a], [, b]) => b - a)
}

function list(title: string, rows: readonly [string, number][]) {
  console.log(`\n${title}`)
  for (const [row, count] of rows.slice(0, limit)) console.log(`  ${count}x ${row}`)
  if (rows.length > limit) console.log(`  … ${rows.length - limit} more, raise --limit`)
}

function report(attempts: readonly Attempt[]) {
  const people = countBy(attempts, ({ person }) => person)
  console.log(
    `${attempts.length} search attempts from ${people.length} people in ${days} days (consenting installs only)`,
  )
  const busiest = people[0]?.[1] ?? 0
  if (busiest > attempts.length / 2)
    console.log(
      `${share(busiest, attempts.length)} come from one person: mine these for test questions, never compare strategies on them`,
    )
  for (const [place] of countBy(attempts, ({ system, surface }) => `${system} ${surface}`)) {
    const here = attempts.filter(({ system, surface }) => `${system} ${surface}` === place)
    const opened = here.filter(({ opens }) => opens.length > 0)
    const first = opened.filter(({ opens }) => opens[0].rank === 1)
    const again = opened.filter(({ opens }) => opens.length > 1)
    const empty = here.filter(
      ({ results }) => results.size > 0 && [...results.values()].every((count) => count === 0),
    )
    console.log(
      `  ${place}: opened something ${share(opened.length, here.length)} · first open was the top result ${share(first.length, opened.length)} · opened more than one ${share(again.length, opened.length)} · nothing found ${share(empty.length, here.length)}`,
    )
  }
  list(
    "Opened nothing",
    countBy(
      attempts.filter(({ opens }) => opens.length === 0),
      ({ system, surface, query }) => `${system} ${surface}  ${query}`,
    ),
  )
  list(
    "Passed over the top result",
    countBy(
      attempts.filter(({ opens }) => opens.length > 0 && opens[0].rank > 1),
      ({ system, surface, query, opens }) =>
        `${system} ${surface}  ${query} → ${opens[0].what} (#${opens[0].rank})`,
    ),
  )
}

const attempts = searchAttempts(readEvents())
if (values.json)
  console.log(
    JSON.stringify(
      attempts.map((attempt) => ({ ...attempt, results: Object.fromEntries(attempt.results) })),
    ),
  )
else report(attempts)
