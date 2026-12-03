import type { PlayerGridLayoutVariant, SeatOrder } from "./playerLayouts"
import type { PlaySystemId } from "./playSystems"
import type { RoundClock } from "./roundClock"
import type { PlayerMarkShape } from "../../../convex/lib/appearance"
import type { PARTNER_COMMANDER } from "../../../convex/lib/gameRules"
import type { MatchBestOf } from "../../../convex/lib/matchResults"
import type { FreeMulligans } from "../../../convex/lib/mulligans"
import type { TableState } from "../../../convex/lib/table"
import type { ModeSetup } from "../../../convex/lib/tableModes"
import type { GameVariant } from "../../../convex/lib/treachery"
import type { Turn } from "../../../convex/lib/turns"

export type CommanderSlot = typeof PARTNER_COMMANDER | undefined

export type Brand<T, Name extends string> = T & { readonly __brand: Name }

export type GameId = Brand<string, "GameId">
export type PlayerId = Brand<string, "PlayerId">
export type OperationId = Brand<string, "OperationId">
export type ActorId = Brand<string, "ActorId">
export type DeviceId = Brand<string, "DeviceId">

export type LifeDelta = number
export type GameStatus = "active" | "finished" | "abandoned"

export interface GamePlayer {
  id: PlayerId
  name: string
  color: string
  shape?: PlayerMarkShape
  life: number
  seat: number
  startingLife?: number
  /** why: turned on in the seat sheet, so a deck this device can't read still splits into commander and partner. */
  partners?: boolean
}

export type CommanderBoardPlayer = Pick<GamePlayer, "id" | "name" | "color" | "shape" | "partners">

interface BaseGameEvent {
  operationId: OperationId
  gameId: GameId
  actorId: ActorId
  deviceId: DeviceId
  clientCreatedAt: number
}

export interface LifeChangedEvent extends BaseGameEvent {
  type: "life.changed"
  playerId: PlayerId
  delta: LifeDelta
  compensatesOperationId?: OperationId
}

export interface CommanderDamageAssignedEvent extends BaseGameEvent {
  type: "commanderDamage.assigned"
  fromPlayerId: PlayerId
  toPlayerId: PlayerId
  commander?: typeof PARTNER_COMMANDER
  delta: number
  compensatesOperationId?: OperationId
}

export type LocalGameResult = { kind: "win"; winnerPlayerIds: PlayerId[] } | { kind: "draw" }

export interface GameFinishedEvent extends BaseGameEvent {
  type: "game.finished"
  result?: LocalGameResult
}

export interface GameAbandonedEvent extends BaseGameEvent {
  type: "game.abandoned"
}

export type GameEvent =
  LifeChangedEvent | CommanderDamageAssignedEvent | GameFinishedEvent | GameAbandonedEvent

export type CommanderDamageTotals = Record<string, number>

export type SeatPassHashes = Record<PlayerId, string>

export interface NearbyMulligans {
  free: FreeMulligans
  counts: Partial<Record<PlayerId, number>>
}

export interface LocalGameAccount {
  ownerId: string
  mePlayerId?: PlayerId
  deckVersionId?: string
  deckKey?: string
  deckFingerprint?: string
  deckName?: string
  freeMulligans?: FreeMulligans
  mulligans?: number
}

export type MatchSeatOutcome = "win" | "loss" | "draw"

export interface LocalMatchResult {
  outcomes: MatchSeatOutcome[]
}

export interface LocalGameMatch {
  id: string
  bestOf: MatchBestOf
  gameNumber: number
  wins: number[]
  draws: number
  result?: LocalMatchResult
}

export interface LocalGame {
  schemaVersion: 1
  id: GameId
  status: GameStatus
  system?: PlaySystemId
  format?: string
  layout?: PlayerGridLayoutVariant
  seatOrder?: SeatOrder
  lifeStep?: number
  startingLife: number
  players: GamePlayer[]
  events: GameEvent[]
  commanderDamage?: CommanderDamageTotals
  /** why: counters, designations, and Pokémon are current state, not events, so an older build that cannot read them still opens the game. */
  table?: TableState
  createdAt: number
  updatedAt: number
  finishedAt?: number
  result?: LocalGameResult
  account?: LocalGameAccount
  match?: LocalGameMatch
  /** why: a match's games share one round clock, so the next game carries it over unchanged. */
  clock?: RoundClock
  firstChooserSeat?: number
  firstPlayerOffered?: true
  firstPlayerId?: PlayerId
  /** why: a nearby guest's mulligans ride on the host's upload, since only the host's own seat has an account here. */
  nearbyMulligans?: NearbyMulligans
  seatPassHashes?: SeatPassHashes
  /** why: kept beside the events rather than in them, so an older build a rollback falls back to still opens the game. */
  turn?: Turn
  turnLog?: TurnLogEntry[]
  turnGroups?: string[][]
  counterLog?: CounterLogEntry[]
  modeSetup?: ModeSetup
  variant?: GameVariant
  logOrder?: string[]
  logged?: true
}

export interface CounterLogEntry {
  operationId: string
  playerId: PlayerId
  counterId: string
  delta: number
  value: number
  at: number
}

export interface TurnLogEntry {
  operationId: string
  playerId: PlayerId
  number: number
  at: number
}

export interface NewPlayerInput {
  name: string
  color: string
  shape?: PlayerMarkShape
  startingLife?: number
  partners?: boolean
}

export type GameCommand =
  | { type: "life.change"; playerId: PlayerId; delta: LifeDelta }
  | {
      type: "commanderDamage.assign"
      fromPlayerId: PlayerId
      toPlayerId: PlayerId
      commander?: typeof PARTNER_COMMANDER
      delta: number
    }
  | { type: "life.undo"; operationId?: OperationId }
  | { type: "game.finish"; result?: LocalGameResult }
  | { type: "game.abandon" }

export interface CommandContext {
  actorId: ActorId
  deviceId: DeviceId
  now: () => number
  operationId: () => OperationId
}

export interface LocalGameSummary {
  schemaVersion: 1
  id: GameId
  status: "finished" | "abandoned"
  system?: string
  format?: string
  startingLife: number
  players: GamePlayer[]
  eventCount: number
  firstPlayerId?: PlayerId
  /** why: a nearby guest's mulligans ride on the host's upload, since only the host's own seat has an account here. */
  nearbyMulligans?: NearbyMulligans
  createdAt: number
  finishedAt: number
  result?: LocalGameResult
  account?: LocalGameAccount
  publish?: "pending" | "published" | "failed"
  skippedBy?: string[]
  match?: LocalGameMatch
  matchPublish?: "pending" | "published" | "failed"
  seatPassHashes?: SeatPassHashes
  turnGroups?: string[][]
  logged?: true
}
