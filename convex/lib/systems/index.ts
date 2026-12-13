import {
  SYSTEM_IDS,
  SYSTEMS,
  type Capability,
  type CounterDefinition,
  type DeckSection,
  type FormatDefinition,
  type SystemDefinition,
  type SystemId,
  type TableDefinition,
} from "./definitions"
import type { GameVariant } from "../treachery"

export * from "./definitions"

export function isSystemId(value: unknown): value is SystemId {
  return typeof value === "string" && SYSTEM_IDS.some((id) => id === value)
}

export function systemDefinition(system: unknown): SystemDefinition | undefined {
  return isSystemId(system) ? SYSTEMS[system] : undefined
}

export const isReleased = (...states: readonly Pick<Capability, "technical" | "release">[]) =>
  states.every(({ technical, release }) => technical === "available" && release === "enabled")

export function tracksResults(system: unknown): boolean {
  return systemDefinition(system)?.resultTracking ?? true
}

/** why: a deck's identity next to a winner is matchup data, so systems that keep no results attach no decks to games either. */
export function attachesDecks(system: unknown): boolean {
  return tracksResults(system)
}

export function formatDefinition(system: unknown, format: unknown): FormatDefinition | undefined {
  return systemDefinition(system)?.formats.find((candidate) => candidate.id === format)
}

export const NO_TABLE: TableDefinition = { counters: [], designations: [] }
const NO_SYSTEM_TABLE: TableDefinition = { ...NO_TABLE, customCounters: true }

export const hasTable = (rules: TableDefinition) =>
  rules.counters.length > 0 ||
  rules.designations.length > 0 ||
  rules.pokemon !== undefined ||
  rules.customCounters === true

const tableRulesCache = new Map<string, TableDefinition>()

export function tableRules(system: unknown, format: string | undefined): TableDefinition {
  if (system === undefined || system === "none") return NO_SYSTEM_TABLE
  const definition = systemDefinition(system)
  if (!definition) return NO_TABLE
  const key = `${String(system)}:${format ?? ""}`
  const cached = tableRulesCache.get(key)
  if (cached) return cached
  const commandZone = hasCommandZone(system, format)
  const { counters, designations, pokemon, customCounters } = definition.table
  const rules: TableDefinition = {
    counters: counters.filter((counter) => commandZone || !counter.commandZoneOnly),
    designations,
    ...(pokemon ? { pokemon } : {}),
    ...(customCounters ? { customCounters } : {}),
  }
  tableRulesCache.set(key, rules)
  return rules
}

export function identitySection(system: unknown, format: unknown): DeckSection | undefined {
  return formatDefinition(system, format)?.sections.find((section) => section.identity)
}

export function picksCommander(system: unknown, format: unknown): boolean {
  return identitySection(system, format)?.id === "commander"
}

export function identityStartingValue(
  system: unknown,
  format: unknown,
  facets: readonly { key: string; value: string }[] | undefined,
): number | undefined {
  const facet = identitySection(system, format)?.startingValueFacet
  const value = Number(facets?.find(({ key }) => key === facet)?.value)
  const max = systemDefinition(system)?.counter.maxStartingValue ?? 0
  return Number.isInteger(value) && value >= 1 && value <= max ? value : undefined
}

export function hasCommandZone(system: unknown, format: string | undefined): boolean {
  return (
    formatDefinition(system, format)?.sections.some((section) => section.id === "commander") ??
    false
  )
}

export function lowerLeads({ goal, defaultValue }: CounterDefinition) {
  return goal.kind === "race" && goal.to < defaultValue
}

/** why: win detection reads the counter's goal, so a variant that moves it swaps the goal here and nowhere else. */
export function variantCounter<Counter extends CounterDefinition | undefined>(
  counter: Counter,
  system: unknown,
  variant: GameVariant | undefined,
): Counter {
  const goal = variant && systemDefinition(system)?.variantGoals?.[variant]
  return counter && goal ? { ...counter, goal } : counter
}

export function startingValueRange(system: unknown) {
  const counter = systemDefinition(system)?.counter
  if (!counter) return { min: 1, max: 999 }
  const countsUp = counter.goal.kind === "race" && !lowerLeads(counter)
  return { min: countsUp ? 0 : 1, max: counter.maxStartingValue }
}

export function counterStanding(counter: CounterDefinition, value: number) {
  return lowerLeads(counter) ? -value : value
}

export function isCounterOut(
  counter: CounterDefinition,
  value: number,
  others: readonly number[],
): boolean {
  const { goal } = counter
  if (goal.kind === "survive") return value <= (goal.lethalAt ?? 0)
  const finish = counterStanding(counter, goal.to)
  return others.some((other) => counterStanding(counter, other) >= finish)
}

export function flooredLifeDelta(system: unknown, life: number, delta: number): number {
  const counter = systemDefinition(system)?.counter
  if (counter?.flooredAtZero) return Math.max(delta, Math.min(0, -life))
  if (counter?.goal.kind === "survive" && counter.goal.lethalAt === -1 && delta < 0) {
    // why: Bandai rule 7-1-4-1-1 (Double Attack) stops at 0 Life when starting above 0; defeat only occurs when hit starting at 0 Life.
    return life > 0 ? Math.max(delta, -life) : Math.max(delta, -1 - life)
  }
  return delta
}
