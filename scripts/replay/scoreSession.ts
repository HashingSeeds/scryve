import { readFileSync } from "node:fs"

import type { SessionOutcome } from "./session"

/** why: unconfirmed labels are the scanner's own draft, so scoring against them would grade it by its own answer. */
export type LabeledCard = {
  name: string
  set?: string
  number?: string
  finish?: string
  language?: string
  confirmed?: boolean
}
export type LabeledScan = { id: string; cards: LabeledCard[] }

const FIELDS = {
  set: "setCode",
  number: "collectorNumber",
  finish: "finish",
  language: "language",
} as const
type Field = keyof typeof FIELDS
const FIELD_NAMES = Object.keys(FIELDS) as Field[]
type Add = SessionOutcome["adds"][number]

const sameField = (card: LabeledCard, add: Add, field: Field) =>
  card[field]?.toLowerCase() === add[FIELDS[field]]?.toLowerCase()

/** why: pairing by position would let one missed card shift every later pair. */
function pairInOrder(cards: readonly LabeledCard[], adds: readonly Add[]) {
  // why: outweighs every field match combined, so a better printing match never costs a found card.
  const nameWeight = FIELD_NAMES.length * Math.min(cards.length, adds.length) + 1
  const value = (card: LabeledCard, add: Add) =>
    card.name === add.name
      ? nameWeight + FIELD_NAMES.filter((field) => sameField(card, add, field)).length
      : 0
  const best = Array.from({ length: cards.length + 1 }, () =>
    Array<number>(adds.length + 1).fill(0),
  )
  for (let i = cards.length - 1; i >= 0; i--)
    for (let j = adds.length - 1; j >= 0; j--) {
      const paired = value(cards[i], adds[j])
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], paired && paired + best[i + 1][j + 1])
    }
  const pairs = new Map<LabeledCard, Add>()
  for (let i = 0, j = 0; i < cards.length && j < adds.length;) {
    const paired = value(cards[i], adds[j])
    if (paired && best[i][j] === paired + best[i + 1][j + 1]) pairs.set(cards[i++], adds[j++])
    else if (best[i][j] === best[i + 1][j]) i++
    else j++
  }
  return pairs
}

export function scoreSession(scan: LabeledScan, outcome: SessionOutcome) {
  const confirmed = scan.cards.filter((card) => card.confirmed)
  const pairs = pairInOrder(confirmed, outcome.adds)
  const paired = new Set(pairs.values())
  return {
    id: scan.id,
    cards: confirmed.length,
    found: confirmed.filter((card) => pairs.has(card)).length,
    missed: confirmed.filter((card) => !pairs.has(card)).map((card) => card.name),
    // why: with a draft label left, an unpaired add may be a real card nobody has labeled yet.
    extra:
      confirmed.length === scan.cards.length
        ? outcome.adds.filter((add) => !paired.has(add)).map((add) => add.name)
        : undefined,
    fields: Object.fromEntries(
      FIELD_NAMES.map((field) => {
        const known = confirmed.filter((card) => card[field] && pairs.has(card))
        const wrong = known.flatMap((card) => {
          const add = pairs.get(card)
          return add && !sameField(card, add, field)
            ? [`${card.name}: ${add[FIELDS[field]] ?? "none"}, should be ${card[field]}`]
            : []
        })
        return [field, { right: known.length - wrong.length, known: known.length, wrong }]
      }),
    ) as Record<Field, { right: number; known: number; wrong: string[] }>,
  }
}

function main() {
  const [sessionsPath, ...recordPaths] = process.argv.slice(2)
  if (!sessionsPath || !recordPaths.length) {
    console.error("usage: scoreSession.ts <sessions.jsonl> <record.json...>")
    process.exit(2)
  }
  const outcomes = readFileSync(sessionsPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SessionOutcome)
  for (const path of recordPaths) {
    const scan = JSON.parse(readFileSync(path, "utf8")) as LabeledScan
    const outcome = outcomes.find((item) => item.session === scan.id)
    if (!outcome) {
      console.log(`${scan.id}: not replayed`)
      continue
    }
    const score = scoreSession(scan, outcome)
    const fields = FIELD_NAMES.map(
      (field) => `${field} ${score.fields[field].right}/${score.fields[field].known}`,
    )
    console.log(`${score.id}: found ${score.found}/${score.cards}, ${fields.join(", ")}`)
    for (const name of score.missed) console.log(`  missed ${name}`)
    for (const name of score.extra ?? []) console.log(`  extra ${name}`)
    for (const field of FIELD_NAMES)
      for (const line of score.fields[field].wrong) console.log(`  wrong ${field} ${line}`)
  }
}

if (process.argv[1]?.endsWith("scoreSession.ts")) main()
