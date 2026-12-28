import { v, type Infer } from "convex/values"

import { storedPlaySystem, type PlaySystemId } from "@/features/game/playSystems"
import type {
  ActorId,
  DeviceId,
  GameId,
  LifeChangedEvent,
  OperationId,
  PlayerId,
} from "@/features/game/types"

import {
  isCommanderSlot,
  type LastChange,
  type PARTNER_COMMANDER,
} from "../../../convex/lib/gameRules"
import {
  isPlayerGridLayoutVariant,
  type PlayerGridLayoutVariant,
} from "../../../convex/lib/layouts"
import { isMatchBestOf, type MatchBestOf } from "../../../convex/lib/matchResults"
import {
  firstChoiceReasonValidator,
  firstPlayerModeValidator,
  freeMulligansValidator,
  type FreeMulligans,
} from "../../../convex/lib/mulligans"
import {
  matchesValidator,
  parseTableState,
  type TableAction,
  type TableState,
} from "../../../convex/lib/table"
import { modeSetupValidator, type ModeSetup } from "../../../convex/lib/tableModes"
import {
  isTreacheryRole,
  type GameVariant,
  type TreacheryOutcome,
  type TreacheryRole,
} from "../../../convex/lib/treachery"

export type ConnectedGameStatus = "lobby" | "active" | "finished" | "abandoned"
export const CONNECTED_RECENT_OPERATION_LIMIT = 100

export interface ConnectedPlayerProjection {
  playerId: string
  seat: number
  displayName: string
  username?: string
  deckVersionId?: string
  eliminatedByCommanderDamage?: boolean
  color: string
  shape?: string
  proShape?: string
  foil?: boolean
  currentLife: number
  controlledByMe: boolean
  editsAnySeat?: boolean
  role?: TreacheryRole
  roleRevealed?: boolean
  mulligans?: number
  partners?: boolean
  deckPartners?: boolean
}

const firstPlayerValidator = v.object({
  mode: v.optional(firstPlayerModeValidator),
  playerId: v.optional(v.string()),
  rolls: v.optional(v.record(v.string(), v.number())),
  chooser: v.optional(v.object({ playerId: v.string(), reason: firstChoiceReasonValidator })),
})
export type ConnectedFirstPlayer = Infer<typeof firstPlayerValidator>

export interface ConnectedCommanderDamageTotal {
  fromPlayerId: string
  toPlayerId: string
  commander?: typeof PARTNER_COMMANDER
  total: number
}

export interface ConnectedCommanderDamageClaim {
  claimId: string
  operationId: string
  fromPlayerId: string
  toPlayerId: string
  commander?: typeof PARTNER_COMMANDER
  delta: number
  clientCreatedAt: number
  createdAt: number
}

export interface ConnectedCommanderDamageProjection {
  totals: ConnectedCommanderDamageTotal[]
  pendingClaims: ConnectedCommanderDamageClaim[]
  eliminatedPlayerIds: string[]
}

/** A single assignment submitted by the attacker's device. */
export interface ConnectedCommanderDamageChange {
  toPlayerId: string
  commander?: typeof PARTNER_COMMANDER
  delta: number
}

export interface CommanderDamageSubmittedEvent {
  type: "commanderDamage.submitted"
  operationId: OperationId
  gameId: GameId
  fromPlayerId: PlayerId
  toPlayerId: PlayerId
  commander?: typeof PARTNER_COMMANDER
  delta: number
  commanderLimit?: number
  undoOf?: OperationId
  actorId: ActorId
  deviceId: DeviceId
  clientCreatedAt: number
}

/**
 * The defender's decision on a claim. It travels through the same durable outbox
 * as every other write, so a confirmation made offline replays on reconnect.
 */
export interface CommanderDamageResolvedEvent {
  type: "commanderDamage.resolved"
  operationId: OperationId
  claimOperationId: OperationId
  gameId: GameId
  toPlayerId: PlayerId
  accepted: boolean
  actorId: ActorId
  deviceId: DeviceId
  clientCreatedAt: number
}

export interface TableActionEvent {
  type: "table.action"
  operationId: OperationId
  gameId: GameId
  action: TableAction
  undoOf?: OperationId
  actorId: ActorId
  deviceId: DeviceId
  clientCreatedAt: number
}

export interface ConnectedProjection {
  schemaVersion: 1
  publicId: string
  status: ConnectedGameStatus
  playerCount: number
  system?: PlaySystemId
  format?: string
  variant?: GameVariant
  modeSetup?: ModeSetup
  layout?: PlayerGridLayoutVariant
  deckRequired?: boolean
  startingLife: number
  lifeStep?: number
  ruleset: string
  isHost: boolean
  lifeEditing?: "anyone"
  freeMulligans?: FreeMulligans
  /** why: once a round skips first player, `firstPlayer` is omitted so older clients hide the prompt while settings still read the configured mode for rematches. */
  firstPlayerMode?: Infer<typeof firstPlayerModeValidator>
  firstPlayer?: ConnectedFirstPlayer
  treacheryOutcome?: TreacheryOutcome<string>
  rematchPublicId?: string
  match?: ConnectedMatch
  allDeviceClaimed?: true
  minSetupPlayers?: number
  eventSequence: number
  preplayEventCount?: number
  serverUpdatedAt: number
  /** why: only a guest without an account gets it, and only once the game is finished, so their device can keep the result. */
  guestResult?: GuestGameResult
  lastChange?: LastChange
  recentOperationIds: string[]
  /** Optional so projections from before commander damage remain readable. */
  commanderDamage?: ConnectedCommanderDamageProjection
  table?: TableState
  /** Only the host sees this, and only while the invite is still usable. */
  invitation?: { token: string; manualCode: string; expiresAt: number }
  players: ConnectedPlayerProjection[]
}

export interface GuestGameResult {
  playerId: string
  startedAt: number
  finishedAt: number
  kind?: "win" | "draw"
  winnerPlayerIds?: string[]
}

export interface ConnectedMatch {
  bestOf: MatchBestOf
  gameNumber: number
  seats: { seat: number; gamesWon: number; gamesDrawn: number }[]
  /** why: only the server knows whether the host may call the match, so an older server never offers it. */
  canEnd?: true
}

export type ConnectedOperationStatus =
  | {
      status: "acknowledged"
      operationId: string
      projectionEventSequence: number
    }
  | { status: "not_found"; operationId: string }
  | { status: "conflict"; operationId: string; reason: string }

export type ConnectedActionEvent =
  LifeChangedEvent | CommanderDamageSubmittedEvent | CommanderDamageResolvedEvent | TableActionEvent

export interface PendingConnectedAction {
  schemaVersion: 1
  event: ConnectedActionEvent
  queuedAt: number
  sequence?: number
  attempts: number
  lastAttemptAt?: number
}

/** why: a change queued before `sequence` existed goes first, in the order it always had. */
export function compareQueued(left: PendingConnectedAction, right: PendingConnectedAction) {
  if (left.sequence !== undefined && right.sequence !== undefined)
    return left.sequence - right.sequence
  if (left.sequence !== undefined || right.sequence !== undefined)
    return left.sequence === undefined ? -1 : 1
  return (
    left.queuedAt - right.queuedAt ||
    left.event.clientCreatedAt - right.event.clientCreatedAt ||
    left.event.operationId.localeCompare(right.event.operationId)
  )
}

export const nextQueuedSequence = (pending: readonly PendingConnectedAction[]) =>
  pending.reduce((next, { sequence }) => Math.max(next, (sequence ?? -1) + 1), 0)

export interface FailedConnectedAction {
  schemaVersion: 1
  action: PendingConnectedAction
  reason: string
  failedAt: number
}

export interface SentWrite {
  tappedAt?: number
}

export type PendingLifeAction = PendingConnectedAction
export type FailedLifeAction = FailedConnectedAction

export interface ConnectedDisplayProjection extends ConnectedProjection {
  players: Array<ConnectedPlayerProjection & { pendingDelta: number }>
  table: TableState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseGuestResult(value: unknown): GuestGameResult | undefined {
  if (
    !isRecord(value) ||
    typeof value.playerId !== "string" ||
    typeof value.startedAt !== "number" ||
    typeof value.finishedAt !== "number"
  )
    return undefined
  const { playerId, startedAt, finishedAt, kind, winnerPlayerIds } = value
  return {
    playerId,
    startedAt,
    finishedAt,
    ...(kind === "draw" ? { kind } : {}),
    ...(kind === "win" && Array.isArray(winnerPlayerIds)
      ? { kind, winnerPlayerIds: winnerPlayerIds.filter((id) => typeof id === "string") }
      : {}),
  }
}

export function toConnectedProjection(value: unknown): ConnectedProjection | null {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    typeof value.publicId !== "string" ||
    typeof value.status !== "string" ||
    !(["lobby", "active", "finished", "abandoned"] as const).includes(
      value.status as ConnectedGameStatus,
    ) ||
    typeof value.playerCount !== "number" ||
    !Number.isInteger(value.playerCount) ||
    typeof value.startingLife !== "number" ||
    !Number.isInteger(value.startingLife) ||
    typeof value.ruleset !== "string" ||
    typeof value.isHost !== "boolean" ||
    typeof value.eventSequence !== "number" ||
    !Number.isInteger(value.eventSequence) ||
    typeof value.serverUpdatedAt !== "number" ||
    !Array.isArray(value.recentOperationIds) ||
    !Array.isArray(value.players)
  )
    return null
  if (value.deckRequired !== undefined && typeof value.deckRequired !== "boolean") return null
  const players: ConnectedPlayerProjection[] = []
  for (const player of value.players) {
    if (
      !isRecord(player) ||
      typeof player.playerId !== "string" ||
      typeof player.seat !== "number" ||
      !Number.isInteger(player.seat) ||
      typeof player.displayName !== "string" ||
      typeof player.color !== "string" ||
      typeof player.currentLife !== "number" ||
      !Number.isFinite(player.currentLife) ||
      typeof player.controlledByMe !== "boolean"
    )
      return null
    players.push({
      playerId: player.playerId,
      seat: player.seat,
      displayName: player.displayName,
      ...(typeof player.username === "string" ? { username: player.username } : {}),
      ...(typeof player.deckVersionId === "string" ? { deckVersionId: player.deckVersionId } : {}),
      ...(typeof player.eliminatedByCommanderDamage === "boolean"
        ? { eliminatedByCommanderDamage: player.eliminatedByCommanderDamage }
        : {}),
      color: player.color,
      ...(typeof player.shape === "string" ? { shape: player.shape } : {}),
      ...(typeof player.proShape === "string" ? { proShape: player.proShape } : {}),
      ...(player.foil === true ? { foil: true } : {}),
      currentLife: player.currentLife,
      controlledByMe: player.controlledByMe,
      ...(player.editsAnySeat === true ? { editsAnySeat: true } : {}),
      ...(isTreacheryRole(player.role) ? { role: player.role } : {}),
      ...(typeof player.roleRevealed === "boolean" ? { roleRevealed: player.roleRevealed } : {}),
      ...(typeof player.mulligans === "number" ? { mulligans: player.mulligans } : {}),
      ...(player.partners === true ? { partners: true } : {}),
      ...(player.deckPartners === true ? { deckPartners: true } : {}),
    })
  }
  const invitationValue = value.invitation
  let invitation: ConnectedProjection["invitation"]
  if (isRecord(invitationValue)) {
    if (
      typeof invitationValue.token !== "string" ||
      typeof invitationValue.manualCode !== "string" ||
      typeof invitationValue.expiresAt !== "number" ||
      !Number.isFinite(invitationValue.expiresAt)
    )
      return null
    invitation = {
      token: invitationValue.token,
      manualCode: invitationValue.manualCode,
      expiresAt: invitationValue.expiresAt,
    }
  }
  const commanderDamageValue = value.commanderDamage
  let commanderDamage: ConnectedCommanderDamageProjection | undefined
  if (commanderDamageValue !== undefined) {
    if (!isRecord(commanderDamageValue)) return null
    const totals: ConnectedCommanderDamageTotal[] = []
    for (const total of Array.isArray(commanderDamageValue.totals)
      ? commanderDamageValue.totals
      : []) {
      const totalValue = isRecord(total) ? total.total : undefined
      if (
        !isRecord(total) ||
        typeof total.fromPlayerId !== "string" ||
        typeof total.toPlayerId !== "string" ||
        !isCommanderSlot(total.commander) ||
        typeof totalValue !== "number" ||
        !Number.isInteger(totalValue) ||
        totalValue < 0
      )
        return null
      totals.push({
        fromPlayerId: total.fromPlayerId,
        toPlayerId: total.toPlayerId,
        ...(total.commander ? { commander: total.commander } : {}),
        total: totalValue,
      })
    }
    const pendingClaims: ConnectedCommanderDamageClaim[] = []
    for (const claim of Array.isArray(commanderDamageValue.pendingClaims)
      ? commanderDamageValue.pendingClaims
      : []) {
      const delta = isRecord(claim) ? claim.delta : undefined
      if (
        !isRecord(claim) ||
        typeof claim.claimId !== "string" ||
        typeof claim.operationId !== "string" ||
        typeof claim.fromPlayerId !== "string" ||
        typeof claim.toPlayerId !== "string" ||
        !isCommanderSlot(claim.commander) ||
        typeof delta !== "number" ||
        !Number.isInteger(delta) ||
        typeof claim.clientCreatedAt !== "number" ||
        !Number.isFinite(claim.clientCreatedAt) ||
        typeof claim.createdAt !== "number" ||
        !Number.isFinite(claim.createdAt)
      )
        return null
      pendingClaims.push({
        claimId: claim.claimId,
        operationId: claim.operationId,
        fromPlayerId: claim.fromPlayerId,
        toPlayerId: claim.toPlayerId,
        ...(claim.commander ? { commander: claim.commander } : {}),
        delta,
        clientCreatedAt: claim.clientCreatedAt,
        createdAt: claim.createdAt,
      })
    }
    if (
      !Array.isArray(commanderDamageValue.eliminatedPlayerIds) ||
      commanderDamageValue.eliminatedPlayerIds.some((id) => typeof id !== "string")
    )
      return null
    commanderDamage = {
      totals,
      pendingClaims,
      eliminatedPlayerIds: commanderDamageValue.eliminatedPlayerIds,
    }
  }
  const table = parseTableState(value.table)
  const system = storedPlaySystem(value.system)
  const guestResult = parseGuestResult(value.guestResult)
  return {
    ...(guestResult ? { guestResult } : {}),
    schemaVersion: 1,
    publicId: value.publicId,
    status: value.status as ConnectedGameStatus,
    playerCount: value.playerCount,
    ...(system
      ? {
          system,
          format: typeof value.format === "string" && value.format ? value.format : value.ruleset,
        }
      : {}),
    ...(value.variant === "treachery" ||
    value.variant === "archenemy" ||
    value.variant === "twoHeadedGiant" ||
    value.variant === "twoVsTwo"
      ? { variant: value.variant }
      : {}),
    ...(matchesValidator(modeSetupValidator, value.modeSetup)
      ? { modeSetup: value.modeSetup }
      : {}),
    ...(isPlayerGridLayoutVariant(value.layout) ? { layout: value.layout } : {}),
    deckRequired: value.deckRequired ?? false,
    startingLife: value.startingLife,
    ...(typeof value.lifeStep === "number" && Number.isInteger(value.lifeStep) && value.lifeStep > 0
      ? { lifeStep: value.lifeStep }
      : {}),
    ruleset: value.ruleset,
    isHost: value.isHost,
    ...(value.lifeEditing === "anyone" ? { lifeEditing: "anyone" as const } : {}),
    ...(matchesValidator(freeMulligansValidator, value.freeMulligans)
      ? { freeMulligans: value.freeMulligans }
      : {}),
    ...(matchesValidator(firstPlayerModeValidator, value.firstPlayerMode)
      ? { firstPlayerMode: value.firstPlayerMode }
      : {}),
    ...(matchesValidator(firstPlayerValidator, value.firstPlayer)
      ? { firstPlayer: value.firstPlayer }
      : {}),
    ...treacheryOutcomeOf(value.treacheryOutcome),
    ...(typeof value.rematchPublicId === "string" && value.rematchPublicId
      ? { rematchPublicId: value.rematchPublicId }
      : {}),
    ...matchOf(value.match),
    ...(value.allDeviceClaimed === true ? { allDeviceClaimed: true as const } : {}),
    ...(typeof value.minSetupPlayers === "number" &&
    Number.isInteger(value.minSetupPlayers) &&
    value.minSetupPlayers >= 2
      ? { minSetupPlayers: value.minSetupPlayers }
      : {}),
    eventSequence: value.eventSequence,
    ...(typeof value.preplayEventCount === "number" &&
    Number.isInteger(value.preplayEventCount) &&
    value.preplayEventCount > 0
      ? { preplayEventCount: value.preplayEventCount }
      : {}),
    serverUpdatedAt: value.serverUpdatedAt,
    ...lastChangeOf(value.lastChange),
    recentOperationIds: value.recentOperationIds
      .filter((operationId: unknown): operationId is string => typeof operationId === "string")
      .slice(0, CONNECTED_RECENT_OPERATION_LIMIT),
    ...(commanderDamage ? { commanderDamage } : {}),
    ...(table ? { table } : {}),
    ...(invitation ? { invitation } : {}),
    players,
  }
}

function matchOf(value: unknown): { match?: ConnectedMatch } {
  if (!isRecord(value) || !isMatchBestOf(value.bestOf) || !Number.isInteger(value.gameNumber))
    return {}
  const seats = (Array.isArray(value.seats) ? value.seats : []).flatMap((seat: unknown) =>
    isRecord(seat) &&
    typeof seat.seat === "number" &&
    typeof seat.gamesWon === "number" &&
    typeof seat.gamesDrawn === "number"
      ? [{ seat: seat.seat, gamesWon: seat.gamesWon, gamesDrawn: seat.gamesDrawn }]
      : [],
  )
  return {
    match: {
      bestOf: value.bestOf,
      gameNumber: Number(value.gameNumber),
      seats,
      ...(value.canEnd === true ? { canEnd: true as const } : {}),
    },
  }
}

function lastChangeOf(value: unknown): { lastChange?: LastChange } {
  if (!isRecord(value)) return {}
  const { tappedAt, crossSeat } = value
  return typeof tappedAt === "number" && Number.isFinite(tappedAt) && typeof crossSeat === "boolean"
    ? { lastChange: { tappedAt, crossSeat } }
    : {}
}

function treacheryOutcomeOf(value: unknown): { treacheryOutcome?: TreacheryOutcome<string> } {
  if (!isRecord(value)) return {}
  if (value.kind === "draw") return { treacheryOutcome: { kind: "draw" } }
  const winners = value.winnerPlayerIds
  return value.kind === "win" &&
    Array.isArray(winners) &&
    winners.every((id): id is string => typeof id === "string")
    ? { treacheryOutcome: { kind: "win", winnerPlayerIds: winners } }
    : {}
}

export type ConnectionStatus = "connected" | "syncing" | "offline"
