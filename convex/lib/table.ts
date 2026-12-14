import { v, type GenericValidator, type Infer } from "convex/values"

import type { DesignationDefinition, PokemonBoardDefinition, TableDefinition } from "./systems"
import {
  applyModeAction,
  isModeAction,
  isValidModes,
  modeActionValidators,
  remapModes,
  tableModesValidator,
} from "./tableModes"
import {
  applyTurnAction,
  isTurnAction,
  isValidTurn,
  isValidTurnGroups,
  remapTurn,
  turnActionValidators,
  turnGroupOf,
  turnGroupsValidator,
  turnValidator,
} from "./turns"

export const MAX_POKEMON_HP = 999
export const MAX_POKEMON_DAMAGE = 999
export const POKEMON_HP_FACET = "hp"
export const POISON_CHECKUP_DAMAGE = 10
export const BURN_CHECKUP_DAMAGE = 20
/** why: an older install's strict parser drops a table with any field it does not know, so each client gets only the fields of the version it sends. */
export const TABLE_VERSION = 7
export const TURN_TABLE_VERSION = 3
export const CUSTOM_COUNTER_TABLE_VERSION = 4
export const MODES_TABLE_VERSION = 5
export const ROLL_TABLE_VERSION = 7
export const MAX_TABLE_ROLL_HISTORY = 20
export const CUSTOM_COUNTER_PREFIX = "custom:"
export const MAX_CUSTOM_COUNTERS = 4
export const MAX_CUSTOM_COUNTER_NAME_LENGTH = 20
export const MAX_CUSTOM_COUNTER = 999
const MAX_POKEMON_CARD_ID_LENGTH = 200
const MAX_POKEMON_NAME_LENGTH = 100
const POKEMON_ID = /^[A-Za-z0-9_-]{8,64}$/
const OPERATION_ID = /^[A-Za-z0-9_-]{16,128}$/

export const pokemonSlotValidator = v.union(v.literal("active"), v.literal("bench"))

export const pokemonCardValidator = v.object({
  cardId: v.optional(v.string()),
  name: v.optional(v.string()),
  hp: v.number(),
  prizes: v.number(),
})

export const pokemonConditionValidator = v.union(
  v.literal("poisoned"),
  v.literal("burned"),
  v.literal("asleep"),
  v.literal("confused"),
  v.literal("paralyzed"),
)

export const coinValidator = v.union(v.literal("heads"), v.literal("tails"))

export const pokemonValidator = pokemonCardValidator.extend({
  id: v.string(),
  damage: v.number(),
  poisoned: v.optional(v.boolean()),
  burned: v.optional(v.boolean()),
  asleep: v.optional(v.boolean()),
  confused: v.optional(v.boolean()),
  paralyzed: v.optional(v.boolean()),
})

export const pokemonKnockoutValidator = v.object({
  operationId: v.string(),
  pokemon: pokemonValidator,
  slot: pokemonSlotValidator,
  takerPlayerId: v.optional(v.string()),
  prizesTaken: v.number(),
})

export const pokemonBoardValidator = v.object({
  active: v.optional(pokemonValidator),
  bench: v.array(pokemonValidator),
  lastKnockout: v.optional(pokemonKnockoutValidator),
})

export const customCounterValidator = v.object({ name: v.string(), value: v.number() })

export const SEAT_DIE_SIDES = {
  d4: 4,
  d6: 6,
  d8: 8,
  d10: 10,
  d12: 12,
  d20: 20,
  d100: 100,
} as const

export const seatBagDieValidator = v.union(
  v.literal("d4"),
  v.literal("d6"),
  v.literal("d8"),
  v.literal("d10"),
  v.literal("d12"),
  v.literal("d20"),
  v.literal("d100"),
)

export const seatCoinFaceValidator = v.union(v.literal("Heads"), v.literal("Tails"))

export const seatRollValidator = v.union(
  v.object({ tool: seatBagDieValidator, value: v.number() }),
  v.object({ tool: v.literal("coin"), value: seatCoinFaceValidator }),
)

export type TableRoll = Infer<typeof seatRollValidator>

export const playerTableValidator = v.object({
  counters: v.optional(v.record(v.string(), v.number())),
  customCounters: v.optional(v.array(customCounterValidator)),
  pokemon: v.optional(pokemonBoardValidator),
  roll: v.optional(seatRollValidator),
  rollHistory: v.optional(v.array(seatRollValidator)),
})

export const tableStateValidator = v.object({
  designations: v.record(v.string(), v.string()),
  players: v.record(v.string(), playerTableValidator),
  turn: v.optional(turnValidator),
  turnGroups: v.optional(turnGroupsValidator),
  modes: v.optional(tableModesValidator),
})

export const tableActionValidator = v.union(
  v.object({
    kind: v.literal("counter.changed"),
    playerId: v.string(),
    counterId: v.string(),
    delta: v.number(),
  }),
  v.object({
    kind: v.literal("customCounter.changed"),
    playerId: v.string(),
    name: v.string(),
    delta: v.number(),
  }),
  v.object({
    kind: v.literal("designation.taken"),
    playerId: v.string(),
    designationId: v.string(),
  }),
  v.object({
    kind: v.literal("designation.released"),
    playerId: v.string(),
    designationId: v.string(),
  }),
  v.object({
    kind: v.literal("pokemon.placed"),
    playerId: v.string(),
    pokemonId: v.string(),
    slot: pokemonSlotValidator,
    card: pokemonCardValidator,
  }),
  v.object({
    kind: v.literal("pokemon.updated"),
    playerId: v.string(),
    pokemonId: v.string(),
    card: pokemonCardValidator,
  }),
  v.object({
    kind: v.literal("pokemon.damaged"),
    playerId: v.string(),
    pokemonId: v.string(),
    delta: v.number(),
    takerPlayerId: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("pokemon.switched"), playerId: v.string(), pokemonId: v.string() }),
  v.object({ kind: v.literal("pokemon.removed"), playerId: v.string(), pokemonId: v.string() }),
  v.object({
    kind: v.literal("pokemon.knockedOut"),
    playerId: v.string(),
    pokemonId: v.string(),
    takerPlayerId: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("pokemon.knockoutUndone"),
    playerId: v.string(),
    knockoutOperationId: v.string(),
  }),
  /** why: sets rather than toggles, so two devices tapping at once agree. */
  v.object({
    kind: v.literal("pokemon.conditionChanged"),
    playerId: v.string(),
    pokemonId: v.string(),
    condition: pokemonConditionValidator,
    on: v.boolean(),
  }),
  /**
   * why: Pokémon Checkup on one Active as a single operation, so its damage, Burn cure, and any knockout land together. The owner's coin is an input so every reducer agrees; without heads the Burn stays.
   */
  v.object({
    kind: v.literal("pokemon.checkedUp"),
    playerId: v.string(),
    pokemonId: v.string(),
    coin: v.optional(coinValidator),
    takerPlayerId: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("roll.recorded"),
    playerId: v.string(),
    roll: seatRollValidator,
  }),
  v.object({
    kind: v.literal("roll.cleared"),
    playerId: v.string(),
  }),
  ...turnActionValidators,
  ...modeActionValidators,
)

export type PokemonSlot = Infer<typeof pokemonSlotValidator>
export type PokemonCard = Infer<typeof pokemonCardValidator>
export type PokemonCondition = Infer<typeof pokemonConditionValidator>
/** why: these turn the card, so a Pokémon holds at most one; Poisoned and Burned stack beside it. */
export const ROTATION_CONDITIONS = [
  "asleep",
  "confused",
  "paralyzed",
] as const satisfies readonly PokemonCondition[]
export const STACKED_CONDITIONS = [
  "poisoned",
  "burned",
] as const satisfies readonly PokemonCondition[]
export const POKEMON_CONDITIONS = [
  ...ROTATION_CONDITIONS,
  ...STACKED_CONDITIONS,
] as const satisfies readonly PokemonCondition[]
export type Coin = Infer<typeof coinValidator>
export type PokemonInPlay = Infer<typeof pokemonValidator>
export type PokemonKnockout = Infer<typeof pokemonKnockoutValidator>
export type PokemonBoard = Infer<typeof pokemonBoardValidator>
export type PlayerTable = Infer<typeof playerTableValidator>
export type CustomCounter = Infer<typeof customCounterValidator>
export type TableState = Infer<typeof tableStateValidator>
export type TableAction = Infer<typeof tableActionValidator>
export type TableActionKind = TableAction["kind"]

export const TABLE_ACTION_KINDS = tableActionValidator.members.map(
  (member) => member.fields.kind.value,
)
export const EMPTY_TABLE: TableState = { designations: {}, players: {} }
const EMPTY_BOARD: PokemonBoard = { bench: [] }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function matches(validator: GenericValidator, value: unknown): boolean {
  switch (validator.kind) {
    case "string":
    case "id":
      return typeof value === "string"
    case "float64":
      return typeof value === "number" && Number.isFinite(value)
    case "boolean":
      return typeof value === "boolean"
    case "null":
      return value === null
    case "literal":
      return value === validator.value
    case "array":
      return Array.isArray(value) && value.every((item) => matches(validator.element, item))
    case "record":
      return (
        isPlainRecord(value) &&
        Object.entries(value).every(
          ([key, item]) => matches(validator.key, key) && matches(validator.value, item),
        )
      )
    case "object": {
      if (!isPlainRecord(value)) return false
      const fields: Record<string, GenericValidator> = validator.fields
      return (
        Object.keys(value).every((key) => key in fields) &&
        Object.entries(fields).every(([key, field]) =>
          value[key] === undefined ? field.isOptional === "optional" : matches(field, value[key]),
        )
      )
    }
    case "union":
      return validator.members.some((member) => matches(member, value))
    default:
      return false
  }
}

export function matchesValidator<V extends GenericValidator>(
  validator: V,
  value: unknown,
): value is Infer<V> {
  return matches(validator, value)
}

export function parseTableState(value: unknown): TableState | undefined {
  return matchesValidator(tableStateValidator, value) ? value : undefined
}

export function playerTableOf(table: TableState, playerId: string): PlayerTable {
  return table.players[playerId] ?? {}
}

export function seatTable(seat: PlayerTable): PlayerTable {
  return {
    ...(seat.counters ? { counters: seat.counters } : {}),
    ...(seat.customCounters?.length ? { customCounters: seat.customCounters } : {}),
    ...(seat.pokemon ? { pokemon: seat.pokemon } : {}),
    ...(seat.roll ? { roll: seat.roll } : {}),
    ...(seat.rollHistory?.length ? { rollHistory: seat.rollHistory } : {}),
  }
}

const CONTROL_CHARACTERS = /\p{Cc}/gu

export function customCounterName(raw: string): string | undefined {
  const name = raw.replace(CONTROL_CHARACTERS, "").replace(/\s+/g, " ").trim()
  return name.length > 0 && name.length <= MAX_CUSTOM_COUNTER_NAME_LENGTH ? name : undefined
}

/** why: a named counter's name is part of its stored change's identity, so padding a client sent must not reach it. */
export function normalizedTableAction(action: TableAction): TableAction {
  if (action.kind !== "customCounter.changed") return action
  const name = customCounterName(action.name)
  return name === undefined || name === action.name ? action : { ...action, name }
}

const sameName = (left: string, right: string) =>
  left.localeCompare(right, undefined, { sensitivity: "accent" }) === 0

export function customCounterId(name: string) {
  return `${CUSTOM_COUNTER_PREFIX}${name}`
}

export function findCustomCounter(player: PlayerTable, name: string): CustomCounter | undefined {
  return player.customCounters?.find((counter) => sameName(counter.name, name))
}

export function customCounterNameOf(counterId: string): string | undefined {
  return counterId.startsWith(CUSTOM_COUNTER_PREFIX)
    ? counterId.slice(CUSTOM_COUNTER_PREFIX.length)
    : undefined
}

export function loggedCounterId(action: TableAction): string | undefined {
  if (action.kind === "counter.changed") return action.counterId
  return action.kind === "customCounter.changed" ? customCounterId(action.name) : undefined
}

export function sameLoggedCounters() {
  const names: string[] = []
  return (counterId: string) => {
    const name = customCounterNameOf(counterId)
    if (name === undefined) return counterId
    const known = names.find((seen) => sameName(seen, name))
    if (known === undefined) names.push(name)
    return customCounterId(known ?? name)
  }
}

export function loggedCounterValue(player: PlayerTable | undefined, counterId: string): number {
  const name = customCounterNameOf(counterId)
  if (name === undefined) return player?.counters?.[counterId] ?? 0
  return (player && findCustomCounter(player, name)?.value) ?? 0
}

export function counterValue(table: TableState, playerId: string, counterId: string): number {
  return playerTableOf(table, playerId).counters?.[counterId] ?? 0
}

export function holdsDesignation(
  table: TableState,
  designation: DesignationDefinition,
  playerId: string,
): boolean {
  return designation.exclusive === false
    ? counterValue(table, playerId, designation.id) === 1
    : table.designations[designation.id] === playerId
}

export function pokemonBoardOf(table: TableState, playerId: string): PokemonBoard {
  return playerTableOf(table, playerId).pokemon ?? EMPTY_BOARD
}

export function remainingHp(pokemon: Pick<PokemonInPlay, "hp" | "damage">): number {
  return Math.max(0, pokemon.hp - pokemon.damage)
}

export function findPokemon(
  board: PokemonBoard,
  pokemonId: string,
): { pokemon: PokemonInPlay; slot: PokemonSlot } | undefined {
  if (board.active?.id === pokemonId) return { pokemon: board.active, slot: "active" }
  const benched = board.bench.find((pokemon) => pokemon.id === pokemonId)
  return benched ? { pokemon: benched, slot: "bench" } : undefined
}

export function tableHasState(table: TableState | undefined): boolean {
  if (!table) return false
  return (
    Object.keys(table.designations).length > 0 ||
    Object.values(table.players).some(
      (player) =>
        Object.values(player.counters ?? {}).some((value) => value !== 0) ||
        (player.customCounters?.length ?? 0) > 0 ||
        player.pokemon?.active !== undefined ||
        (player.pokemon?.bench.length ?? 0) > 0,
    )
  )
}

/** why: prize counts come from names, since TCGdex suffix and stage fields are uneven. 3: Mega ex, VMAX, V-UNION, TAG TEAM. 2: ex, EX (including XY Megas), GX, V, VSTAR, LEGEND. 1: everything else. */
export function pokemonPrizeValue(name: string): 1 | 2 | 3 {
  const trimmed = name.trim()
  if (
    /^Mega\s.+\sex$/.test(trimmed) ||
    /\s(VMAX|V-UNION)$/.test(trimmed) ||
    /\s&\s.+\sGX$/.test(trimmed)
  )
    return 3
  if (/\s(ex|EX|GX|V|VSTAR|LEGEND)$/.test(trimmed)) return 2
  return 1
}

export function pokemonCardFromCatalog(card: {
  cardId: string
  name: string
  facets: readonly { key: string; value: string }[]
}): Omit<PokemonCard, "hp"> & { hp?: number } {
  const hp = Number(card.facets.find((facet) => facet.key === POKEMON_HP_FACET)?.value)
  return {
    cardId: card.cardId,
    name: card.name,
    prizes: pokemonPrizeValue(card.name),
    ...(Number.isInteger(hp) && hp > 0 && hp <= MAX_POKEMON_HP ? { hp } : {}),
  }
}

function isWholeNumber(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max
}

function isValidCard(card: PokemonCard) {
  return (
    isWholeNumber(card.hp, 1, MAX_POKEMON_HP) &&
    isWholeNumber(card.prizes, 1, 3) &&
    (card.cardId === undefined ||
      (card.cardId.length > 0 && card.cardId.length <= MAX_POKEMON_CARD_ID_LENGTH)) &&
    (card.name === undefined || card.name.length <= MAX_POKEMON_NAME_LENGTH)
  )
}

function isNonZeroStep(delta: number, max: number) {
  return Number.isInteger(delta) && delta !== 0 && Math.abs(delta) <= max
}

export type TableContext = {
  rules: TableDefinition
  operationId: string
  lifeOf: (playerId: string) => number | undefined
  now?: number
  nextTurnSeat?: (from: string) => string | undefined
}

export type TableChange = {
  table: TableState
  life: { playerId: string; delta: number }[]
}

function withPlayer(table: TableState, playerId: string, player: PlayerTable): TableState {
  return { ...table, players: { ...table.players, [playerId]: player } }
}

function withBoard(table: TableState, playerId: string, board: PokemonBoard): TableState {
  return withPlayer(table, playerId, { ...playerTableOf(table, playerId), pokemon: board })
}

function withoutPokemon(board: PokemonBoard, pokemonId: string): PokemonBoard {
  if (board.active?.id !== pokemonId)
    return { ...board, bench: board.bench.filter((pokemon) => pokemon.id !== pokemonId) }
  const { active: _removed, ...rest } = board
  return rest
}

function withConditions(
  pokemon: PokemonInPlay,
  conditions: Partial<Record<PokemonCondition, boolean>>,
  kept: readonly PokemonCondition[] = POKEMON_CONDITIONS,
): PokemonInPlay {
  const {
    poisoned: _poisoned,
    burned: _burned,
    asleep: _asleep,
    confused: _confused,
    paralyzed: _paralyzed,
    ...rest
  } = pokemon
  return {
    ...rest,
    ...Object.fromEntries(
      kept.filter((condition) => conditions[condition]).map((condition) => [condition, true]),
    ),
  }
}

function isConditioned(pokemon: PokemonInPlay) {
  return POKEMON_CONDITIONS.some((condition) => pokemon[condition] === true)
}

function replacePokemon(board: PokemonBoard, next: PokemonInPlay): PokemonBoard {
  return board.active?.id === next.id
    ? { ...board, active: next }
    : { ...board, bench: board.bench.map((pokemon) => (pokemon.id === next.id ? next : pokemon)) }
}

export function tableRelatedSeatId(action: TableAction, actor: PlayerTable) {
  if (
    action.kind === "pokemon.knockedOut" ||
    action.kind === "pokemon.damaged" ||
    action.kind === "pokemon.checkedUp"
  )
    return action.takerPlayerId
  if (action.kind === "pokemon.knockoutUndone") return actor.pokemon?.lastKnockout?.takerPlayerId
  if (action.kind === "turn.passed" || action.kind === "turn.set") return action.toPlayerId
  if (action.kind === "turn.priority") return action.toPlayerId
  return undefined
}

/** why: one reducer for local games, the connected overlay, and the Convex mutation, so every device lands on the same table. Returns null for a rejected action and the same table for a no-op. */
export function applyTableAction(
  table: TableState,
  action: TableAction,
  context: TableContext,
): TableChange | null {
  const { rules } = context
  const unchanged = { table, life: [] }
  if (context.lifeOf(action.playerId) === undefined) return null

  if (isTurnAction(action)) {
    const turn = applyTurnAction(table.turn, action, {
      operationId: context.operationId,
      now: context.now ?? Date.now(),
      isSeat: (playerId) => context.lifeOf(playerId) !== undefined,
      groups: table.turnGroups,
      nextSeat: context.nextTurnSeat,
    })
    if (turn === null) return null
    if (turn === table.turn) return unchanged
    const { turn: _before, ...rest } = table
    return { table: turn ? { ...rest, turn } : rest, life: [] }
  }

  if (isModeAction(action)) {
    const modes = applyModeAction(table.modes, action, {
      turn: table.turn,
      now: context.now ?? Date.now(),
      operationId: context.operationId,
    })
    if (modes === null) return null
    return modes === table.modes ? unchanged : { table: { ...table, modes }, life: [] }
  }

  if (action.kind === "roll.recorded") {
    if (!isValidSeatRoll(action.roll)) return null
    const player = playerTableOf(table, action.playerId)
    const rollHistory = [action.roll, ...(player.rollHistory ?? [])].slice(
      0,
      MAX_TABLE_ROLL_HISTORY,
    )
    return {
      table: withPlayer(table, action.playerId, {
        ...player,
        roll: action.roll,
        rollHistory,
      }),
      life: [],
    }
  }

  if (action.kind === "roll.cleared") {
    const player = playerTableOf(table, action.playerId)
    if (player.roll === undefined) return unchanged
    const { roll: _cleared, ...rest } = player
    return {
      table: withPlayer(table, action.playerId, rest),
      life: [],
    }
  }

  if (action.kind === "counter.changed") {
    const counter = rules.counters.find(({ id }) => id === action.counterId)
    if (!counter || !isNonZeroStep(action.delta, counter.max)) return null
    const current = counterValue(table, action.playerId, counter.id)
    const next = Math.max(0, Math.min(counter.max, current + action.delta))
    if (next === current) return unchanged
    const seats = counter.shared
      ? turnGroupOf(table.turnGroups, action.playerId)
      : [action.playerId]
    return {
      table: seats.reduce((after, playerId) => {
        const player = playerTableOf(after, playerId)
        return withPlayer(after, playerId, {
          ...player,
          counters: { ...player.counters, [counter.id]: next },
        })
      }, table),
      life: [],
    }
  }

  if (action.kind === "customCounter.changed") {
    const name = customCounterName(action.name)
    if (!rules.customCounters || !name || !isNonZeroStep(action.delta, MAX_CUSTOM_COUNTER))
      return null
    const player = playerTableOf(table, action.playerId)
    const existing = player.customCounters ?? []
    const index = existing.findIndex((counter) => sameName(counter.name, name))
    const current = existing[index]?.value ?? 0
    const next = Math.max(0, Math.min(MAX_CUSTOM_COUNTER, current + action.delta))
    if (next === current) return unchanged
    if (index < 0 && existing.length >= MAX_CUSTOM_COUNTERS) return null
    const customCounters =
      index < 0
        ? [...existing, { name, value: next }]
        : next === 0
          ? existing.filter((_, at) => at !== index)
          : existing.map((counter, at) => (at === index ? { ...counter, value: next } : counter))
    const { customCounters: _before, ...rest } = player
    return {
      table: withPlayer(table, action.playerId, {
        ...rest,
        ...(customCounters.length ? { customCounters } : {}),
      }),
      life: [],
    }
  }

  if (action.kind === "designation.taken" || action.kind === "designation.released") {
    const designation = rules.designations.find(({ id }) => id === action.designationId)
    if (!designation) return null
    const taken = action.kind === "designation.taken"
    if (holdsDesignation(table, designation, action.playerId) === taken) return unchanged
    if (designation.exclusive === false) {
      const player = playerTableOf(table, action.playerId)
      const { [designation.id]: _released, ...counters } = player.counters ?? {}
      return {
        table: withPlayer(table, action.playerId, {
          ...player,
          counters: taken ? { ...counters, [designation.id]: 1 } : counters,
        }),
        life: [],
      }
    }
    if (taken) {
      return {
        table: {
          ...table,
          designations: { ...table.designations, [action.designationId]: action.playerId },
        },
        life: [],
      }
    }
    const { [action.designationId]: _released, ...designations } = table.designations
    return { table: { ...table, designations }, life: [] }
  }

  const pokemonRules = rules.pokemon
  if (!pokemonRules) return null
  const board = pokemonBoardOf(table, action.playerId)

  if (action.kind === "pokemon.knockoutUndone") {
    const knockout = board.lastKnockout
    if (knockout?.operationId !== action.knockoutOperationId) return null
    if (findPokemon(board, knockout.pokemon.id)) return null
    const { lastKnockout: _undone, ...rest } = board
    const restored: PokemonBoard | null =
      knockout.slot === "active" && !rest.active
        ? { ...rest, active: knockout.pokemon }
        : rest.bench.length < pokemonRules.benchSize
          ? { ...rest, bench: [...rest.bench, withConditions(knockout.pokemon, {})] }
          : null
    if (!restored) return null
    return {
      table: withBoard(table, action.playerId, restored),
      life:
        knockout.takerPlayerId && knockout.prizesTaken > 0
          ? [{ playerId: knockout.takerPlayerId, delta: knockout.prizesTaken }]
          : [],
    }
  }

  if (action.kind === "pokemon.placed") {
    if (!POKEMON_ID.test(action.pokemonId) || !isValidCard(action.card)) return null
    if (findPokemon(board, action.pokemonId)) return null
    const pokemon: PokemonInPlay = { ...action.card, id: action.pokemonId, damage: 0 }
    if (action.slot === "active") {
      if (board.active) return null
      return { table: withBoard(table, action.playerId, { ...board, active: pokemon }), life: [] }
    }
    if (board.bench.length >= pokemonRules.benchSize) return null
    return {
      table: withBoard(table, action.playerId, { ...board, bench: [...board.bench, pokemon] }),
      life: [],
    }
  }

  const found = findPokemon(board, action.pokemonId)
  if (!found) return null
  const { pokemon, slot } = found

  if (action.kind === "pokemon.updated") {
    if (!isValidCard(action.card)) return null
    if (action.card.hp <= pokemon.damage) return null
    // why: this must match CARDLESS_POKEMON in src/components/pokemon/pokemonCardLayout.ts; if that changes, a first card clears Poison and Burn again.
    const cardless = pokemon.hp === MAX_POKEMON_HP && pokemon.cardId === undefined
    const evolved =
      !cardless && (action.card.cardId !== pokemon.cardId || action.card.name !== pokemon.name)
    const next = withConditions(
      { ...action.card, id: pokemon.id, damage: pokemon.damage },
      evolved ? {} : pokemon,
    )
    return { table: withBoard(table, action.playerId, replacePokemon(board, next)), life: [] }
  }

  if (action.kind === "pokemon.damaged") {
    if (!isNonZeroStep(action.delta, MAX_POKEMON_DAMAGE)) return null
    const damage = Math.max(0, Math.min(MAX_POKEMON_DAMAGE, pokemon.damage + action.delta))
    if (damage === pokemon.damage) return unchanged
    // why: lethal damage is judged against the damage already on the table, so two devices adding damage at once still knock the Pokémon out.
    if (action.delta > 0 && damage >= pokemon.hp)
      return knockOut(table, action.playerId, board, found, action.takerPlayerId, context)
    return {
      table: withBoard(table, action.playerId, replacePokemon(board, { ...pokemon, damage })),
      life: [],
    }
  }

  if (action.kind === "pokemon.switched") {
    if (slot !== "bench") return null
    const retreated = board.active && withConditions(board.active, {})
    const bench = retreated
      ? board.bench.map((benched) => (benched.id === pokemon.id ? retreated : benched))
      : board.bench.filter((benched) => benched.id !== pokemon.id)
    return {
      table: withBoard(table, action.playerId, { ...board, active: pokemon, bench }),
      life: [],
    }
  }

  if (action.kind === "pokemon.removed")
    return { table: withBoard(table, action.playerId, withoutPokemon(board, pokemon.id)), life: [] }

  if (action.kind === "pokemon.conditionChanged") {
    if (slot !== "active") return null
    if ((pokemon[action.condition] === true) === action.on) return unchanged
    const rotation =
      action.on && ROTATION_CONDITIONS.some((condition) => condition === action.condition)
    const active = withConditions(pokemon, {
      ...pokemon,
      ...(rotation ? { asleep: false, confused: false, paralyzed: false } : {}),
      [action.condition]: action.on,
    })
    return { table: withBoard(table, action.playerId, { ...board, active }), life: [] }
  }

  if (action.kind === "pokemon.checkedUp") {
    if (slot !== "active") return null
    const checkupDamage =
      (pokemon.poisoned ? POISON_CHECKUP_DAMAGE : 0) + (pokemon.burned ? BURN_CHECKUP_DAMAGE : 0)
    if (checkupDamage === 0) return unchanged
    const damage = Math.min(MAX_POKEMON_DAMAGE, pokemon.damage + checkupDamage)
    if (damage >= pokemon.hp)
      return knockOut(table, action.playerId, board, found, action.takerPlayerId, context)
    const active = withConditions(
      { ...pokemon, damage },
      { ...pokemon, burned: pokemon.burned && action.coin !== "heads" },
    )
    return { table: withBoard(table, action.playerId, { ...board, active }), life: [] }
  }

  return knockOut(table, action.playerId, board, found, action.takerPlayerId, context)
}

// why: the board keeps the Pokémon as it stood before the knockout, so undo puts it back with its earlier damage.
function knockOut(
  table: TableState,
  playerId: string,
  board: PokemonBoard,
  { pokemon, slot }: { pokemon: PokemonInPlay; slot: PokemonSlot },
  taker: string | undefined,
  context: TableContext,
): TableChange | null {
  if (taker !== undefined && taker === playerId) return null
  const takerLife = taker === undefined ? undefined : context.lifeOf(taker)
  if (taker !== undefined && takerLife === undefined) return null
  const prizesTaken = Math.min(pokemon.prizes, Math.max(0, takerLife ?? 0))
  const knockout: PokemonKnockout = {
    operationId: context.operationId,
    pokemon,
    slot,
    ...(taker === undefined ? {} : { takerPlayerId: taker }),
    prizesTaken,
  }
  return {
    table: withBoard(table, playerId, {
      ...withoutPokemon(board, pokemon.id),
      lastKnockout: knockout,
    }),
    life: taker !== undefined && prizesTaken > 0 ? [{ playerId: taker, delta: -prizesTaken }] : [],
  }
}

function isValidPokemon(pokemon: PokemonInPlay) {
  return (
    POKEMON_ID.test(pokemon.id) &&
    isValidCard(pokemon) &&
    isWholeNumber(pokemon.damage, 0, MAX_POKEMON_DAMAGE) &&
    ROTATION_CONDITIONS.filter((condition) => pokemon[condition] === true).length <= 1
  )
}

function isValidBoard(
  board: PokemonBoard,
  owner: string,
  rules: PokemonBoardDefinition,
  playerIds: ReadonlySet<string>,
) {
  const inPlay = [...(board.active ? [board.active] : []), ...board.bench]
  const knockout = board.lastKnockout
  const ids = new Set(inPlay.map(({ id }) => id))
  return (
    board.bench.length <= rules.benchSize &&
    ids.size === inPlay.length &&
    inPlay.every(isValidPokemon) &&
    !board.bench.some(isConditioned) &&
    (knockout === undefined ||
      (OPERATION_ID.test(knockout.operationId) &&
        isValidPokemon(knockout.pokemon) &&
        (knockout.slot === "active" || !isConditioned(knockout.pokemon)) &&
        !ids.has(knockout.pokemon.id) &&
        isWholeNumber(knockout.prizesTaken, 0, knockout.pokemon.prizes) &&
        (knockout.takerPlayerId === undefined
          ? knockout.prizesTaken === 0
          : knockout.takerPlayerId !== owner && playerIds.has(knockout.takerPlayerId))))
  )
}

export function isValidTableSnapshot(
  table: TableState,
  rules: TableDefinition,
  playerIds: ReadonlySet<string>,
): boolean {
  return (
    (table.turn === undefined || isValidTurn(table.turn, playerIds)) &&
    (table.modes === undefined || isValidModes(table.modes, playerIds)) &&
    (table.turnGroups === undefined || isValidTurnGroups(table.turnGroups, playerIds)) &&
    Object.entries(table.designations).every(
      ([designationId, holder]) =>
        rules.designations.some(
          ({ id, exclusive }) => id === designationId && exclusive !== false,
        ) && playerIds.has(holder),
    ) &&
    Object.entries(table.players).every(
      ([playerId, player]) =>
        playerIds.has(playerId) &&
        Object.entries(player.counters ?? {}).every(([counterId, value]) => {
          const counter = rules.counters.find(({ id }) => id === counterId)
          if (counter) return isWholeNumber(value, 0, counter.max)
          return (
            value === 1 &&
            rules.designations.some(({ id, exclusive }) => id === counterId && exclusive === false)
          )
        }) &&
        isValidCustomCounters(player.customCounters, rules) &&
        (player.roll === undefined || isValidSeatRoll(player.roll)) &&
        (player.rollHistory === undefined ||
          (player.rollHistory.length <= MAX_TABLE_ROLL_HISTORY &&
            player.rollHistory.every(isValidSeatRoll))) &&
        (player.pokemon === undefined ||
          (rules.pokemon !== undefined &&
            isValidBoard(player.pokemon, playerId, rules.pokemon, playerIds))),
    )
  )
}

function isValidSeatRoll(roll: TableRoll): boolean {
  if (roll.tool === "coin") return roll.value === "Heads" || roll.value === "Tails"
  return isWholeNumber(roll.value, 1, SEAT_DIE_SIDES[roll.tool])
}

function isValidCustomCounters(
  counters: readonly CustomCounter[] | undefined,
  rules: TableDefinition,
) {
  if (counters === undefined) return true
  return (
    rules.customCounters === true &&
    counters.length <= MAX_CUSTOM_COUNTERS &&
    counters.every(
      ({ name, value }, index) =>
        customCounterName(name) === name &&
        isWholeNumber(value, 1, MAX_CUSTOM_COUNTER) &&
        !counters.slice(0, index).some((earlier) => sameName(earlier.name, name)),
    )
  )
}

export function remapTableState(table: TableState, idOf: (playerId: string) => string): TableState {
  return {
    ...(table.turn ? { turn: remapTurn(table.turn, idOf) } : {}),
    ...(table.modes ? { modes: remapModes(table.modes, idOf) } : {}),
    ...(table.turnGroups ? { turnGroups: table.turnGroups.map((group) => group.map(idOf)) } : {}),
    designations: Object.fromEntries(
      Object.entries(table.designations).map(([designationId, holder]) => [
        designationId,
        idOf(holder),
      ]),
    ),
    players: Object.fromEntries(
      Object.entries(table.players).map(([playerId, player]) => {
        const knockout = player.pokemon?.lastKnockout
        return [
          idOf(playerId),
          knockout?.takerPlayerId && player.pokemon
            ? {
                ...player,
                pokemon: {
                  ...player.pokemon,
                  lastKnockout: { ...knockout, takerPlayerId: idOf(knockout.takerPlayerId) },
                },
              }
            : player,
        ]
      }),
    ),
  }
}

export function tableForVersion(table: TableState, tableVersion = 1): TableState {
  if (tableVersion >= TABLE_VERSION) return table
  const { modes, turn, turnGroups, ...beforeTurns } = table
  const turns = tableVersion >= TURN_TABLE_VERSION
  const counters = tableVersion >= CUSTOM_COUNTER_TABLE_VERSION
  const rolls = tableVersion >= ROLL_TABLE_VERSION
  const conditions = tableVersion >= 2 ? (["poisoned", "burned"] as const) : []
  return {
    ...(turn && turns ? { turn } : {}),
    ...(turnGroups && turns ? { turnGroups } : {}),
    ...(modes && tableVersion >= MODES_TABLE_VERSION ? { modes } : {}),
    ...beforeTurns,
    players: Object.fromEntries(
      Object.entries(table.players).map(
        ([playerId, { customCounters, roll, rollHistory, ...older }]) => {
          const player: PlayerTable = {
            ...older,
            ...(counters && customCounters ? { customCounters } : {}),
            ...(rolls && roll ? { roll } : {}),
            ...(rolls && rollHistory ? { rollHistory } : {}),
          }
          const board = player.pokemon
          if (!board) return [playerId, player]
          const { active, lastKnockout, ...rest } = board
          const pokemon: PokemonBoard = {
            ...rest,
            ...(active ? { active: withConditions(active, active, conditions) } : {}),
            ...(lastKnockout
              ? {
                  lastKnockout: {
                    ...lastKnockout,
                    pokemon: withConditions(lastKnockout.pokemon, lastKnockout.pokemon, conditions),
                  },
                }
              : {}),
          }
          return [playerId, { ...player, pokemon }]
        },
      ),
    ),
  }
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (isPlainRecord(value))
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`
  return JSON.stringify(value)
}

/** why: a replayed operation must carry the exact action it was first sent with; key order and absent optional fields do not change the identity. */
export function tableActionIdentity(action: TableAction): string {
  return canonicalJson(action)
}

export function tableActionDelta(action: TableAction): number | undefined {
  return action.kind === "counter.changed" ||
    action.kind === "customCounter.changed" ||
    action.kind === "pokemon.damaged"
    ? action.delta
    : undefined
}
