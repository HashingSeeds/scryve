import { DEFAULT_DECK_GAME } from "./deckGames"
import {
  applyLifeChange,
  commanderClaimLands,
  commanderField,
  commanderLethalDamage,
  confirmCommanderClaim,
  controlsSeat,
  isCommanderDamageDelta,
  isCommanderFormat,
  isCommanderSlot,
  isLifeDelta,
  isSameCommanderClaim,
  isSameLifeChange,
  MAX_COMMANDER_DAMAGE,
  PARTNER_COMMANDER,
  type CommanderClaimRequest,
  type CommanderSlot,
  type LifeChangeRequest,
  type SeatActor,
  type LifeEditing,
  type SeatOwner,
  type SeatWrite,
} from "./gameRules"
import type { GameWriteErrorCode } from "./gameWriteErrors"
import { nameFailsGate } from "./nameFilter"
import { commanderOutState, outReason, type CommanderTotal, type OutState } from "./outReason"
import { systemDefinition, tableRules, variantCounter } from "./systems"
import {
  applyTableAction,
  normalizedTableAction,
  seatTable,
  loggedCounterId,
  loggedCounterValue,
  tableActionDelta,
  tableActionIdentity,
  tableRelatedSeatId,
  type PlayerTable,
  type PokemonCard,
  type TableAction,
  type TableState,
} from "./table"
import { isModeAction } from "./tableModes"
import { isTeamVariant } from "./teamVariants"
import type { GameVariant } from "./treachery"
import { isTurnAction, nextTurnSeat, startedByChange, type Turn } from "./turns"
import { teammatesOf, teamTableRules } from "./twoHeadedGiant"
import type { Doc } from "../_generated/dataModel"

export interface EngineError {
  readonly kind: "rejected"
  readonly code?: GameWriteErrorCode
  readonly message: string
}

export const isEngineError = (value: unknown): value is EngineError =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === "rejected"

export const rejected = (message: string): EngineError => ({ kind: "rejected", message })

const writeError = (code: GameWriteErrorCode, message: string): EngineError => ({
  kind: "rejected",
  code,
  message,
})

const MISMATCH = writeError(
  "sync_operation_mismatch",
  "Operation identifier was reused with different data",
)

export const engineGameOf = (
  game: Pick<
    Doc<"games">,
    | "status"
    | "system"
    | "game"
    | "format"
    | "ruleset"
    | "designations"
    | "lifeEditing"
    | "turn"
    | "turnGroups"
    | "modes"
    | "variant"
  >,
): EngineGame => ({
  status: game.status,
  system: game.system ?? game.game ?? DEFAULT_DECK_GAME,
  format: game.format ?? game.ruleset,
  designations: game.designations ?? {},
  ...(game.lifeEditing ? { lifeEditing: game.lifeEditing } : {}),
  ...(game.turn ? { turn: game.turn } : {}),
  ...(game.turnGroups ? { turnGroups: game.turnGroups } : {}),
  ...(game.modes ? { modes: game.modes } : {}),
  ...(game.variant ? { variant: game.variant } : {}),
})

export interface EngineGame {
  status: string
  system: unknown
  format: string | undefined
  designations: TableState["designations"]
  lifeEditing?: LifeEditing
  turn?: Turn
  turnGroups?: TableState["turnGroups"]
  modes?: TableState["modes"]
  variant?: GameVariant
}

export interface EngineSeat extends SeatOwner, PlayerTable {
  id: string
  currentLife: number
  eventCount?: number
  lastWrite?: SeatWrite
}

export interface CommanderPair {
  fromPlayerId: string
  toPlayerId: string
  commander?: CommanderSlot
}

export interface GameEventRecord {
  playerId: string
  operationId: string
  kind: string
  delta?: number
  fromPlayerId?: string
  toPlayerId?: string
  commander?: CommanderSlot
  claimOperationId?: string
  actorUserId?: string
  actorPlayerId?: string
  deviceId?: string
  clientCreatedAt: number
  serverCreatedAt: number
  undoOfOperationId?: string
  actionIdentity?: string
}

export type ClaimStatus = "pending" | "confirmed" | "declined"

export interface CommanderClaimRecord extends CommanderPair {
  operationId: string
  resolutionOperationId?: string
  delta: number
  status: ClaimStatus
  actorUserId?: string
  actorPlayerId?: string
  deviceId?: string
  clientCreatedAt: number
  createdAt: number
  resolvedAt?: number
  resolvedByUserId?: string
  resolvedByPlayerId?: string
}

export interface SeatPatch {
  currentLife?: number
  eventCount?: number
  lastEventAt?: number
  lastWrite?: SeatWrite
  counters?: PlayerTable["counters"]
  customCounters?: PlayerTable["customCounters"]
  pokemon?: PlayerTable["pokemon"]
  roll?: PlayerTable["roll"]
  rollHistory?: PlayerTable["rollHistory"]
}

export type GameChange =
  | { kind: "seat.patch"; seatId: string; patch: SeatPatch }
  | { kind: "event.insert"; event: GameEventRecord }
  | { kind: "claim.insert"; claim: CommanderClaimRecord }
  | {
      kind: "claim.patch"
      operationId: string
      patch: Partial<
        Pick<
          CommanderClaimRecord,
          | "status"
          | "resolutionOperationId"
          | "resolvedAt"
          | "resolvedByUserId"
          | "resolvedByPlayerId"
        >
      >
    }
  | (CommanderPair & { kind: "pair.put"; total: number; updatedAt: number })
  | { kind: "designations.set"; designations: TableState["designations"] }
  | { kind: "turn.set"; turn: Turn | undefined }
  | { kind: "modes.set"; modes: TableState["modes"] }

export interface WriteRequest {
  operationId: string
  deviceId: string
  clientCreatedAt: number
  tappedAt?: number
}

export type ClaimDecision = "confirmed" | "declined"

export type GameWrite =
  | (WriteRequest & { kind: "life"; playerId: string; delta: number; undoOf?: string })
  | (WriteRequest & { kind: "table"; action: TableAction; undoOf?: string })
  | (WriteRequest & {
      kind: "commander.claim"
      fromPlayerId: string
      toPlayerId: string
      commander?: number
      delta: number
      commanderLimit?: number
      undoOf?: string
    })
  | (WriteRequest & {
      kind: "commander.resolve"
      decision: ClaimDecision
      resolutionOperationId?: string
    })

type WriteOf<Kind extends GameWrite["kind"]> = Extract<GameWrite, { kind: Kind }>

export interface GameAck {
  operationId: string
  deduplicated: boolean
  status?: ClaimStatus
  currentLife?: number
  total?: number
}

export type GameWriteResult = { ok: true; ack: GameAck } | { ok: false; error: EngineError }

export type Read<T> = T | Promise<T>

/**
 * why: reads only see this game. `beforeNewWrite` runs once a write is known not to be a
 * retry, so a retry never spends the rate limit.
 */
export interface GameStore {
  readonly game: EngineGame
  seat(id: string): Read<EngineSeat | undefined>
  event(operationId: string): Read<GameEventRecord | undefined>
  undoneBy(operationId: string): Read<GameEventRecord | undefined>
  claim(operationId: string): Read<CommanderClaimRecord | undefined>
  pairTotal(pair: CommanderPair): Read<number>
  seats(): Read<readonly EngineSeat[]>
  commanderTotals(): Read<readonly CommanderTotal[]>
  isMember(): Read<boolean>
  beforeNewWrite?(): Read<void>
  apply(changes: readonly GameChange[]): Read<void>
}

export type GameSteps<Result> = Generator<Read<unknown>, Result, never>

function* read<T>(answer: Read<T>): Generator<Read<T>, T, T> {
  return yield answer
}

export function runSync<Result>(steps: GameSteps<Result>): Result {
  let step = steps.next()
  // why: each answer goes back to the read that yielded it, a pairing TypeScript can't follow.
  while (!step.done) {
    if (step.value instanceof Promise)
      throw new Error("A synchronous game store returned a promise")
    step = steps.next(step.value as never)
  }
  return step.value
}

export async function runAsync<Result>(steps: GameSteps<Result>): Promise<Result> {
  let step = steps.next()
  while (!step.done) step = steps.next((await step.value) as never)
  return step.value
}

export type RetryMatch = "new" | "duplicate" | EngineError

export const checkOperationId = (operationId: string) =>
  /^[A-Za-z0-9_-]{16,128}$/.test(operationId)
    ? null
    : writeError("invalid_operation_id", "Invalid operation identifier")

export const checkDeviceId = (deviceId: string) =>
  /^[A-Za-z0-9_-]{8,128}$/.test(deviceId)
    ? null
    : writeError("invalid_device_id", "Invalid device identifier")

export const checkClientCreatedAt = (clientCreatedAt: number) =>
  Number.isSafeInteger(clientCreatedAt) && clientCreatedAt >= 0
    ? null
    : writeError("invalid_client_timestamp", "Invalid client timestamp")

const checkWrite = ({ operationId, deviceId, clientCreatedAt }: WriteRequest) =>
  checkOperationId(operationId) ?? checkDeviceId(deviceId) ?? checkClientCreatedAt(clientCreatedAt)

const checkActive = (game: Pick<EngineGame, "status">) =>
  game.status === "active" ? null : writeError("game_not_active", "Game is not active")

export function rejectRequest(write: GameWrite): EngineError | null {
  if (write.kind === "life")
    return (
      (write.undoOf === undefined ? null : checkOperationId(write.undoOf)) ??
      (isLifeDelta(write.delta)
        ? null
        : writeError(
            "invalid_life_delta",
            "Life delta must be a non-zero whole number from -999999 to 999999",
          )) ??
      checkWrite(write)
    )
  if (write.kind === "table")
    return (write.undoOf === undefined ? null : checkOperationId(write.undoOf)) ?? checkWrite(write)
  if (write.kind === "commander.claim")
    return (
      (write.undoOf === undefined ? null : checkOperationId(write.undoOf)) ??
      (isCommanderDamageDelta(write.delta)
        ? null
        : rejected(
            `Commander damage delta must be a non-zero whole number from -${MAX_COMMANDER_DAMAGE} to ${MAX_COMMANDER_DAMAGE}`,
          )) ??
      (isCommanderSlot(write.commander)
        ? null
        : rejected("Commander must be omitted for the first commander or 1 for the partner")) ??
      checkWrite(write) ??
      (write.fromPlayerId === write.toPlayerId
        ? rejected("A commander cannot damage itself")
        : null)
    )
  return (
    checkOperationId(write.operationId) ??
    (write.resolutionOperationId === undefined
      ? null
      : checkOperationId(write.resolutionOperationId)) ??
    checkDeviceId(write.deviceId) ??
    checkClientCreatedAt(write.clientCreatedAt)
  )
}

export const rejectForGame = (game: Pick<EngineGame, "system" | "format">, write: GameWrite) =>
  (write.kind === "commander.claim" || write.kind === "commander.resolve") &&
  !isCommanderFormat(game.system, game.format)
    ? rejected("Commander damage is only available in Commander games")
    : null

const failed = (error: EngineError): GameWriteResult => ({ ok: false, error })

const acknowledged = (ack: GameAck): GameWriteResult => ({ ok: true, ack })

// why: a game where anyone can edit still turns away accounts that hold no seat in it.
function* editableSeat(
  store: GameStore,
  id: string,
  actor: SeatActor,
  message = "Seat-owner permission required",
  anyoneMay = true,
) {
  const seat = yield* read(store.seat(id))
  if (seat && controlsSeat(seat, actor)) return seat
  if (seat && anyoneMay && store.game.lifeEditing === "anyone" && (yield* read(store.isMember())))
    return seat
  return writeError("seat_owner_required", message)
}

function* admitNewWrite(store: GameStore) {
  yield* read(store.beforeNewWrite?.())
}

export function* writeGame(
  store: GameStore,
  identity: Omit<SeatActor, "deviceId">,
  write: GameWrite,
  now: number,
): GameSteps<GameWriteResult> {
  const invalid = rejectRequest(write) ?? rejectForGame(store.game, write)
  if (invalid) return failed(invalid)
  const actor = { ...identity, deviceId: write.deviceId }
  const lastWrite = withLastWrite(store, {
    ...(actor.userId === undefined ? {} : { actorUserId: actor.userId }),
    ...(actor.playerId === undefined ? {} : { actorPlayerId: actor.playerId }),
    deviceId: actor.deviceId,
    ...(isTapTime(write.tappedAt) ? { tappedAt: write.tappedAt } : {}),
  })
  const turned =
    write.kind === "table" && isTurnAction(write.action)
      ? lastWrite
      : withTurnStarted(lastWrite, now)
  const stamped = yield* withSharedTeam(turned)
  if (write.kind === "life") return yield* writeLife(stamped, actor, write, now)
  if (write.kind === "table") return yield* writeTable(stamped, actor, write, now)
  if (write.kind === "commander.claim") return yield* writeClaim(stamped, actor, write, now)
  return yield* writeResolution(stamped, actor, write, now)
}

const isTapTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0

// why: every seat a write touches names that write, replacing the last one, so a seat never pairs an older tap with a newer change.
function withLastWrite(store: GameStore, lastWrite: SeatWrite): GameStore {
  return {
    ...store,
    apply: (changes) =>
      store.apply(
        changes.map((change) =>
          change.kind === "seat.patch" && change.patch.lastEventAt !== undefined
            ? { ...change, patch: { ...change.patch, lastWrite } }
            : change,
        ),
      ),
  }
}

export function matchLifeRetry(
  previous: GameEventRecord | undefined,
  request: LifeChangeRequest,
): RetryMatch {
  if (!previous) return "new"
  const delta =
    previous.actionIdentity === undefined ? previous.delta : Number(previous.actionIdentity)
  return previous.kind === "life.changed" && isSameLifeChange({ ...previous, delta }, request)
    ? "duplicate"
    : MISMATCH
}

export function changeLife(
  game: Pick<EngineGame, "system">,
  seat: EngineSeat,
  request: LifeChangeRequest & { operationId: string; undoOf?: string },
  now: number,
  applying = request.delta,
) {
  const { delta, currentLife } = applyLifeChange(game.system, seat.currentLife, applying)
  const changes: GameChange[] = [
    {
      kind: "event.insert",
      event: {
        playerId: seat.id,
        operationId: request.operationId,
        kind: "life.changed",
        ...(delta === 0 ? {} : { delta }),
        ...(delta === request.delta ? {} : { actionIdentity: String(request.delta) }),
        ...(request.undoOf === undefined ? {} : { undoOfOperationId: request.undoOf }),
        ...(request.actorUserId === undefined ? {} : { actorUserId: request.actorUserId }),
        ...(request.actorPlayerId === undefined ? {} : { actorPlayerId: request.actorPlayerId }),
        deviceId: request.deviceId,
        clientCreatedAt: request.clientCreatedAt,
        serverCreatedAt: now,
      },
    },
    {
      kind: "seat.patch",
      seatId: seat.id,
      patch: { currentLife, eventCount: (seat.eventCount ?? 0) + 1, lastEventAt: now },
    },
  ]
  return { currentLife, changes }
}

function* writeLife(
  store: GameStore,
  actor: SeatActor,
  write: WriteOf<"life">,
  now: number,
): GameSteps<GameWriteResult> {
  const seat = yield* editableSeat(store, write.playerId, actor)
  if (isEngineError(seat)) return failed(seat)
  const { operationId } = write
  const request = {
    ...write,
    playerId: seat.id,
    actorUserId: actor.userId,
    actorPlayerId: actor.playerId,
  }
  const retry = matchLifeRetry(yield* read(store.event(operationId)), request)
  if (retry === "duplicate")
    return acknowledged({ operationId, deduplicated: true, currentLife: seat.currentLife })
  if (retry !== "new") return failed(retry)
  let applying = request.delta
  if (write.undoOf !== undefined) {
    const undone = yield* read(store.event(write.undoOf))
    if (!isOwnChange(undone, { ...request, kind: "life.changed" }))
      return failed(writeError("invalid_undo", "Only your own life change can be taken back"))
    if (yield* read(store.undoneBy(write.undoOf)))
      return failed(writeError("invalid_undo", "This change was already taken back"))
    // why: a queued change can land clamped, so its undo reverses what the authority applied, not what the device asked for.
    applying = -(undone?.delta ?? 0)
  }
  yield* admitNewWrite(store)
  const inactive = checkActive(store.game)
  if (inactive) return failed(inactive)
  const { currentLife, changes } = changeLife(store.game, seat, request, now, applying)
  yield* read(store.apply(changes))
  return acknowledged({ operationId, deduplicated: false, currentLife })
}

const isOwnChange = (
  event: GameEventRecord | undefined,
  request: { kind: string; playerId: string; actorUserId?: string; actorPlayerId?: string },
) =>
  event?.kind === request.kind &&
  event.undoOfOperationId === undefined &&
  event.playerId === request.playerId &&
  event.actorUserId === request.actorUserId &&
  event.actorPlayerId === request.actorPlayerId

const appliedCounterDelta = (
  before: PlayerTable | undefined,
  after: PlayerTable | undefined,
  counterId: string,
) => {
  const delta = loggedCounterValue(after, counterId) - loggedCounterValue(before, counterId)
  return delta === 0 ? undefined : delta
}

function gatedCard<Card extends PokemonCard>(card: Card): Card {
  return card.name !== undefined && nameFailsGate(card.name) ? { ...card, name: undefined } : card
}

export function gatedTableAction(action: TableAction): TableAction {
  if (action.kind !== "pokemon.placed" && action.kind !== "pokemon.updated") return action
  return { ...action, card: gatedCard(action.card) }
}

export function gatedTableState(table: TableState): TableState {
  return {
    ...table,
    players: Object.fromEntries(
      Object.entries(table.players).map(([playerId, player]) => {
        const board = player.pokemon
        if (!board) return [playerId, player]
        const knockout = board.lastKnockout
        return [
          playerId,
          {
            ...player,
            pokemon: {
              ...(board.active ? { active: gatedCard(board.active) } : {}),
              bench: board.bench.map(gatedCard),
              ...(knockout
                ? { lastKnockout: { ...knockout, pokemon: gatedCard(knockout.pokemon) } }
                : {}),
            },
          },
        ]
      }),
    ),
  }
}

export interface TableActionRequest extends WriteRequest {
  actorUserId?: string
  actorPlayerId?: string
  action: TableAction
  actionIdentity: string
  undoOf?: string
}

export function matchTableRetry(
  previous: GameEventRecord | undefined,
  playerId: string,
  request: TableActionRequest,
): RetryMatch {
  if (!previous) return "new"
  return previous.kind === request.action.kind &&
    previous.playerId === playerId &&
    previous.actionIdentity === request.actionIdentity &&
    previous.actorUserId === request.actorUserId &&
    previous.actorPlayerId === request.actorPlayerId &&
    previous.deviceId === request.deviceId &&
    previous.clientCreatedAt === request.clientCreatedAt
    ? "duplicate"
    : MISMATCH
}

export function changeTable(
  game: EngineGame,
  actor: EngineSeat,
  related: EngineSeat | undefined,
  request: TableActionRequest,
  now: number,
  nextTurnSeat?: (from: string) => string | undefined,
): { changes: GameChange[] } | EngineError {
  const { action } = request
  const rows = new Map<string, EngineSeat>([[actor.id, actor]])
  if (related) rows.set(related.id, related)
  const table: TableState = {
    designations: game.designations,
    players: Object.fromEntries([...rows.values()].map((row) => [row.id, seatTable(row)])),
    ...(game.turn ? { turn: game.turn } : {}),
    ...(game.turnGroups ? { turnGroups: game.turnGroups } : {}),
    ...(game.modes ? { modes: game.modes } : {}),
  }
  const result = applyTableAction(table, action, {
    rules: tableRules(game.system, game.format),
    operationId: request.operationId,
    lifeOf: (playerId) => rows.get(playerId)?.currentLife,
    now,
    nextTurnSeat,
  })
  if (!result) return writeError("invalid_table_action", "This table change no longer applies")

  const changes: GameChange[] = []
  for (const row of rows.values()) {
    const before = table.players[row.id]
    const after = result.table.players[row.id]
    const lifeDelta = result.life
      .filter((change) => change.playerId === row.id)
      .reduce((total, change) => total + change.delta, 0)
    const isActor = row.id === actor.id
    if (!isActor && after === before && lifeDelta === 0) continue
    changes.push({
      kind: "seat.patch",
      seatId: row.id,
      patch: {
        ...(after === before
          ? {}
          : {
              counters: after?.counters,
              customCounters: after?.customCounters,
              pokemon: after?.pokemon,
              roll: after?.roll,
              rollHistory: after?.rollHistory,
            }),
        ...(lifeDelta === 0 ? {} : { currentLife: row.currentLife + lifeDelta }),
        ...(isActor ? { eventCount: (row.eventCount ?? 0) + 1 } : {}),
        lastEventAt: now,
      },
    })
  }
  if (result.table.designations !== table.designations)
    changes.push({ kind: "designations.set", designations: result.table.designations })
  if (result.table.turn !== table.turn) changes.push({ kind: "turn.set", turn: result.table.turn })
  if (result.table.modes !== table.modes)
    changes.push({ kind: "modes.set", modes: result.table.modes })

  const lifeChange = result.life[0]
  const counterId = loggedCounterId(action)
  const actionDelta =
    counterId === undefined
      ? tableActionDelta(action)
      : appliedCounterDelta(table.players[actor.id], result.table.players[actor.id], counterId)
  changes.push({
    kind: "event.insert",
    event: {
      playerId: actor.id,
      operationId: request.operationId,
      kind: action.kind,
      actionIdentity: request.actionIdentity,
      ...(lifeChange
        ? { toPlayerId: lifeChange.playerId, delta: lifeChange.delta }
        : action.kind === "turn.passed" && result.table.turn
          ? { toPlayerId: result.table.turn.playerId }
          : "toPlayerId" in action && action.toPlayerId !== undefined
            ? { toPlayerId: action.toPlayerId }
            : actionDelta === undefined
              ? {}
              : { delta: actionDelta }),
      ...(action.kind === "pokemon.knockoutUndone"
        ? { undoOfOperationId: action.knockoutOperationId }
        : request.undoOf === undefined
          ? {}
          : { undoOfOperationId: request.undoOf }),
      ...(request.actorUserId === undefined ? {} : { actorUserId: request.actorUserId }),
      ...(request.actorPlayerId === undefined ? {} : { actorPlayerId: request.actorPlayerId }),
      deviceId: request.deviceId,
      clientCreatedAt: request.clientCreatedAt,
      serverCreatedAt: now,
    },
  })
  return { changes }
}

/** why: a device names the next seat from the board it last drew, which can lag a seat going out, so the authority picks the next group still in, in seat order. */
function* passOrder(store: GameStore): GameSteps<(from: string) => string | undefined> {
  const seats = yield* read(store.seats())
  const totals = yield* read(store.commanderTotals())
  const { game } = store
  const rules = tableRules(game.system, game.format)
  const teams = isTeamVariant(game.variant)
  const state: OutState = {
    ...(teams ? { sharedFate: true as const } : {}),
    counter: variantCounter(systemDefinition(game.system)?.counter, game.system, game.variant),
    tableRules: teams ? teamTableRules(rules) : rules,
    table: {
      designations: game.designations,
      players: Object.fromEntries(seats.map((seat) => [seat.id, seatTable(seat)])),
    },
    lives: seats.map(({ id, currentLife }) => ({ playerId: id, life: currentLife })),
    commanderDamage: commanderOutState(commanderLethalDamage(game.system, game.format), totals),
    ...(game.turnGroups ? { groups: game.turnGroups } : {}),
  }
  const order = seats.map(({ id }) => id)
  return (from) =>
    nextTurnSeat(order, from, (id) => outReason(state, id) !== undefined, game.turnGroups)
}

function* writeTable(
  store: GameStore,
  actor: SeatActor,
  write: WriteOf<"table">,
  now: number,
): GameSteps<GameWriteResult> {
  const sent = normalizedTableAction(write.action)
  const action = gatedTableAction(sent)
  const ownSeatOnly = isTurnAction(action) || isModeAction(action)
  const seat = yield* editableSeat(store, action.playerId, actor, undefined, !ownSeatOnly)
  if (isEngineError(seat)) return failed(seat)
  const { operationId } = write
  const request: TableActionRequest = {
    ...write,
    action,
    actorUserId: actor.userId,
    actorPlayerId: actor.playerId,
    actionIdentity: tableActionIdentity(sent),
  }
  const retry = matchTableRetry(yield* read(store.event(operationId)), seat.id, request)
  if (retry === "duplicate") return acknowledged({ operationId, deduplicated: true })
  if (retry !== "new") return failed(retry)
  if (write.undoOf !== undefined) {
    const undone = yield* read(store.event(write.undoOf))
    if (
      !isOwnChange(undone, {
        kind: action.kind,
        playerId: seat.id,
        actorUserId: actor.userId,
        actorPlayerId: actor.playerId,
      })
    )
      return failed(writeError("invalid_undo", "Only your own change can be taken back"))
    if (yield* read(store.undoneBy(write.undoOf)))
      return failed(writeError("invalid_undo", "This change was already taken back"))
    if (action.kind === "counter.changed" || action.kind === "customCounter.changed") {
      if (!undone?.delta) return failed(writeError("invalid_undo", "This change moved nothing"))
      request.action = { ...action, delta: -undone.delta }
    }
  }
  yield* admitNewWrite(store)
  const inactive = checkActive(store.game)
  if (inactive) return failed(inactive)
  const relatedId = tableRelatedSeatId(action, seat)
  const related = relatedId === undefined ? undefined : yield* read(store.seat(relatedId))
  const nextSeat = action.kind === "turn.passed" ? yield* passOrder(store) : undefined
  const outcome = changeTable(store.game, seat, related, request, now, nextSeat)
  if (isEngineError(outcome)) return failed(outcome)
  yield* read(store.apply(outcome.changes))
  return acknowledged({ operationId, deduplicated: false })
}

/** why: older projections read a life per seat, so a team's shared life and poison are written to both heads. */
function* withSharedTeam(store: GameStore): GameSteps<GameStore> {
  const teams = isTeamVariant(store.game.variant) ? store.game.turnGroups : undefined
  if (!teams) return store
  const seats = new Map<string, EngineSeat>()
  for (const id of teams.flat()) {
    const seat = yield* read(store.seat(id))
    if (seat) seats.set(id, seat)
  }
  const shared = teamTableRules(tableRules(store.game.system, store.game.format))
    .counters.filter((counter) => counter.shared)
    .map(({ id }) => id)
  return {
    ...store,
    apply: (changes) => store.apply(withTeammates(changes, teams, seats, shared)),
  }
}

export function withTeammates(
  changes: readonly GameChange[],
  teams: readonly (readonly string[])[],
  seats: ReadonlyMap<string, EngineSeat>,
  shared: readonly string[],
): GameChange[] {
  const patches = new Map<string, SeatPatch>()
  for (const change of changes)
    if (change.kind === "seat.patch") patches.set(change.seatId, change.patch)
  const mirrored = new Map<string, SeatPatch>()
  for (const [seatId, patch] of patches) {
    const counters = shared.filter((id) => patch.counters?.[id] !== undefined)
    if (patch.currentLife === undefined && counters.length === 0) continue
    for (const mateId of teammatesOf(teams, seatId)) {
      const mate = seats.get(mateId)
      if (!mate) continue
      const own = patches.get(mateId)
      const before = mirrored.get(mateId) ?? {}
      const baseCounters = before.counters ?? own?.counters ?? mate.counters
      mirrored.set(mateId, {
        ...before,
        ...(patch.currentLife === undefined ? {} : { currentLife: patch.currentLife }),
        ...(counters.length === 0
          ? {}
          : {
              counters: {
                ...baseCounters,
                ...Object.fromEntries(counters.map((id) => [id, patch.counters?.[id] ?? 0])),
              },
            }),
        ...(patch.lastEventAt === undefined ? {} : { lastEventAt: patch.lastEventAt }),
      })
    }
  }
  if (mirrored.size === 0) return [...changes]
  const merged = changes.map((change) =>
    change.kind === "seat.patch" && mirrored.has(change.seatId)
      ? { ...change, patch: { ...change.patch, ...mirrored.get(change.seatId) } }
      : change,
  )
  for (const [seatId, patch] of mirrored)
    if (!patches.has(seatId)) merged.push({ kind: "seat.patch", seatId, patch })
  return merged
}

/** why: the first turn's clock starts on the table's first change from any seat or write, on the authority, so every device and every older client agrees. */
function withTurnStarted(store: GameStore, now: number): GameStore {
  return {
    ...store,
    apply: (changes) => {
      const turn = startedByChange(store.game.turn, now)
      return store.apply(turn ? [...changes, { kind: "turn.set", turn }] : changes)
    },
  }
}

export const declinedClaimOperationId = (operationId: string) => `${operationId}_declined`

const isSamePair = (left: CommanderPair, right: CommanderPair) =>
  left.fromPlayerId === right.fromPlayerId &&
  left.toPlayerId === right.toPlayerId &&
  left.commander === right.commander

export function submitClaim(
  pair: CommanderPair,
  status: "pending" | "declined",
  target: EngineSeat,
  request: CommanderClaimRequest,
  now: number,
  undoOf?: string,
): GameChange[] {
  const declined = status === "declined"
  const event = {
    playerId: target.id,
    delta: request.delta,
    fromPlayerId: pair.fromPlayerId,
    toPlayerId: target.id,
    ...commanderField(pair.commander),
    claimOperationId: request.operationId,
    clientCreatedAt: request.clientCreatedAt,
    serverCreatedAt: now,
  }
  const changes: GameChange[] = [
    {
      kind: "claim.insert",
      claim: {
        operationId: request.operationId,
        fromPlayerId: pair.fromPlayerId,
        toPlayerId: target.id,
        ...commanderField(pair.commander),
        delta: request.delta,
        status,
        ...(request.actorUserId === undefined ? {} : { actorUserId: request.actorUserId }),
        ...(request.actorPlayerId === undefined ? {} : { actorPlayerId: request.actorPlayerId }),
        deviceId: request.deviceId,
        clientCreatedAt: request.clientCreatedAt,
        createdAt: now,
        ...(declined ? { resolvedAt: now } : {}),
      },
    },
    {
      kind: "event.insert",
      event: {
        ...event,
        operationId: request.operationId,
        kind: "commanderDamage.claimed",
        ...(request.actorUserId === undefined ? {} : { actorUserId: request.actorUserId }),
        ...(request.actorPlayerId === undefined ? {} : { actorPlayerId: request.actorPlayerId }),
        deviceId: request.deviceId,
        // why: a declined undo moved nothing, so the change it named can still be taken back.
        ...(undoOf === undefined || declined ? {} : { undoOfOperationId: undoOf }),
      },
    },
  ]
  if (declined)
    changes.push({
      kind: "event.insert",
      event: {
        ...event,
        operationId: declinedClaimOperationId(request.operationId),
        kind: "commanderDamage.declined",
      },
    })
  changes.push({
    kind: "seat.patch",
    seatId: target.id,
    patch: { eventCount: (target.eventCount ?? 0) + (declined ? 2 : 1), lastEventAt: now },
  })
  return changes
}

function* writeClaim(
  store: GameStore,
  actor: SeatActor,
  write: WriteOf<"commander.claim">,
  now: number,
): GameSteps<GameWriteResult> {
  const inactive = checkActive(store.game)
  if (inactive) return failed(inactive)
  const target = yield* read(store.seat(write.toPlayerId))
  if (!target) return failed(rejected("Commander damage target must belong to this game"))
  // why: the seat taking the hit may record it too, since a defender lowers their own life and then says whose commander dealt it.
  const source = (yield* defends(store, target, actor))
    ? ((yield* read(store.seat(write.fromPlayerId))) ??
      rejected("Commander damage source must belong to this game"))
    : yield* editableSeat(
        store,
        write.fromPlayerId,
        actor,
        "Seat-owner permission required for the attacking seat",
      )
  if (isEngineError(source)) return failed(source)
  const { operationId } = write
  const commander = write.commander === PARTNER_COMMANDER ? PARTNER_COMMANDER : undefined
  const request = {
    ...write,
    commander,
    actorUserId: actor.userId,
    actorPlayerId: actor.playerId,
  }
  const existing = yield* read(store.claim(operationId))
  if (existing)
    return isSameCommanderClaim(existing, request)
      ? acknowledged({ operationId, deduplicated: true, status: existing.status })
      : failed(MISMATCH)
  if (yield* read(store.event(operationId))) return failed(MISMATCH)
  const pair: CommanderPair = { fromPlayerId: source.id, toPlayerId: target.id, commander }
  if (write.undoOf !== undefined) {
    const undone = yield* read(store.claim(write.undoOf))
    const claimed = yield* read(store.event(write.undoOf))
    if (
      undone?.status !== "confirmed" ||
      !isSamePair(undone, pair) ||
      undone.actorUserId !== actor.userId ||
      undone.actorPlayerId !== actor.playerId ||
      undone.delta !== -write.delta ||
      claimed?.undoOfOperationId !== undefined
    )
      return failed(writeError("invalid_undo", "Only your own commander damage can be taken back"))
    if (yield* read(store.undoneBy(write.undoOf)))
      return failed(writeError("invalid_undo", "This change was already taken back"))
  }
  yield* admitNewWrite(store)
  const total = yield* read(store.pairTotal(pair))
  if (!commanderClaimLands({ total, delta: write.delta, commanderLimit: write.commanderLimit })) {
    if (yield* read(store.event(declinedClaimOperationId(operationId)))) return failed(MISMATCH)
    yield* read(store.apply(submitClaim(pair, "declined", target, request, now, write.undoOf)))
    return acknowledged({ operationId, deduplicated: false, status: "declined" })
  }
  const submitted = submitClaim(pair, "pending", target, request, now, write.undoOf)
  const confirmed = confirmAtOnce(submitted, total, target, request, now)
  if (isEngineError(confirmed)) return failed(confirmed)
  yield* read(store.apply([...submitted, ...confirmed.changes]))
  return acknowledged({
    operationId,
    deduplicated: false,
    status: "confirmed",
    total: confirmed.total,
    currentLife: confirmed.currentLife,
  })
}

/** why: a 2HG team shares its life, so either head's device defends the team; its commander damage is still written against one head. */
function* defends(store: GameStore, target: EngineSeat, actor: SeatActor) {
  if (controlsSeat(target, actor)) return true
  const teams = isTeamVariant(store.game.variant) ? store.game.turnGroups : undefined
  for (const mateId of teammatesOf(teams, target.id)) {
    const mate = yield* read(store.seat(mateId))
    if (mate && controlsSeat(mate, actor)) return true
  }
  return false
}

// why: commander damage needs no approval from the defender, so a claim is confirmed in the write that records it. The claim row stays, so older apps' confirm and decline calls still find it.
function confirmAtOnce(
  submitted: readonly GameChange[],
  pairTotal: number,
  target: EngineSeat,
  request: CommanderClaimRequest,
  now: number,
) {
  const inserted = submitted.find((change) => change.kind === "claim.insert")
  if (!inserted) return rejected("Commander damage claim was not recorded")
  const outcome = resolveClaim(
    inserted.claim,
    "confirmed",
    pairTotal,
    { ...target, eventCount: (target.eventCount ?? 0) + 1 },
    request,
    now,
  )
  if (isEngineError(outcome)) return outcome
  const { total = pairTotal, currentLife = target.currentLife, changes } = outcome
  return { total, currentLife, changes }
}

export interface ResolutionRequest extends WriteRequest {
  actorUserId?: string
  actorPlayerId?: string
  resolutionOperationId?: string
}

export function resolveClaim(
  claim: CommanderClaimRecord,
  decision: ClaimDecision,
  pairTotal: number,
  target: EngineSeat,
  request: ResolutionRequest,
  now: number,
): { changes: GameChange[]; total?: number; currentLife?: number } | EngineError {
  const event: GameEventRecord = {
    playerId: target.id,
    operationId: request.resolutionOperationId ?? `${claim.operationId}_${decision}`,
    kind: `commanderDamage.${decision}`,
    delta: claim.delta,
    fromPlayerId: claim.fromPlayerId,
    toPlayerId: claim.toPlayerId,
    ...commanderField(claim.commander),
    claimOperationId: claim.operationId,
    ...(request.actorUserId === undefined ? {} : { actorUserId: request.actorUserId }),
    ...(request.actorPlayerId === undefined ? {} : { actorPlayerId: request.actorPlayerId }),
    deviceId: request.deviceId,
    clientCreatedAt: request.clientCreatedAt,
    serverCreatedAt: now,
  }
  const settled: GameChange = {
    kind: "claim.patch",
    operationId: claim.operationId,
    patch: {
      status: decision,
      ...(request.resolutionOperationId
        ? { resolutionOperationId: request.resolutionOperationId }
        : {}),
      resolvedAt: now,
      ...(request.actorUserId === undefined ? {} : { resolvedByUserId: request.actorUserId }),
      ...(request.actorPlayerId === undefined ? {} : { resolvedByPlayerId: request.actorPlayerId }),
    },
  }
  const eventCount = (target.eventCount ?? 0) + 1
  if (decision === "declined")
    return {
      changes: [
        { kind: "event.insert", event },
        settled,
        { kind: "seat.patch", seatId: target.id, patch: { eventCount, lastEventAt: now } },
      ],
    }
  const confirmed = confirmCommanderClaim({
    total: pairTotal,
    life: target.currentLife,
    delta: claim.delta,
  })
  if (!confirmed)
    return rejected(`Commander damage total must remain between 0 and ${MAX_COMMANDER_DAMAGE}`)
  const { total, currentLife } = confirmed
  return {
    total,
    currentLife,
    changes: [
      { kind: "event.insert", event },
      {
        kind: "pair.put",
        fromPlayerId: claim.fromPlayerId,
        toPlayerId: claim.toPlayerId,
        ...commanderField(claim.commander),
        total,
        updatedAt: now,
      },
      {
        kind: "seat.patch",
        seatId: target.id,
        patch: { currentLife, eventCount, lastEventAt: now },
      },
      settled,
    ],
  }
}

function* writeResolution(
  store: GameStore,
  actor: SeatActor,
  write: WriteOf<"commander.resolve">,
  now: number,
): GameSteps<GameWriteResult> {
  const claim = yield* read(store.claim(write.operationId))
  if (!claim) return failed(rejected("Commander damage claim not found"))
  const { decision, resolutionOperationId } = write
  const target = yield* editableSeat(
    store,
    claim.toPlayerId,
    actor,
    "Seat-owner permission required for the defending seat",
  )
  if (isEngineError(target)) return failed(target)
  const operationId = resolutionOperationId ?? claim.operationId
  // why: claims confirm as they arrive, so an older app's confirm or decline finds the claim settled and is acknowledged as a replay, which drains its queue.
  if (claim.status !== "pending") {
    const replayed = { operationId, deduplicated: true, status: claim.status }
    if (claim.status !== "confirmed") return acknowledged(replayed)
    const total = yield* read(store.pairTotal(claim))
    return acknowledged({ ...replayed, total, currentLife: target.currentLife })
  }
  const request = { ...write, actorUserId: actor.userId, actorPlayerId: actor.playerId }
  if (resolutionOperationId && (yield* read(store.event(resolutionOperationId))))
    return failed(MISMATCH)
  yield* admitNewWrite(store)
  const inactive = checkActive(store.game)
  if (inactive) return failed(inactive)
  const pairTotal = decision === "confirmed" ? yield* read(store.pairTotal(claim)) : 0
  // why: a claim left waiting stops fitting once other damage moves its total, so it settles as declined and the confirming outbox drains instead of retrying.
  const settledAs =
    decision === "declined" ||
    confirmCommanderClaim({ total: pairTotal, life: target.currentLife, delta: claim.delta })
      ? decision
      : "declined"
  const outcome = resolveClaim(claim, settledAs, pairTotal, target, request, now)
  if (isEngineError(outcome)) return failed(outcome)
  yield* read(store.apply(outcome.changes))
  const { total, currentLife } = outcome
  return acknowledged({
    operationId,
    deduplicated: false,
    status: settledAs,
    ...(total === undefined ? {} : { total, currentLife }),
  })
}
