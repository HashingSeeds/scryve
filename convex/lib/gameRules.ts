import { v, type Infer } from "convex/values"

import { flooredLifeDelta, formatDefinition } from "./systems"

export const MAX_LIFE_DELTA = 999_999
export const MAX_SNAPSHOT_LIFE = 1_000_000
export const MAX_COMMANDER_DAMAGE = 999

export const isLifeDelta = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value !== 0 &&
  Math.abs(value) <= MAX_LIFE_DELTA

export const isCommanderDamageDelta = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value !== 0 &&
  Math.abs(value) <= MAX_COMMANDER_DAMAGE

export const PARTNER_COMMANDER = 1

export type CommanderSlot = typeof PARTNER_COMMANDER | undefined

export const isCommanderSlot = (value: unknown): value is CommanderSlot =>
  value === undefined || value === PARTNER_COMMANDER

export const commanderField = (commander: CommanderSlot) =>
  commander === undefined ? {} : { commander }

export const lifeEditingValidator = v.union(v.literal("anyone"), v.literal("owner"))

export type LifeEditing = Infer<typeof lifeEditingValidator>

export interface SeatOwner {
  id?: string
  userId?: string
  guestTokenHash?: string
  deviceId?: string
}

export interface SeatActor {
  userId?: string
  playerId?: string
  deviceId: string
  isHost: boolean
}

export const controlsSeat = (seat: SeatOwner, actor: SeatActor) => {
  const ownsSeat =
    seat.userId !== undefined
      ? actor.userId === seat.userId
      : seat.guestTokenHash !== undefined
        ? actor.playerId !== undefined && seat.id === actor.playerId
        : actor.isHost
  return ownsSeat && (seat.deviceId === undefined || seat.deviceId === actor.deviceId)
}

export interface SeatWrite {
  actorUserId?: string
  actorPlayerId?: string
  deviceId: string
  tappedAt?: number
}

export interface LastChange {
  tappedAt: number
  crossSeat: boolean
}

export function lastChangeFor(
  seat: (SeatOwner & { lastWrite?: SeatWrite }) | undefined,
  viewer: { userId?: string; playerId?: string; deviceId?: string },
  hostUserId: string | undefined,
  hostGuestPlayerId?: string,
): LastChange | undefined {
  if (!seat?.lastWrite) return undefined
  const { actorUserId, actorPlayerId, deviceId, tappedAt } = seat.lastWrite
  if (tappedAt === undefined) return undefined
  const sameActor =
    (actorUserId !== undefined && actorUserId === viewer.userId) ||
    (actorPlayerId !== undefined && actorPlayerId === viewer.playerId)
  if (sameActor && (viewer.deviceId ?? deviceId) === deviceId) return undefined
  const actor: SeatActor = {
    userId: actorUserId,
    playerId: actorPlayerId,
    deviceId,
    isHost:
      (actorUserId !== undefined && actorUserId === hostUserId) ||
      (actorPlayerId !== undefined && actorPlayerId === hostGuestPlayerId),
  }
  return { tappedAt, crossSeat: !controlsSeat(seat, actor) }
}

export interface LifeChangeRequest {
  playerId: string
  actorUserId?: string
  actorPlayerId?: string
  delta: number
  deviceId: string
  clientCreatedAt: number
}

export const isSameLifeChange = (
  recorded: Partial<LifeChangeRequest>,
  request: LifeChangeRequest,
) =>
  recorded.playerId === request.playerId &&
  recorded.actorUserId === request.actorUserId &&
  recorded.actorPlayerId === request.actorPlayerId &&
  recorded.delta === request.delta &&
  recorded.deviceId === request.deviceId &&
  recorded.clientCreatedAt === request.clientCreatedAt

export function applyLifeChange(system: unknown, currentLife: number, requestedDelta: number) {
  const delta = flooredLifeDelta(system, currentLife, requestedDelta)
  return { delta, currentLife: currentLife + delta }
}

export const MAX_PENDING_COMMANDER_CLAIMS = 100

export const commanderLethalDamage = (system: unknown, format: unknown) =>
  formatDefinition(system, format)?.commanderDamage?.lethal

export const isCommanderFormat = (system: unknown, format: unknown) =>
  commanderLethalDamage(system, format) !== undefined

/** why: builds from before the 999 limit send no `commanderLimit` and clamp every commander slot to 99 on each hit, undo or Send, so past 99 their negative claims pull damage back and hand back life. Drop this once those builds age out. */
const LEGACY_COMMANDER_LIMIT = 99
const isClampedBack = (claim: { total: number; delta: number; commanderLimit?: number }) =>
  claim.delta < 0 && claim.total > (claim.commanderLimit ?? LEGACY_COMMANDER_LIMIT)

// why: a claim that can never land is declined when it arrives instead of rejected, so every installed outbox sees a success and stops retrying it.
export function commanderClaimLands(claim: {
  total: number
  delta: number
  commanderLimit?: number
}): boolean {
  const nextTotal = claim.total + claim.delta
  return nextTotal >= 0 && nextTotal <= MAX_COMMANDER_DAMAGE && !isClampedBack(claim)
}

export function confirmCommanderClaim(state: { total: number; life: number; delta: number }) {
  const total = state.total + state.delta
  if (total < 0 || total > MAX_COMMANDER_DAMAGE) return null
  return { total, currentLife: state.life - state.delta }
}

export interface CommanderClaimRequest {
  operationId: string
  fromPlayerId: string
  toPlayerId: string
  commander?: number
  delta: number
  actorUserId?: string
  actorPlayerId?: string
  deviceId: string
  clientCreatedAt: number
}

export const isSameCommanderClaim = (
  recorded: Partial<CommanderClaimRequest>,
  request: CommanderClaimRequest,
) =>
  recorded.operationId === request.operationId &&
  recorded.fromPlayerId === request.fromPlayerId &&
  recorded.toPlayerId === request.toPlayerId &&
  recorded.commander === request.commander &&
  recorded.delta === request.delta &&
  recorded.actorUserId === request.actorUserId &&
  recorded.actorPlayerId === request.actorPlayerId &&
  recorded.deviceId === request.deviceId &&
  recorded.clientCreatedAt === request.clientCreatedAt
