import { asGameId, asPlayerId, commanderDamageKey } from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { storedPlaySystem } from "@/features/game/playSystems"
import type { LocalGame } from "@/features/game/types"
import { loadLanName, saveLanName } from "@/features/lan/lanAvailability"
import { loadString, saveString } from "@/utils/storage"

import type { ConnectedProjection } from "./model"
import { connectedDeploymentScope } from "./persistence"
import { isPlayerMarkShape, shapeForSeat } from "../../../convex/lib/appearance"

export interface GuestCloudSession {
  publicId: string
  guestToken: string
  seat: number
  isHost: boolean
  displayName: string
  updatedAt: number
}

const GUEST_NAME_KEY = "connected.guestDisplayName"
const MAX_STORED_GUEST_SESSIONS = 20

function sessionsKey(scope = connectedDeploymentScope()) {
  return `connected.guestSessions.${scope}`
}

function readSessions(scope = connectedDeploymentScope()): Record<string, GuestCloudSession> {
  const raw = loadString(sessionsKey(scope))
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const entries: Record<string, GuestCloudSession> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue
      const item = value as Partial<GuestCloudSession>
      if (
        typeof item.guestToken === "string" &&
        typeof item.seat === "number" &&
        typeof item.isHost === "boolean" &&
        typeof item.displayName === "string"
      ) {
        entries[id] = {
          publicId: id,
          guestToken: item.guestToken,
          seat: item.seat,
          isHost: item.isHost,
          displayName: item.displayName,
          updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : 0,
        }
      }
    }
    return entries
  } catch {
    return {}
  }
}

function writeSessions(
  sessions: Record<string, GuestCloudSession>,
  scope = connectedDeploymentScope(),
) {
  const sorted = Object.values(sessions)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_STORED_GUEST_SESSIONS)
  const trimmed = Object.fromEntries(sorted.map((entry) => [entry.publicId, entry]))
  saveString(sessionsKey(scope), JSON.stringify(trimmed))
}

export function saveGuestSession(
  session: Omit<GuestCloudSession, "updatedAt">,
  scope = connectedDeploymentScope(),
) {
  const sessions = readSessions(scope)
  sessions[session.publicId] = { ...session, updatedAt: Date.now() }
  writeSessions(sessions, scope)
}

export function loadGuestSession(
  publicId: string | undefined,
  scope = connectedDeploymentScope(),
): GuestCloudSession | undefined {
  if (!publicId) return undefined
  return readSessions(scope)[publicId]
}

export function loadGuestToken(
  publicId: string | undefined,
  scope = connectedDeploymentScope(),
): string | undefined {
  return loadGuestSession(publicId, scope)?.guestToken
}

export function copyGuestSessionToRematch(
  fromPublicId: string,
  toPublicId: string,
  scope = connectedDeploymentScope(),
) {
  const existing = loadGuestSession(fromPublicId, scope)
  if (!existing || loadGuestSession(toPublicId, scope)) return
  saveGuestSession({ ...existing, publicId: toPublicId }, scope)
}

export function removeGuestSession(publicId: string, scope = connectedDeploymentScope()) {
  const sessions = readSessions(scope)
  if (!(publicId in sessions)) return
  delete sessions[publicId]
  writeSessions(sessions, scope)
}

export function listGuestSessions(scope = connectedDeploymentScope()): GuestCloudSession[] {
  return Object.values(readSessions(scope)).sort((left, right) => right.updatedAt - left.updatedAt)
}

export function clearGuestSessions(scope = connectedDeploymentScope()) {
  saveString(sessionsKey(scope), "{}")
}

export function loadGuestDisplayName() {
  return loadString(GUEST_NAME_KEY)?.trim() || loadLanName()
}

export function saveGuestDisplayName(name: string) {
  const trimmed = name.trim()
  saveString(GUEST_NAME_KEY, trimmed)
  if (trimmed) saveLanName(trimmed)
}

export function archiveGuestGameLocally(
  projection: ConnectedProjection,
  repository = localGameRepository,
) {
  if (projection.status !== "finished") return false
  if (repository.loadHistoryDetail(projection.publicId)) return false
  const system = storedPlaySystem(projection.system)
  const commanderDamage = Object.fromEntries(
    (projection.commanderDamage?.totals ?? [])
      .filter((entry) => entry.total > 0)
      .map((entry) => [
        commanderDamageKey(
          asPlayerId(entry.fromPlayerId),
          asPlayerId(entry.toPlayerId),
          entry.commander,
        ),
        entry.total,
      ]),
  )
  const ended = projection.guestResult
  const archived: LocalGame = {
    schemaVersion: 1,
    id: asGameId(projection.publicId),
    status: "finished",
    ...(system ? { system } : {}),
    ...(projection.format ? { format: projection.format } : {}),
    ...(projection.lifeStep !== undefined ? { lifeStep: projection.lifeStep } : {}),
    startingLife: projection.startingLife,
    players: projection.players.map((player) => ({
      id: asPlayerId(player.playerId),
      name: player.displayName,
      color: player.color,
      shape: isPlayerMarkShape(player.shape) ? player.shape : shapeForSeat(player.seat),
      life: player.currentLife,
      seat: player.seat - 1,
    })),
    events: [],
    ...(Object.keys(commanderDamage).length > 0 ? { commanderDamage } : {}),
    ...(projection.table ? { table: projection.table } : {}),
    ...(ended?.kind === "draw" ? { result: { kind: "draw" } } : {}),
    ...(ended?.kind === "win"
      ? {
          result: { kind: "win", winnerPlayerIds: (ended.winnerPlayerIds ?? []).map(asPlayerId) },
        }
      : {}),
    ...(ended
      ? {
          account: {
            ownerId: repository.getDeviceId(),
            mePlayerId: asPlayerId(ended.playerId),
          },
        }
      : {}),
    createdAt: ended?.startedAt ?? projection.serverUpdatedAt,
    updatedAt: projection.serverUpdatedAt,
    finishedAt: ended?.finishedAt ?? projection.serverUpdatedAt,
  }
  repository.archiveGame(archived)
  return true
}
